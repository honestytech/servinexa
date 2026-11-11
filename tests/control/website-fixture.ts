import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import type { Pool } from "pg";

// Trusted sessions are seeded in the real server-side store, never inferred from frontend claims.
export async function websiteFixture(pool: Pool, directory: string) {
  const realNow = Date.now;
  let advanceMilliseconds = 0;
  Date.now = () => realNow() + advanceMilliseconds;
  const { createProductionPlatform } =
    await import("../../apps/api/dist/bootstrap/production.js");
  const { PostgresGoogleAuthStore, googleIssuer } =
    await import("../../apps/api/dist/infrastructure/google-auth-store.js");
  const now = Math.floor(Date.now() / 1000);
  const tokens = {
    customer: "svx_session_" + randomBytes(32).toString("base64url"),
    operator: "svx_session_" + randomBytes(32).toString("base64url"),
  };
  await pool.query(
    "INSERT INTO customer_members(id,customer_id,email,role,identity,created_at) VALUES($1,'default','customer@website.example.test','admin',$2,$3)",
    ["1".repeat(32), googleIssuer + "|91001", now],
  );
  const store = new PostgresGoogleAuthStore(pool);
  for (const [role, token] of Object.entries(tokens))
    await store.issue({
      token_hash: createHash("sha256").update(token).digest("hex"),
      member_id: role === "customer" ? "1".repeat(32) : null,
      subject: role === "customer" ? "91001" : "90001",
      operator_domain: role === "operator" ? "honestytech.cd" : null,
      created_at: now,
      expires_at: now + 3600,
    });
  const system = createProductionPlatform(pool, {
    google: {
      clientId: "synthetic-website.apps.googleusercontent.com",
      clientSecret: "synthetic-unused-secret",
      redirects: {
        customer: "https://servinexa.website.test/studio",
        operator: "https://servinexa.website.test/admin",
      },
      operatorSubjects: ["90001"],
      operatorDomains: ["honestytech.cd"],
      sessionSeconds: 300,
    },
    executionKey: randomBytes(32),
    whatsappKey: randomBytes(32),
    deployment: "synthetic-owned-website",
    websiteChat: true,
    database: {
      host: "127.0.0.1",
      port: 1,
      database: "unused",
      user: "unused",
      password: "unused",
    },
  });
  let server: https.Server | undefined;
  try {
    const api = await system.app.listen({ host: "127.0.0.1", port: 0 });
    if (!(await fetch(api + "/health")).ok)
      throw new Error("Owned API readiness failed");
    const key = path.join(directory, "website.key");
    const cert = path.join(directory, "website.pem");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        key,
        "-out",
        cert,
        "-days",
        "1",
        "-subj",
        "/CN=servinexa.website.test",
        "-addext",
        "subjectAltName=DNS:servinexa.website.test,DNS:company.website.test,DNS:second.website.test,DNS:denied.website.test",
      ],
      { stdio: "pipe" },
    );
    const publicKey = execFileSync("openssl", [
      "x509",
      "-in",
      cert,
      "-pubkey",
      "-noout",
    ]);
    const der = execFileSync("openssl", ["pkey", "-pubin", "-outform", "DER"], {
      input: publicKey,
    });
    const spki = createHash("sha256").update(der).digest("base64");
    let dropNext = false;
    const fixtureKey = randomBytes(32).toString("hex");
    let lostSession: string | null = null;
    server = https.createServer(
      { key: readFileSync(key), cert: readFileSync(cert) },
      (request, response) => {
        const pathname = new URL(
          request.url ?? "/",
          "https://servinexa.website.test",
        ).pathname;
        if (pathname.startsWith("/__fixture/")) {
          const origin = request.headers.origin;
          const port = (server!.address() as { port: number }).port;
          if (origin === `https://company.website.test:${port}`) {
            response.setHeader("Access-Control-Allow-Origin", origin);
            response.setHeader("Access-Control-Allow-Headers", "Authorization");
            response.setHeader("Access-Control-Allow-Methods", "GET");
          }
          if (request.method === "OPTIONS") {
            response.writeHead(204).end();
            return;
          }
          if (request.headers.authorization !== "Bearer " + fixtureKey) {
            response.writeHead(403).end();
            return;
          }
          if (pathname === "/__fixture/drop-next") {
            dropNext = true;
            response.writeHead(204).end();
            return;
          }
          if (pathname === "/__fixture/expire") {
            advanceMilliseconds = 1801 * 1000;
            response.writeHead(204).end();
            return;
          }
          if (pathname === "/__fixture/reset-clock") {
            advanceMilliseconds = 0;
            response.writeHead(204).end();
            return;
          }
          response
            .writeHead(200, { "Content-Type": "application/json" })
            .end(JSON.stringify({ lostSession }));
          return;
        }
        if (
          pathname === "/servinexa-widget.js" ||
          pathname === "/servinexa-widget.css"
        ) {
          response.writeHead(200, {
            "Content-Type": pathname.endsWith(".js")
              ? "text/javascript; charset=utf-8"
              : "text/css; charset=utf-8",
          });
          response.end(readFileSync("web/public" + pathname));
          return;
        }
        if (
          pathname.startsWith("/servinexa-public/") ||
          pathname.startsWith("/servinexa-api/")
        ) {
          const upstreamPath = pathname.startsWith("/servinexa-public/")
            ? request.url!.replace("/servinexa-public/", "/public/web-chat/")
            : request.url!.replace("/servinexa-api/", "/");
          const target = new URL(api);
          const lose =
            dropNext &&
            request.method === "POST" &&
            pathname.startsWith("/servinexa-public/");
          if (lose) dropNext = false;
          const upstream = http.request(
            {
              hostname: target.hostname,
              port: target.port,
              method: request.method,
              path: upstreamPath,
              headers: { ...request.headers, host: target.host },
            },
            (result) => {
              if (lose) {
                const chunks: Buffer[] = [];
                result.on("data", (chunk: Buffer) => chunks.push(chunk));
                result.on("end", () => {
                  const body = JSON.parse(Buffer.concat(chunks).toString()) as {
                    view?: { id: string };
                  };
                  lostSession = body.view?.id ?? null;
                  const headers = { ...result.headers };
                  delete headers["transfer-encoding"];
                  delete headers["content-length"];
                  // Corrupt only the delivered body after the real API has durably processed it.
                  response.writeHead(result.statusCode ?? 200, {
                    ...headers,
                    "Content-Length": "1",
                  });
                  response.end("{");
                });
              } else {
                response.writeHead(result.statusCode ?? 502, result.headers);
                result.pipe(response);
              }
            },
          );
          upstream.on("error", () => {
            if (!response.headersSent) response.writeHead(502);
            response.end();
          });
          request.on("aborted", () => upstream.destroy());
          request.pipe(upstream);
          return;
        }
        const url = new URL(request.url ?? "/", "https://company.website.test");
        const binding = url.searchParams.get("binding") ?? "";
        const language =
          url.searchParams.get("language") === "fr" ? "fr" : "en";
        if (!/^[a-f0-9]{32}$/.test(binding)) {
          response.writeHead(404).end();
          return;
        }
        response.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy":
            "default-src 'self'; script-src https://servinexa.website.test:*; style-src 'self' https://servinexa.website.test:*; connect-src https://servinexa.website.test:*",
        });
        response.end(
          `<!doctype html><html lang="${language}"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Synthetic company</title></head><body><main><h1>Synthetic company website</h1><p>Owned qualification fixture. No customer data.</p></main><script src="https://servinexa.website.test:${(server!.address() as { port: number }).port}/servinexa-widget.js" data-binding="${binding}" data-language="${language}" defer></script></body></html>`,
        );
      },
    );
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const port = (server.address() as { port: number }).port;
    return {
      browser: { port, spki, tokens, fixtureKey, api },
      close: async () => {
        Date.now = realNow;
        server!.closeAllConnections();
        await new Promise<void>((resolve) => server!.close(() => resolve()));
        await system.app.close();
      },
    };
  } catch (error) {
    Date.now = realNow;
    server?.closeAllConnections();
    server?.close();
    await system.app.close();
    throw error;
  }
}

import * as http from "node:http";
import * as https from "node:https";
import { gzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Socket } from "node:net";

export const SECRET = "synthetic-http-password-0000000001";
export interface Captured { method: string; path: string; headers: Record<string, string>; body: string }
export async function fixture(secure = false, wrongIdentity = false) {
  const requests: Captured[] = [], sockets = new Set<Socket>(), timers = new Set<ReturnType<typeof setTimeout>>();
  let directory: string | undefined, certificate: string | undefined, key: string | undefined;
  if (secure) {
    directory = mkdtempSync(path.join(tmpdir(), "servinexa-http-fixture-"));
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", path.join(directory, "key.pem"), "-out", path.join(directory, "cert.pem"), "-days", "1", "-subj", "/CN=fixture", "-addext", "subjectAltName=IP:" + (wrongIdentity ? "127.0.0.2" : "127.0.0.1")], { stdio: "pipe" });
    certificate = readFileSync(path.join(directory, "cert.pem"), "utf8"); key = readFileSync(path.join(directory, "key.pem"), "utf8");
  }
  const state = { mode: "normal" };
  const handler = (request: http.IncomingMessage, response: http.ServerResponse) => {
    const body: Buffer[] = [];
    request.on("data", (chunk: Buffer) => body.push(chunk));
    request.on("end", () => {
      requests.push({ method: request.method!, path: request.url!, headers: Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, Array.isArray(value) ? value.join(",") : value ?? ""])), body: Buffer.concat(body).toString() });
      const send = () => {
        if (response.destroyed) return;
        let payload = Buffer.from('{"result":{"state":"available"},"reference":"http-reference-001"}'), status = 200;
        const headers: Record<string, string> = { "content-type": "application/json" };
        switch (state.mode) {
          case "review": payload = Buffer.from('{"result":{"state":"unknown"},"reference":"http-reference-001"}'); break;
          case "redirect": status = 302; headers.location = "http://169.254.169.254/computeMetadata/v1/"; break;
          case "failure": status = 422; break;
          case "error": status = 500; break;
          case "pending": status = 202; break;
          case "large": case "chunkedLarge": payload = Buffer.alloc(70000, "x"); break;
          case "headers": headers["x-large"] = "x".repeat(10000); break;
          case "invalid": payload = Buffer.from('{"result":{"state":42}}'); break;
          case "duplicate": payload = Buffer.from('{"result":{"state":"available","state":"available"}}'); break;
          case "nonfinite": payload = Buffer.from('{"result":{"state":NaN}}'); break;
          case "malformed": payload = Buffer.from("{"); break;
          case "array": payload = Buffer.from('{"result":[{"state":"available"}]}'); break;
          case "missing": payload = Buffer.from("{}"); break;
          case "wrongType": headers["content-type"] = "text/plain"; break;
          case "echo": payload = Buffer.from(JSON.stringify({ reference: SECRET })); break;
          case "shortEcho": payload = Buffer.from('{"reference":"tiny"}'); break;
          case "header_secret": headers["set-cookie"] = "provider-auth=" + SECRET; break;
          case "compressed": headers["content-encoding"] = "gzip"; payload = gzipSync(Buffer.alloc(100000, "x")); break;
          case "disconnect": request.socket.destroy(); return;
        }
        if (state.mode !== "chunkedLarge") headers["content-length"] = String(payload.length);
        response.writeHead(status, headers);
        if (request.method === "HEAD") response.end();
        else if (state.mode === "chunkedLarge") { response.write(payload.subarray(0, 35000)); response.end(payload.subarray(35000)); }
        else response.end(payload);
      };
      if (state.mode === "slow") {
        const timer = setTimeout(() => { timers.delete(timer); send(); }, 400);
        timers.add(timer);
      } else send();
    });
  };
  const server = secure ? https.createServer({ key, cert: certificate }, handler) : http.createServer(handler);
  server.on("connection", socket => { sockets.add(socket); socket.once("close", () => sockets.delete(socket)); });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Invalid owned fixture address");
  return {
    origin: (secure ? "https" : "http") + "://127.0.0.1:" + address.port, port: address.port,
    certificate, requests, state,
    close: async () => {
      for (const timer of timers) clearTimeout(timer);
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      if (directory) rmSync(directory, { recursive: true, force: true });
    },
  };
}

import { request } from "node:https";
import { canonicalJson, parseJson } from "@servinexa/contracts";
import type { HybridEnvelope, HybridWebChatRequest } from "@servinexa/runtime";

export async function sendHybridWebChat(
  origin: string,
  envelope: HybridEnvelope<HybridWebChatRequest>,
  ca?: string | Buffer,
  approval?: unknown,
): Promise<unknown> {
  const url = new URL(origin);
  if (
    url.protocol !== "https:" ||
    url.origin !== origin ||
    url.username ||
    url.password
  )
    throw new Error("An exact approved broker HTTPS origin is required");
  const body = canonicalJson(
    approval === undefined ? envelope : { request: envelope, approval },
  );
  if (Buffer.byteLength(body) > 65536)
    throw new Error("Oversized private WebChat request");
  return new Promise((resolve, reject) => {
    const call = request(
      new URL(
        approval === undefined
          ? "/runtime/api/hybrid/web-chat"
          : "/control/api/hybrid/web-chat/reconcile",
        url,
      ),
      {
        method: "POST",
        rejectUnauthorized: true,
        ...(ca === undefined ? {} : { ca }),
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
      },
      (response) => {
        let size = 0;
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 1024 * 1024)
            response.destroy(new Error("Oversized private WebChat response"));
          else chunks.push(chunk);
        });
        response.on("error", reject);
        response.on("end", () => {
          if (
            response.statusCode !== 200 ||
            !response.headers["content-type"]?.startsWith("application/json")
          )
            return reject(new Error("Private WebChat request refused"));
          try {
            resolve(parseJson(Buffer.concat(chunks).toString("utf8")));
          } catch {
            reject(new Error("Invalid private WebChat response"));
          }
        });
      },
    );
    const deadline = setTimeout(
      () => call.destroy(new Error("Private WebChat deadline exceeded")),
      10000,
    );
    call.on("error", reject);
    call.on("close", () => clearTimeout(deadline));
    call.end(body);
  });
}

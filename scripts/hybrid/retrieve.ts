import { request } from "node:https";
import { canonicalJson, parseJson } from "@servinexa/contracts";
import type {
  HybridDelivery,
  HybridDeliveryRequest,
  HybridEnvelope,
} from "@servinexa/runtime";

/** Transport only: the existing checkpoint admission boundary must verify the returned records. */
export function retrieveHybrid(
  origin: string,
  envelope: HybridEnvelope<HybridDeliveryRequest>,
  ca?: string | Buffer,
): Promise<HybridDelivery> {
  const url = new URL(origin);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/" ||
    url.origin !== origin
  )
    throw new Error("An exact operator-provisioned HTTPS origin is required");
  const body = canonicalJson(envelope);
  if (Buffer.byteLength(body) > 8192)
    throw new Error("Oversized delivery request");
  return new Promise((resolve, reject) => {
    const call = request(
      new URL("/runtime/api/hybrid/delivery", url),
      {
        method: "POST",
        ...(ca === undefined ? {} : { ca }),
        rejectUnauthorized: true,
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
            response.destroy(new Error("Oversized hybrid response"));
          else chunks.push(chunk);
        });
        response.on("error", reject);
        response.on("end", () => {
          if (
            response.statusCode !== 200 ||
            !response.headers["content-type"]?.startsWith("application/json")
          )
            return reject(new Error("Hybrid delivery refused"));
          try {
            resolve(
              parseJson(
                Buffer.concat(chunks).toString("utf8"),
              ) as unknown as HybridDelivery,
            );
          } catch {
            reject(new Error("Invalid hybrid response"));
          }
        });
      },
    );
    const deadline = setTimeout(
      () => call.destroy(new Error("Hybrid delivery deadline exceeded")),
      5000,
    );
    call.on("error", reject);
    call.on("close", () => clearTimeout(deadline));
    call.end(body);
  });
}

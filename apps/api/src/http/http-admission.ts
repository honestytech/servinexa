import type { FastifyInstance, FastifyRequest } from "fastify";
import type { HttpAdmissionLimits } from "../config/http-admission.js";

export function registerHttpAdmission(
  app: FastifyInstance,
  limits: HttpAdmissionLimits,
  clock = () => performance.now(),
) {
  const leases = new WeakSet<FastifyRequest>();
  const handlers = new WeakSet<FastifyRequest>();
  const ips = new Map<string, { window: number; used: number }>();
  let concurrent = 0,
    window = -1,
    requests = 0;
  const release = (request: FastifyRequest) => {
    if (leases.delete(request)) concurrent--;
  };
  app.addHook("onRequest", async (request, reply) => {
    if (request.method === "GET" && request.routeOptions.url === "/health")
      return;
    const now = clock(),
      current = Math.floor(now / 60000);
    if (window !== current) {
      window = current;
      requests = 0;
    }
    const retry = String(
      Math.max(1, Math.ceil((60000 - (now % 60000)) / 1000)),
    );
    if (concurrent >= limits.concurrent)
      return reply
        .header("Retry-After", "1")
        .code(503)
        .send({ error: "HTTP_CONCURRENCY_LIMIT" });
    if (requests >= limits.requestsPerMinute)
      return reply
        .header("Retry-After", retry)
        .code(429)
        .send({ error: "HTTP_RATE_LIMIT" });
    // Socket-derived IP only: forwarded headers are never an admission identity.
    const ip = request.raw.socket.remoteAddress ?? "unknown";
    let bucket = ips.get(ip);
    if (!bucket) {
      let examined = 0;
      for (const [key, value] of ips) {
        if (++examined > 32) break;
        ips.delete(key);
        if (value.window === current) ips.set(key, value);
      }
      if (ips.size >= limits.trackedIps)
        return reply
          .header("Retry-After", retry)
          .code(429)
          .send({ error: "HTTP_RATE_LIMIT" });
      bucket = { window: current, used: 0 };
      ips.set(ip, bucket);
    }
    if (bucket.window !== current) {
      bucket.window = current;
      bucket.used = 0;
    }
    if (bucket.used >= limits.perIpPerMinute)
      return reply
        .header("Retry-After", retry)
        .code(429)
        .send({ error: "HTTP_RATE_LIMIT" });
    bucket.used++;
    requests++;
    concurrent++;
    leases.add(request);
    reply.raw.once("close", () => {
      if (!handlers.has(request)) release(request);
    });
  });
  app.addHook("preHandler", async (request) => {
    handlers.add(request);
  });
  app.addHook("onSend", async (request, _reply, payload) => {
    release(request);
    return payload;
  });
  app.addHook("onError", async (request) => {
    release(request);
  });
  app.addHook("onResponse", async (request) => {
    release(request);
  });
  app.addHook("onRequestAbort", async (request) => {
    if (!handlers.has(request)) release(request);
  });
}

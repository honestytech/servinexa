import { createPrivateKey, createPublicKey, createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import Fastify from "fastify";
import type {
  HybridDeliveryConfiguration,
  HybridKeyFile,
} from "../config/hybrid-delivery.js";
import {
  HybridDeliveryService,
  type HybridDeliveryPorts,
} from "../application/hybrid-delivery.js";
import type {
  ControlRepository,
  ControlVerifier,
} from "../application/control-plane.js";
import { FileHybridDeliveryRepository } from "../infrastructure/hybrid-repository.js";
import { ControlHybridPublications } from "../infrastructure/hybrid-publications.js";
import { Ed25519HybridSigning } from "../infrastructure/hybrid-signing.js";
import { registerHybridDelivery } from "../http/hybrid-delivery.js";
import { ConfiguredHybridBusinessPolicy } from "../application/hybrid-business.js";
import type { CommercialMarketPolicyCatalog } from "../application/commercial-market-catalog.js";

function protectedFile(path: string, maximum: number, secret: boolean) {
  const stat = lstatSync(path);
  if (
    !stat.isFile() ||
    stat.size > maximum ||
    (secret &&
      ((stat.mode & 0o077) !== 0 || stat.uid !== process.geteuid?.())) ||
    (!secret && (stat.mode & 0o022) !== 0)
  )
    throw new Error("Protected operator-owned hybrid file required");
  return readFileSync(path);
}
function signingKey(source: HybridKeyFile) {
  const key = createPrivateKey(protectedFile(source.path, 8192, true));
  const publicKey = createPublicKey(
    key.export({ type: "pkcs8", format: "pem" }),
  );
  const id = createHash("sha256")
    .update(publicKey.export({ type: "spki", format: "der" }))
    .digest("hex");
  if (key.asymmetricKeyType !== "ed25519" || id !== source.keyId)
    throw new Error("Hybrid signing key pin mismatch");
  return key;
}
export type HybridDeliveryDependencies = Pick<
  HybridDeliveryPorts,
  "production" | "clock" | "newId"
> & {
  commercial?: HybridDeliveryPorts["commercial"] | undefined;
  control: Pick<ControlRepository, "workspace">;
  identity: Pick<ControlVerifier, "verify">;
  marketCatalog?: CommercialMarketPolicyCatalog;
};

/** Separate TLS socket; construction never opens a listener or provisions keys. */
export function createHybridDelivery(
  config: HybridDeliveryConfiguration | undefined,
  dependencies: HybridDeliveryDependencies,
) {
  if (!config) return undefined;
  if (
    !Number.isInteger(config.maxConcurrentRequests) ||
    config.maxConcurrentRequests < 1 ||
    config.maxConcurrentRequests > 64
  )
    throw new Error("Bounded hybrid concurrency required");
  if (!dependencies.commercial)
    throw new Error("Hybrid delivery requires existing commercial admission");
  if (config.business && !dependencies.marketCatalog)
    throw new Error(
      "Hybrid business delivery requires current market eligibility",
    );
  const directory = lstatSync(config.storeDirectory);
  if (
    !directory.isDirectory() ||
    (directory.mode & 0o077) !== 0 ||
    directory.uid !== process.geteuid?.()
  )
    throw new Error("Private preprovisioned hybrid store required");
  const signing = new Ed25519HybridSigning(
    signingKey(config.root),
    signingKey(config.release),
    {
      roots: config.retainedRoots.map(signingKey),
      releases: config.retainedReleases.map(signingKey),
    },
  );
  const service = new HybridDeliveryService({
    ...(config.business
      ? {
          business: new ConfiguredHybridBusinessPolicy(
            config.business,
            dependencies.marketCatalog!,
            dependencies.clock,
          ),
        }
      : {}),
    production: dependencies.production,
    commercial: dependencies.commercial,
    clock: dependencies.clock,
    newId: dependencies.newId,
    repository: new FileHybridDeliveryRepository(config.storeDirectory),
    publications: new ControlHybridPublications(dependencies.control),
    signing,
  });
  const tlsKey = protectedFile(config.tls.keyPath, 16384, true);
  const tlsPublic = createPublicKey(
    createPrivateKey(tlsKey).export({ type: "pkcs8", format: "pem" }),
  );
  const tlsKeyId = createHash("sha256")
    .update(tlsPublic.export({ type: "spki", format: "der" }))
    .digest("hex");
  if (signing.signingKeyIds.includes(tlsKeyId))
    throw new Error("Independent hybrid TLS key required");
  const app = Fastify({
    logger: false,
    bodyLimit: 8192,
    requestTimeout: 10000,
    connectionTimeout: 10000,
    keepAliveTimeout: 5000,
    https: {
      key: tlsKey,
      cert: protectedFile(config.tls.certificatePath, 65536, false),
      minVersion: "TLSv1.2",
    },
  });
  app.server.maxConnections = config.maxConcurrentRequests * 4;
  app.setErrorHandler((error, _request, reply) => {
    const status = (error as { statusCode?: number }).statusCode;
    return reply
      .code(status === 400 || status === 413 ? status : 500)
      .header("Cache-Control", "no-store")
      .send({ error: "HYBRID_REQUEST_REFUSED" });
  });
  let active = 0;
  const admitted = new WeakSet<object>();
  const executing = new WeakSet<object>();
  const release = (request: object) => {
    if (admitted.delete(request)) active--;
  };
  app.addHook("onRequest", async (request, reply) => {
    if (active >= config.maxConcurrentRequests)
      return reply
        .code(503)
        .header("Cache-Control", "no-store")
        .send({ error: "HYBRID_BUSY" });
    active++;
    admitted.add(request);
  });
  app.addHook("onResponse", async (request) => {
    if (!executing.has(request)) release(request);
  });
  app.addHook("onRequestAbort", async (request) => {
    if (!executing.has(request)) release(request);
  });
  app.addHook("onTimeout", async (request) => {
    if (!executing.has(request)) release(request);
  });
  app.addHook("onRoute", (route) => {
    const handler = route.handler;
    route.handler = async function (request, reply) {
      executing.add(request);
      try {
        return await handler.call(this, request, reply);
      } finally {
        executing.delete(request);
        release(request);
      }
    };
  });
  app.register(async (scoped) => {
    await registerHybridDelivery(scoped, service, (request) => {
      const header = request.headers.authorization;
      return dependencies.identity.verify(
        header?.startsWith("Bearer ") ? header.slice(7) : undefined,
      );
    });
  });
  return {
    app,
    service,
    start: () => app.listen({ host: config.host, port: config.port }),
    close: () => app.close(),
  };
}

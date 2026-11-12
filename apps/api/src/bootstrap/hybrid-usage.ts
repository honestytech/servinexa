import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
} from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { canonicalJson, type ControlIdentity } from "@servinexa/contracts";
import { HybridUsageService } from "../application/hybrid-usage.js";
import {
  protectedHybridUsageFile,
  type HybridUsageConfiguration,
} from "../config/hybrid-usage.js";
import { PostgresHybridUsageRepository } from "../infrastructure/hybrid-usage-repository.js";
import { HybridSettlementService } from "../application/hybrid-settlement.js";
import { PostgresHybridSettlementRepository } from "../infrastructure/hybrid-settlement-repository.js";
import type { ProductionService } from "../application/production.js";
import type { HybridDeliveryService } from "../application/hybrid-delivery.js";
import type { BillingService } from "../application/billing.js";
import type { PostgresBillingRepository } from "../infrastructure/billing-repository.js";
import type { CommercialMarketPolicyCatalog } from "../application/commercial-market-catalog.js";

export function createHybridUsage(
  pool: Pool,
  config: HybridUsageConfiguration,
  dependencies: {
    validateActor: (
      actor: ControlIdentity,
      client: PoolClient,
    ) => Promise<void>;
    clock: () => number;
    newId: () => string;
    production?: ProductionService;
    hybrid?: HybridDeliveryService;
    billing?: BillingService;
    billingRepository?: PostgresBillingRepository;
    marketCatalog?: CommercialMarketPolicyCatalog;
  },
) {
  const key = createPrivateKey(
    protectedHybridUsageFile(config.acknowledgementKey.path, 8192),
  );
  const keyId = createHash("sha256")
    .update(
      createPublicKey(key.export({ type: "pkcs8", format: "pem" })).export({
        type: "spki",
        format: "der",
      }),
    )
    .digest("hex");
  if (
    key.asymmetricKeyType !== "ed25519" ||
    keyId !== config.acknowledgementKey.keyId ||
    config.pins.some((pin) => pin.keyId === keyId)
  )
    throw new Error("Pinned hybrid acknowledgement signing key required");
  const keys = new Map(
    config.pins.map((pin) => [pin.keyId, createPublicKey(pin.publicKey)]),
  );
  const signPayload = <T>(payload: T) => ({
    keyId,
    payload,
    signature: sign(null, Buffer.from(canonicalJson(payload)), key).toString(
      "base64url",
    ),
  });
  const verifyReport = (
    pin: { keyId: string },
    report: { payload: unknown; signature: string },
  ) => {
    const signature = Buffer.from(report.signature, "base64url");
    return (
      signature.toString("base64url") === report.signature &&
      verify(
        null,
        Buffer.from(canonicalJson(report.payload)),
        keys.get(pin.keyId)!,
        signature,
      )
    );
  };
  if (
    config.settlement &&
    (!dependencies.production ||
      !dependencies.hybrid ||
      !dependencies.billing?.meteringEnabled ||
      !dependencies.billingRepository ||
      !dependencies.marketCatalog ||
      keyId !== dependencies.hybrid.ports.signing.rootKeyId)
  )
    throw new Error(
      "Explicit managed metering, current hybrid business delivery and matching pinned root required",
    );
  const settlement = config.settlement
    ? new HybridSettlementService({
        pins: structuredClone(config.settlement.pins),
        collectors: structuredClone(config.pins),
        sign: signPayload,
        verify: verifyReport,
        clock: dependencies.clock,
        newId: dependencies.newId,
        repository: new PostgresHybridSettlementRepository({
          pool,
          deployment: config.deployment,
          production: dependencies.production!,
          hybrid: dependencies.hybrid!,
          billing: dependencies.billingRepository!,
          marketCatalog: dependencies.marketCatalog!,
          validateActor: dependencies.validateActor,
          clock: dependencies.clock,
        }),
      })
    : undefined;
  return new HybridUsageService({
    ...(settlement ? { settlement } : {}),
    pins: config.pins,
    repository: new PostgresHybridUsageRepository(
      pool,
      config.deployment,
      dependencies.validateActor,
    ),
    clock: dependencies.clock,
    newId: dependencies.newId,
    verify: verifyReport,
    sign: signPayload,
  });
}

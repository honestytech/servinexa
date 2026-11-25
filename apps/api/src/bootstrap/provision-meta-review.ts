import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { provisionMetaReviewSchema } from "./meta-review-schema.js";
import {
  provisionMetaReviewGrant,
  revokeMetaReviewGrant,
} from "./meta-review-grants.js";
import { MetaReviewCredentialFile } from "./meta-review-credential-file.js";

let pool: Pool | undefined, output: MetaReviewCredentialFile | undefined;
try {
  const config = productionConfig(process.env);
  if (
    !config.metaReview ||
    !config.whatsAppReview ||
    process.env.SERVINEXA_META_REVIEW_PROVISION_APPROVED !== config.deployment
  )
    throw new Error(
      "Explicit protected Meta review provisioning approval required",
    );
  const args = process.argv.slice(2);
  pool = new Pool({
    ...config.database,
    max: 1,
    connectionTimeoutMillis: 3000,
  });
  await verifyDeploymentSchema(
    pool,
    config.deployment,
    productionKeyDigest(config),
  );
  if (args.length === 1 && args[0] === "--schema") {
    await provisionMetaReviewSchema(pool);
  } else if (
    args.length === 5 &&
    args[0] === "--account" &&
    args[1] === "--issued-at" &&
    args[3] === "--output"
  ) {
    output = await MetaReviewCredentialFile.destination(args[4]!);
    await provisionMetaReviewGrant(pool, args[2]!, (credential) =>
      output!.persist(credential),
    );
  } else if (args.length === 2 && args[0] === "--revoke") {
    await revokeMetaReviewGrant(pool, args[1]!);
  } else
    throw new Error("Explicit schema, account or revoke operation required");
  console.log(
    JSON.stringify({ event: "servinexa.meta_review_provision_verified" }),
  );
} catch {
  await output?.discard().catch(() => {});
  console.error(
    JSON.stringify({ event: "servinexa.meta_review_provision_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}

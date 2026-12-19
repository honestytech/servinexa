import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";

const directory = mkdtempSync(join(tmpdir(), "servinexa-production-wrapper-"));
const envFile = join(directory, "production.env");
const google = join(directory, "google.json");
const values = {
  COMPOSE_PROJECT_NAME: "servinexa-fixture",
  DEPLOY_HOSTNAME: hostname(),
  GCP_PROJECT_ID: "synthetic-project",
  TARGET_PLATFORM: "linux/amd64",
  DEPLOY_ID: "servinexa-demo-storage-fixture",
  POSTGRES_DB: "servinexa_demo",
  POSTGRES_USER: "servinexa_demo",
  POSTGRES_VOLUME: "retained-fixture-postgres",
  POSTGRES_PASSWORD: "synthetic-password-" + randomBytes(32).toString("hex"),
  SERVINEXA_EXECUTION_KEY: randomBytes(32).toString("hex"),
  SERVINEXA_WHATSAPP_KEY: randomBytes(32).toString("hex"),
  SERVINEXA_GOOGLE_CONFIG_HOST: google,
  API_PORT: "8120",
  STUDIO_PORT: "3120",
  OPERATOR_PORT: "3122",
};
writeFileSync(google, "{}", { mode: 0o600 });
writeFileSync(
  join(directory, "docker"),
  '#!/bin/sh\nif [ "$1" = context ]; then echo unix:///synthetic.sock; exit 0; fi\nif [ "$1" = compose ] && [ "$2" = version ]; then printf "%s\\n" "$SERVINEXA_FIXTURE_COMPOSE_VERSION"; exit 0; fi\nif [ "$1" = compose ]; then exit 0; fi\nexit 79\n',
  { mode: 0o700 },
);
afterAll(() => rmSync(directory, { recursive: true, force: true }));
function invoke(
  action = "deploy",
  changes: Partial<typeof values> & Record<string, string> = {},
  options: string[] = [],
  environment: NodeJS.ProcessEnv = {},
) {
  writeFileSync(
    envFile,
    Object.entries({ ...values, ...changes })
      .map(([key, value]) => `${key}=${value}`)
      .join("\n"),
    { mode: 0o600 },
  );
  return execFileSync(
    "bash",
    [
      "scripts/deploy-production.sh",
      action,
      "--env-file",
      envFile,
      "--version",
      "20261110T083000Z-production-naming",
      "--dry-run",
      ...options,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: directory + ":" + process.env.PATH,
        DOCKER_HOST: "unix:///synthetic.sock",
        DOCKER_CONTEXT: "",
        SERVINEXA_FIXTURE_COMPOSE_VERSION: "2.30.0",
        ...environment,
      },
    },
  );
}
it("uses neutral retained images and existing external storage without migrating or replacing the database", () => {
  const output = invoke();
  expect(output).toContain("--project-name servinexa-fixture");
  expect(output).toContain("compose.gcp.servinexa.yml");
  expect(output).toContain("servinexa-api:20261110T083000Z-production-naming");
  expect(output).toContain("volume inspect retained-fixture-postgres");
  expect(output).toContain("verifyDeploymentSchema");
  expect(output).toContain("verifyGoogleSchema");
  expect(output).toContain("verifyProductionSchema");
  expect(output).toContain("verifySandboxSchema");
  expect(output).toContain("verifyBillingSchema");
  expect(output).toContain(
    "up -d --no-deps --no-build --pull never api studio operator",
  );
  expect(output).not.toContain("servinexa-demo-api");
  expect(output).not.toContain("provision");
  expect(output).not.toContain("up -d database");
  for (const secret of [
    values.POSTGRES_PASSWORD,
    values.SERVINEXA_EXECUTION_KEY,
    values.SERVINEXA_WHATSAPP_KEY,
  ])
    expect(output).not.toContain(secret);
});
it("selects transfer enforcement only with explicit durable ingress and never performs a transfer", () => {
  expect(() => invoke("deploy", {}, ["--meta-number-transfers"])).toThrow();
  const ingress = join(directory, "transfer-ingress.json");
  writeFileSync(ingress, "{}", { mode: 0o600 });
  const output = invoke("deploy", {}, [
    "--meta-webhook-ingress-config", ingress, "--meta-number-transfers",
  ]);
  expect(output).toContain("compose.gcp.meta-number-transfers.yml");
  expect(output).toContain("verifyMetaNumberTransferSchema");
  expect(output).not.toContain("transfer-meta-number.js");
});
it("forwards opaque native action secrets through a protected raw environment file without logging their values", () => {
  const ingress = join(directory, "secret-ingress.json");
  const workflow = join(directory, "secret-workflow.json");
  const secrets = join(directory, "native-actions.env");
  const value = 'synthetic-$LITERAL-"quoted"-\\backslash#not-a-comment';
  for (const file of [ingress, workflow]) writeFileSync(file, "{}", { mode: 0o600 });
  writeFileSync(secrets, "SERVINEXA_OPERATION_SECRET_SYNTHETIC=" + value + "\n", { mode: 0o600 });
  const options = [
    "--meta-webhook-ingress-config", ingress, "--meta-workflow-config", workflow,
    "--native-http-secrets", secrets,
  ];
  const output = invoke("deploy", {}, options);
  expect(output).toContain("compose.gcp.native-http-secrets.yml");
  expect(output).not.toContain(value);
  for (const suffix of ["2FA_KEY", "A".repeat(100)]) {
    writeFileSync(secrets, "SERVINEXA_OPERATION_SECRET_" + suffix + "=" + value + "\n");
    expect(invoke("deploy", {}, options)).not.toContain(value);
  }
  writeFileSync(secrets, "SERVINEXA_OPERATION_SECRET_SYNTHETIC=" + value + "\n");
  expect(() => invoke("deploy", {}, ["--native-http-secrets", secrets])).toThrow();
  expect(() => invoke("deploy", {}, options, { SERVINEXA_FIXTURE_COMPOSE_VERSION: "2.29.9" })).toThrow();
  expect(() => invoke("deploy", { SERVINEXA_OPERATION_SECRET_SYNTHETIC: "conflicting" }, options)).toThrow();
  for (const content of [
    "",
    "POSTGRES_PASSWORD=forbidden\n",
    "SERVINEXA_OPERATION_SECRET_SYNTHETIC=one\nSERVINEXA_OPERATION_SECRET_SYNTHETIC=two\n",
    "SERVINEXA_OPERATION_SECRET_SYNTHETIC=contains\0nul\n",
    "SERVINEXA_OPERATION_SECRET_SYNTHETIC=contains\rcarriage-return\n",
  ]) {
    writeFileSync(secrets, content);
    expect(() => invoke("deploy", {}, options)).toThrow();
  }
  writeFileSync(secrets, "SERVINEXA_OPERATION_SECRET_SYNTHETIC=value\n");
  chmodSync(secrets, 0o644);
  expect(() => invoke("deploy", {}, options)).toThrow();
});
it("keeps scalable activation opt-in and preflights authoritative schema without starting another worker", () => {
  const policy = join(directory, "owned-shared-policy.json");
  const managed = join(directory, "owned-managed-meta.json");
  const ingress = join(directory, "owned-managed-ingress.json");
  const workflow = join(directory, "owned-managed-workflow.json");
  for (const file of [policy, managed, ingress, workflow])
    writeFileSync(file, "{}", {mode: 0o600});
  const selected = [
    "--scoped-activation-policy", policy, "--managed-meta-config", managed,
    "--meta-webhook-ingress-config", ingress, "--meta-workflow-config", workflow,
  ];
  const output = invoke("deploy", {}, selected);
  expect(output).toContain("compose.gcp.scoped-activation.yml");
  expect(output).toContain("compose.gcp.managed-meta.yml");
  expect(output).toContain("verifyProductionActivationSchemas");
  expect(output).not.toContain("compose.gcp.meta-onboarding.yml");
  expect(output).not.toContain("provision");
  expect(output).not.toContain("createProductionPlatform");
  for (const options of [
    ["--managed-meta-config", managed], ["--meta-onboarding"],
    ["--scoped-activation-policy", policy, "--managed-meta-config", managed],
  ]) expect(() => invoke("deploy", {}, options)).toThrow();
  chmodSync(managed, 0o644);
  expect(() => invoke("deploy", {}, selected)).toThrow();
});
it("requires actual protected Embedded Signup settings and never prints credentials in dry-run output", () => {
  const policy = join(directory, "signup-policy.json");
  const managed = join(directory, "signup-template.json");
  const ingress = join(directory, "signup-ingress.json");
  const workflow = join(directory, "signup-workflow.json");
  for (const file of [policy, managed, ingress, workflow])
    writeFileSync(file, "{}", {mode: 0o600});
  const selected = [
    "--scoped-activation-policy", policy, "--managed-meta-config", managed,
    "--meta-webhook-ingress-config", ingress, "--meta-workflow-config", workflow, "--meta-onboarding",
  ];
  expect(() => invoke("deploy", {}, selected)).toThrow();
  const secret = randomBytes(32).toString("hex");
  const settings = {
    SERVINEXA_META_ONBOARDING_APPROVAL_REFERENCE: "owned-approval",
    SERVINEXA_META_ONBOARDING_APP_ID: "123456",
    SERVINEXA_META_ONBOARDING_LOGIN_CONFIGURATION_ID: "234567",
    SERVINEXA_META_ONBOARDING_APP_SECRET: secret,
    SERVINEXA_META_ONBOARDING_DEBUG_TOKEN: "synthetic-debug-" + secret,
    SERVINEXA_META_ONBOARDING_GRAPH_VERSION: "v27.0",
    SERVINEXA_META_ONBOARDING_GRAPH_ADDRESSES: "8.8.8.8",
    SERVINEXA_META_ONBOARDING_STUDIO_ORIGIN: "https://owned.example.test",
  };
  const output = invoke("deploy", settings, selected);
  expect(output).toContain("compose.gcp.meta-onboarding.yml");
  expect(output).not.toContain(secret);
});
it("rejects foreign storage, demo project naming, duplicate ports and a wrong host", () => {
  for (const change of [
    { POSTGRES_DB: "jobalertPRODdb" },
    { COMPOSE_PROJECT_NAME: "servinexa-demo-fixture" },
    { API_PORT: values.STUDIO_PORT },
    { DEPLOY_HOSTNAME: "not-the-approved-host" },
  ])
    expect(() => invoke("deploy", change)).toThrow();
});
it("has no legacy, build, migration or provider-enabling entry point", () => {
  for (const action of ["build", "migrate"])
    expect(() => invoke(action)).toThrow();
  for (const options of [
    ["--stack", "legacy"],
    ["--public-website-chat"],
    ["--meta-config", google],
  ])
    expect(() => invoke("deploy", {}, options)).toThrow();
  expect(invoke("rollback")).toContain("Production rollback accepted");
});
it("requires explicit public-origin acceptance without silently changing Nginx or weakening Google access", () => {
  expect(invoke("deploy", {}, ["--public-homepage"])).toContain(
    "check-public-origin.sh",
  );
  expect(invoke()).not.toContain("check-public-origin.sh");
  expect(() => invoke("rollback", {}, ["--public-homepage"])).toThrow();
});
it("includes the review overlay only with an explicitly protected configuration", () => {
  const review = join(directory, "review.json");
  const secret = "synthetic-review-secret-not-output";
  writeFileSync(review, JSON.stringify({ accessToken: secret }), {
    mode: 0o600,
  });
  expect(invoke()).not.toContain("compose.gcp.whatsapp-review.yml");
  const output = invoke("deploy", {}, ["--whatsapp-review-config", review]);
  expect(output).toContain("compose.gcp.whatsapp-review.yml");
  expect(output).toContain("verifyWhatsAppReviewSchema");
  expect(output).toContain("c.whatsAppReview");
  expect(output).not.toContain(secret);
  chmodSync(review, 0o644);
  expect(() =>
    invoke("deploy", {}, ["--whatsapp-review-config", review]),
  ).toThrow();
  expect(() =>
    invoke("deploy", {}, ["--whatsapp-review-config", "relative.json"]),
  ).toThrow();
});
it("includes callback verification only with an explicitly selected protected configuration", () => {
  const webhook = join(directory, "webhook.json");
  const secret = randomBytes(32).toString("hex");
  writeFileSync(
    webhook,
    JSON.stringify({
      purpose: "meta-webhook-verification",
      appSlot: "servinexa-connect",
      verifyToken: secret,
    }),
    { mode: 0o600 },
  );
  expect(invoke()).not.toContain("compose.gcp.meta-webhook.yml");
  const output = invoke("deploy", {}, ["--meta-webhook-config", webhook]);
  expect(output).toContain("compose.gcp.meta-webhook.yml");
  expect(output).not.toContain("compose.gcp.meta-pilot");
  expect(output).not.toContain(secret);
  chmodSync(webhook, 0o644);
  expect(() =>
    invoke("deploy", {}, ["--meta-webhook-config", webhook]),
  ).toThrow();
  expect(() =>
    invoke("deploy", {}, ["--meta-webhook-config", "relative.json"]),
  ).toThrow();
});
it("selects shared ingress only explicitly and preflights its schema without provisioning or enabling a worker", () => {
  const webhook = join(directory, "shared-webhook.json");
  writeFileSync(webhook, "{}", { mode: 0o600 });
  expect(invoke()).not.toContain("compose.gcp.meta-webhook-ingress.yml");
  const output = invoke("deploy", {}, [
    "--meta-webhook-ingress-config",
    webhook,
  ]);
  expect(output).toContain("compose.gcp.meta-webhook-ingress.yml");
  expect(output).toContain("verifyMetaWebhookSchema");
  expect(output).toContain("verifyProviderSchema");
  expect(output).not.toContain("meta-server");
  expect(output).not.toContain("provisionMetaWebhookSchema");
  expect(() =>
    invoke("deploy", {}, [
      "--meta-webhook-config",
      webhook,
      "--meta-webhook-ingress-config",
      webhook,
    ]),
  ).toThrow();
});
it("requires a separate protected workflow configuration and shared ingress before selecting Studio execution", () => {
  const ingress = join(directory, "meta-workflow-ingress.json");
  const workflow = join(directory, "meta-workflow.json");
  writeFileSync(ingress, "{}", { mode: 0o600 });
  writeFileSync(workflow, "{}", { mode: 0o600 });
  expect(() =>
    invoke("deploy", {}, ["--meta-workflow-config", workflow]),
  ).toThrow();
  const output = invoke("deploy", {}, [
    "--meta-webhook-ingress-config",
    ingress,
    "--meta-workflow-config",
    workflow,
  ]);
  expect(output).toContain("compose.gcp.meta-workflow.yml");
  expect(output).toContain("verifyMetaWorkflowSchema");
  expect(output).not.toContain("provisionMetaWorkflowSchema");
  expect(output).not.toContain("MetaWorkflowWorker");
  chmodSync(workflow, 0o644);
  expect(() =>
    invoke("deploy", {}, [
      "--meta-webhook-ingress-config",
      ingress,
      "--meta-workflow-config",
      workflow,
    ]),
  ).toThrow();
});

import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { createApp } from "../../apps/api/src/app";

test("native USSD capability authors a persisted release candidate without exposing Production simulation", async ({
  page,
  request,
}, info) => {
  const database = new URL(process.env.SERVINEXA_TEST_DATABASE_URL!);
  if (
    database.protocol !== "postgresql:" ||
    database.hostname !== "127.0.0.1" ||
    database.username !== "servinexa_fixture" ||
    database.pathname !== "/servinexa_phase2" ||
    database.password ||
    database.search ||
    database.hash
  )
    throw new Error("Owned browser fixture database required");
  const schema = "test_phase2_" + randomUUID().replaceAll("-", "");
  const pool = new Pool({
    connectionString: database.toString(),
    ssl: false,
    options: "-csearch_path=" + schema,
  });
  const root = path.resolve("..");
  let api: ReturnType<typeof createApp> | undefined;
  const token = process.env.SERVINEXA_STUDIO_ADMIN_TOKEN!;
  try {
    await pool.query(`CREATE SCHEMA "${schema}"`);
    for (const file of [
      "tests/control/bootstrap.sql",
      "apps/api/migrations/0001_control_plane.sql",
      "apps/api/migrations/0002_canonical_ussd.sql",
      "apps/api/migrations/0003_omnichannel.sql",
      "apps/api/migrations/sandbox/0001_usage.sql",
    ])
      await pool.query(readFileSync(path.join(root, file), "utf8"));
    const load = (name: string) =>
      import(
        pathToFileURL(path.join(root, "apps/api/dist", name + ".js")).href
      );
    const [
      { createApp },
      { ControlPlane },
      { CanonicalUssd },
      { PostgresControlRepository },
      { DevelopmentControlIdentity },
      { DisabledHttpConfiguration },
      { TrustedStudioRuntime },
      { PostgresInvocationJournal },
      { localPlatform },
      { sharedJobAlertTemplate },
      { provisionManagedConnectionReads },
    ] = await Promise.all(
      [
        "app",
        "application/control-plane",
        "application/ussd",
        "infrastructure/control-repository",
        "infrastructure/control-identity",
        "infrastructure/control-integrations",
        "infrastructure/studio-runtime",
        "infrastructure/postgres-journal",
        "infrastructure/local-platform",
        "infrastructure/legacy-studio",
        "infrastructure/managed-connection-read-schema",
      ].map(load),
    );
    const schemaClient = await pool.connect();
    try {
      await schemaClient.query("BEGIN");
      await provisionManagedConnectionReads(schemaClient);
      await schemaClient.query("COMMIT");
    } catch (error) {
      await schemaClient.query("ROLLBACK");
      throw error;
    } finally {
      schemaClient.release();
    }
    const key = randomBytes(32);
    const clock = () => Date.now() / 1000;
    const identity = new DevelopmentControlIdentity(
      new Map([
        [token, { actor_id: "native-ui", tenant_id: "default", role: "admin" }],
      ]),
      "test",
    );
    const cwd = process.cwd();
    let template;
    try {
      process.chdir(root);
      template = sharedJobAlertTemplate();
    } finally {
      process.chdir(cwd);
    }
    const control = new ControlPlane({
      repository: new PostgresControlRepository(pool),
      identity,
      templates: [template],
      clock,
      newId: () => randomUUID().replaceAll("-", ""),
      validationKey: key,
      integrations: new DisabledHttpConfiguration(key),
      runtime: new TrustedStudioRuntime(
        new PostgresInvocationJournal(pool),
        key,
        clock,
      ),
    });
    const local = localPlatform(control, pool, key, new Map());
    const verify = identity.verify.bind(identity);
    const seed = await verify(token);
    const application = await control.createApplication(
      seed,
      "Owned native candidate",
      "",
      "production",
    );
    const draft = await control.saveDraft(seed, application.id, {
      ...template,
      title: "Native candidate source",
      base_version: 0,
    });
    const version = await control.publish(
      seed,
      application.id,
      draft.id,
      draft.revision,
    );
    identity.verify = async (token: string) => ({
      ...(await verify(token)),
      development: false,
      production_allowed: false,
    });
    // Candidate-authoring composition only: no carrier, approvals or executor.
    const native = new CanonicalUssd({
      ...local.ussd.options,
      production: {
        authorize: async () => {
          throw new Error("Carrier execution is not configured");
        },
        runtime: () => {
          throw new Error("Carrier execution is not configured");
        },
      },
    });
    api = createApp(control, { ussd: native, platform: local.platform });
    const origin = await api!.listen({ host: "127.0.0.1", port: 0 });
    const headers = { Authorization: `Bearer ${token}` };
    const identityResponse = await request.get(
      origin + "/control/api/platform/me",
      { headers },
    );
    expect(await identityResponse.json()).toMatchObject({
      native_ussd_configured: true,
      development: false,
      production_allowed: false,
    });
    await page.route("**/servinexa-api/**", async (route) => {
      const url = new URL(route.request().url());
      const response = await route.fetch({
        url: origin + url.pathname.replace("/servinexa-api", "") + url.search,
      });
      await route.fulfill({ response });
    });
    const simulations: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/ussd-simulate"))
        simulations.push(request.url());
    });
    async function open() {
      await page.goto("/studio?local_auth=manual");
      await page
        .getByLabel("Customer-service bearer token", { exact: true })
        .fill(token);
      await page
        .getByRole("button", { name: "Connect workspace", exact: true })
        .click();
      await expect(
        page.getByRole("button", {
          name: "Sign out",
          exact: true,
          includeHidden: true,
        }),
      ).toBeEnabled();
      if (
        await page
          .getByRole("region", { name: "Selected app workspace", exact: true })
          .isVisible()
      ) {
        const navigation = page.getByRole("button", {
          name: "Open navigation",
          exact: true,
        });
        if (await navigation.isVisible()) await navigation.click();
        const discard = (dialog: import("@playwright/test").Dialog) =>
          dialog.accept();
        page.once("dialog", discard);
        try {
          await page
            .getByRole("button", { name: "Back to My apps", exact: true })
            .click();
        } finally {
          page.off("dialog", discard);
        }
      }
      await page
        .getByRole("combobox", { name: "Environment", exact: true })
        .selectOption("production");
      await page
        .getByRole("button", {
          name: "Open workspace for Owned native candidate",
          exact: true,
        })
        .click();
      await expect(
        page.getByRole("button", { name: "Refresh data", exact: true }),
      ).toBeVisible();
      const navigation = page.getByRole("button", {
        name: "Open navigation",
        exact: true,
      });
      if (await navigation.isVisible()) await navigation.click();
      await page
        .getByRole("button", { name: "Connections", exact: true })
        .click();
    }
    await open();
    const panel = page.getByRole("region", {
      name: "Native USSD · release candidate",
      exact: true,
    });
    await expect(panel).toBeVisible();
    await expect(
      panel.getByRole("button", {
        name: "Create USSD release candidate",
        exact: true,
      }),
    ).toBeDisabled();
    await panel.getByLabel("Carrier service key", { exact: true }).fill("779");
    const creating = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith("/ussd-bindings"),
    );
    await panel
      .getByRole("button", {
        name: "Create USSD release candidate",
        exact: true,
      })
      .click();
    const created = await creating;
    expect(created.status()).toBe(200);
    const binding = await created.json();
    expect(binding).toMatchObject({
      name: "Native USSD release candidate",
      execution_mode: "production",
      service_key: "779",
      version_id: version.id,
    });
    const bindings = await request.get(
      origin + `/control/api/connect/apps/${application.id}/bindings`,
      { headers },
    );
    expect((await bindings.json()).items).toContainEqual(binding);
    await expect(
      panel.getByText("Release candidate saved · not execution approval", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "Start USSD session", exact: true }),
    ).toHaveCount(0);
    await open();
    await expect(
      panel.getByText("Release candidate saved · not execution approval", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      panel.getByLabel("Carrier service key", { exact: true }),
    ).toHaveValue("779");
    await panel.getByText("Technical details", { exact: true }).click();
    await expect(panel.getByLabel("Binding ID", { exact: true })).toHaveValue(
      binding.id,
    );
    const accessibility = await new AxeBuilder({ page })
      .include('[aria-labelledby="canonical-ussd-title"]')
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(accessibility.violations).toEqual([]);
    await panel.screenshot({
      path: info.outputPath("native-candidate-" + info.project.name + ".png"),
    });
    const denied = await request.post(
      origin + `/control/api/connect/apps/${application.id}/ussd-simulate`,
      {
        headers,
        data: {
          SEQUENCE: "0",
          END_OF_SESSION: "FALSE",
          LANGUAGE: "ENG",
          SESSION_ID: "not-a-carrier",
          SERVICE_KEY: "779",
          USSD_BODY: "",
          MOBILE_NUMBER: "243000000000",
        },
      },
    );
    expect(denied.status()).toBe(403);
    expect(await denied.json()).toEqual({ error: "TRUSTED_CARRIER_REQUIRED" });
    expect(simulations).toEqual([]);
    await page
      .getByRole("button", {
        name: "Français — Passer l’interface en français",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "USSD natif · candidat à la mise en production",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Candidat enregistré · ne vaut pas autorisation d’exécution",
        { exact: true },
      ),
    ).toBeVisible();
    const reflow = await page.evaluate(() => ({
      viewport: innerWidth,
      document: document.documentElement.scrollWidth,
      overflowing: Array.from(document.querySelectorAll("main *"))
        .filter((element) => element.getBoundingClientRect().right > innerWidth)
        .slice(0, 10)
        .map((element) => ({
          tag: element.tagName,
          className: element.getAttribute("class"),
          width: element.getBoundingClientRect().width,
        })),
    }));
    expect(
      reflow.document,
      JSON.stringify(reflow.overflowing),
    ).toBeLessThanOrEqual(reflow.viewport);
  } finally {
    await api?.close();
    try {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await pool.end();
    }
  }
});

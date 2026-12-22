import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type {
  ConnectIntegration,
  ExperienceDocument,
  ManagedConnectionChange,
  ManagedConnectionSettings,
  StudioTemplate,
} from "@servinexa/contracts";
import { controlApiPathname, controlApiRoute } from "../e2e/control-paths";

const document: ExperienceDocument = JSON.parse(
  readFileSync("../demos/rent-service.studio.json", "utf8"),
);
const app = {
  id: "a".repeat(32),
  tenant_id: "synthetic-workspace",
  name: "Managed API fixture",
  description: "",
  environment: "sandbox",
  status: "active",
  version: 1,
  created_at: 1700000000,
};
const pageOf = (items: unknown[]) => ({
  items,
  total: items.length,
  limit: 50,
  offset: 0,
});

async function open(
  page: Page,
  role: "admin" | "viewer",
  options: {
    conflict?: boolean;
    saves?: ManagedConnectionChange[];
    unconfigured?: boolean;
    document?: ExperienceDocument;
    mocks?: ConnectIntegration[];
    templates?: StudioTemplate[];
  } = {},
) {
  const writes: string[] = [];
  let mocks = [...(options.mocks ?? [])];
  let configuration: ManagedConnectionSettings = {
    name: "Synthetic API",
    base_url: "https://provider.test",
    method: "POST",
    path: "/saved",
    auth_type: "basic",
    auth_header: "Authorization",
    auth_location: "header",
    timeout_seconds: 5,
    path_parameters: {},
    query_parameters: {},
    body_parameters: {},
    output_parameters: {},
  };
  let revision = options.unconfigured ? 0 : 2;
  await page.route("https://**", (route) => route.abort());
  await page.route("**/backend/admin/api/auth/config", (route) =>
    route.fulfill({ json: { configured: false, development: true } }),
  );
  await page.route(controlApiRoute(), async (route) => {
    const url = new URL(route.request().url());
    const path = controlApiPathname(url.pathname) ?? "";
    if (route.request().method() !== "GET") writes.push(path);
    let response: unknown;
    if (path === "/auth/config")
      response = { configured: false, development: true };
    else if (
      path.includes("/managed-actions/") &&
      path.endsWith("/connection")
    ) {
      if (route.request().method() === "PUT") {
        const change = route
          .request()
          .postDataJSON() as ManagedConnectionChange;
        options.saves?.push(change);
        if (options.conflict)
          return route.fulfill({
            status: 409,
            json: { error: "MANAGED_CONNECTION_CONFLICT" },
          });
        configuration = change.configuration;
        revision++;
      }
      response = {
        capability_id: decodeURIComponent(path.split("/").at(-3)!),
        contract_version: decodeURIComponent(path.split("/").at(-2)!),
        capability_digest: url.searchParams.get("digest"),
        environment: "sandbox",
        editable: role === "admin",
        revision,
        state: revision ? "pending_activation" : "unconfigured",
        configuration: revision ? configuration : null,
        active_configuration: revision
          ? { ...configuration, path: "/active" }
          : null,
        registered_revision: revision ? "registered-1" : null,
        credentials: { secret: !!revision, username: !!revision },
        history: revision
          ? [
              {
                id: "synthetic-revision",
                revision,
                created_at: 1700000000,
                created_by: "Synthetic developer",
              },
            ]
          : [],
      };
    } else if (path.startsWith(`/connect/apps/${app.id}/mock-responses/`)) {
      const { digest, parseCapability, parseJson } =
        await import("@servinexa/contracts");
      const expected = path.split("/").at(-1);
      response =
        mocks
          .filter(
            (item) =>
              item.mode === "mock" &&
              digest(parseCapability(parseJson(item.capability))) === expected,
          )
          .sort((a, b) => b.revision - a.revision)[0] ?? null;
    } else if (path === `/connect/apps/${app.id}/integrations`) {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as ConnectIntegration;
        if (body.mode !== "mock")
          return route.fulfill({
            status: 422,
            json: { error: "SYNTHETIC_MOCK_ONLY" },
          });
        const saved: ConnectIntegration = {
          ...body,
          id: "c".repeat(32),
          revision: Math.max(0, ...mocks.map((item) => item.revision)) + 1,
          approved: false,
          execution_enabled: false,
        };
        mocks = [saved, ...mocks];
        return route.fulfill({ status: 201, json: saved });
      }
      if (url.searchParams.get("mode") !== "mock")
        return route.fulfill({
          status: 422,
          json: { error: "SYNTHETIC_MOCK_ONLY" },
        });
      response = pageOf(mocks);
    } else if (path === "/studio/templates")
      response = { items: options.templates ?? [] };
    else if (path === "/platform/me")
      response = { role, actor_id: "synthetic-user", tenant_id: app.tenant_id };
    else if (path === "/platform/onboarding")
      response = {
        profile: { name: "Synthetic workspace", country: "CD" },
        revision: 1,
        status: "approved",
        production_configured: false,
        production_allowed: false,
        documents_configured: false,
        requirements: [],
        documents: [],
        members: [],
        review_due_at: null,
      };
    else if (path === "/studio/apps")
      response = pageOf(
        url.searchParams.get("environment") === "sandbox" ? [app] : [],
      );
    else if (path === `/studio/apps/${app.id}`) response = app;
    else if (path.endsWith("/versions"))
      response = pageOf([
        {
          ...(options.document ?? document),
          id: "synthetic-version",
          version: 1,
          published_at: 1700000000,
        },
      ]);
    else if (path.endsWith("/drafts") || path.endsWith("/audit"))
      response = pageOf([]);
    else if (path.endsWith("/usage")) response = { configured: false };
    else if (path.endsWith("/bindings") || path.endsWith("/providers"))
      response = { items: [] };
    else
      return route.fulfill({
        status: 404,
        json: { error: "SYNTHETIC_NOT_CONFIGURED" },
      });
    await route.fulfill({ json: response });
  });
  await page.goto("/studio?local_auth=manual");
  await page
    .getByLabel("Customer-service bearer token")
    .fill("synthetic-browser-token");
  await page
    .getByRole("button", { name: "Connect workspace", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Open workspace for Managed API fixture" })
    .click();
  await expect(page.locator("#page-title")).toBeVisible();
  if ((page.viewportSize()?.width ?? 1440) < 900)
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Connections", exact: true })
    .click();
  return writes;
}

test("loads saved mock responses on reopen and guards unsaved mock selection without execution", async ({
  page,
}) => {
  const { canonicalJson, parseCapability, parseJson } =
    await import("@servinexa/contracts");
  const source = JSON.parse(
    readFileSync("../demos/service-request.mock.json", "utf8"),
  );
  const capability = source.capabilities[0];
  const other = parseCapability(
    (parseJson(document.capabilities) as unknown[])[0],
  );
  const authored: ExperienceDocument = {
    definition: canonicalJson(source.experience),
    capabilities: canonicalJson([capability, other], false),
    canvas: { positions: {}, names: {} },
  };
  const writes = await open(page, "admin", {
    document: authored,
    templates: [
      {
        ...authored,
        name: "Synthetic built-in template",
        responses: { "demo.submit:1.0": '{"reference":"STALE-TEMPLATE"}' },
      },
    ],
    mocks: [
      {
        id: "b".repeat(32),
        revision: 3,
        name: "Synthetic saved mock",
        mode: "mock",
        capability: canonicalJson(capability),
        response: '{"reference":"CURRENT-SAVED"}',
        configuration: "{}",
        approved: false,
        execution_enabled: false,
      },
    ],
  });
  const selected = page.getByRole("radio", {
    name: "Select API Demo submit · Version 1.0",
    exact: true,
  });
  const alternative = page.getByRole("radio", {
    name: `Select API Rent tenant leases · Version ${other.contract_version}`,
    exact: true,
  });
  const field = page.getByLabel("Mock output demo.submit: reference", {
    exact: true,
  });
  const showMocks = async () => {
    await page
      .getByLabel("Technical details for Action ID: Demo submit", {
        exact: true,
      })
      .click();
    await page
      .getByRole("button", { name: "Mock response settings", exact: true })
      .click();
    await page.getByText("Mock response", { exact: true }).click();
  };
  await expect(selected).toBeChecked();
  await expect(alternative).toBeEnabled();
  await showMocks();
  await expect(field).toHaveValue("CURRENT-SAVED");
  await field.fill("UNSAVED-MOCK");
  await expect(alternative).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Add API", exact: true }),
  ).toBeDisabled();
  await expect(selected).toBeChecked();
  await page
    .getByRole("button", { name: "Hide mock response settings", exact: true })
    .click();
  await expect(field).toBeHidden();
  await page
    .getByRole("button", { name: "Mock response settings", exact: true })
    .click();
  await expect(field).toHaveValue("UNSAVED-MOCK");
  expect(writes).toEqual([]);
  await page
    .getByRole("button", { name: "Discard mock changes", exact: true })
    .click();
  await expect(field).toHaveValue("CURRENT-SAVED");
  await expect(alternative).toBeEnabled();
  await alternative.click();
  await selected.click();
  await showMocks();
  await expect(field).toHaveValue("CURRENT-SAVED");
  await field.fill("EXPLICITLY-SAVED");
  await page
    .getByRole("button", { name: "Save mock response", exact: true })
    .click();
  await expect(alternative).toBeEnabled();
  expect(writes).toEqual([`/connect/apps/${app.id}/integrations`]);
  await alternative.click();
  await selected.click();
  await showMocks();
  await expect(field).toHaveValue("EXPLICITLY-SAVED");
  expect(writes).toEqual([`/connect/apps/${app.id}/integrations`]);
});

test("saves a pending managed revision with redacted credentials and guarded navigation without execution", async ({
  page,
}) => {
  const saves: ManagedConnectionChange[] = [];
  const writes = await open(page, "admin", { saves });
  const details = page.getByRole("region", { name: "Managed action details" });
  await expect(
    details.getByLabel("Connection name", { exact: true }),
  ).toHaveValue("Synthetic API");
  await expect(
    details.getByText("POST https://provider.test/active", { exact: true }),
  ).toBeVisible();
  await expect(
    details.getByLabel("Replacement secret", { exact: true }),
  ).toHaveValue("");
  await details.getByLabel("Request path", { exact: true }).fill("/edited");
  await details
    .getByLabel("Replacement secret", { exact: true })
    .fill("synthetic-browser-password");
  await details
    .getByLabel("Replacement username", { exact: true })
    .fill("synthetic-browser-username");
  await details.getByText("Advanced field mappings", { exact: true }).click();
  await details
    .getByRole("button", {
      name: "Add Query field mappings field",
      exact: true,
    })
    .click();
  await details
    .getByLabel("Field name — Query field mappings, row 1", { exact: true })
    .fill("code");
  await details
    .getByLabel("Mapped value — Query field mappings, row 1", { exact: true })
    .fill("invitation_code");
  await details.getByText("Advanced field mappings", { exact: true }).click();
  await expect(
    details.getByLabel("Mapped value — Query field mappings, row 1", {
      exact: true,
    }),
  ).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Add API", exact: true }),
  ).toBeDisabled();
  await expect(page.getByRole("radio").first()).toBeDisabled();
  for (const name of ["Overview", "Connections"]) {
    if ((page.viewportSize()?.width ?? 1440) < 900)
      await page
        .getByRole("button", { name: "Open navigation", exact: true })
        .click();
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name, exact: true })
      .click();
  }
  await expect(details.getByLabel("Request path", { exact: true })).toHaveValue(
    "/edited",
  );
  await expect(
    details.getByLabel("Replacement secret", { exact: true }),
  ).toHaveValue("synthetic-browser-password");
  if ((page.viewportSize()?.width ?? 1440) < 900)
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("Discard unsaved changes");
    await dialog.dismiss();
  });
  await page
    .getByRole("button", { name: "Back to My apps", exact: true })
    .click();
  if ((page.viewportSize()?.width ?? 1440) < 900)
    await page
      .getByRole("button", { name: "Close navigation", exact: true })
      .click();
  await expect(details.getByLabel("Request path", { exact: true })).toHaveValue(
    "/edited",
  );
  await details
    .getByRole("button", { name: "Save connection revision", exact: true })
    .click();
  await expect(
    details.getByText("Connection revision saved; pending activation.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    details.getByLabel("Replacement secret", { exact: true }),
  ).toHaveValue("");
  await expect(
    details.getByLabel("Replacement username", { exact: true }),
  ).toHaveValue("");
  await expect(
    details.getByText("POST https://provider.test/active", { exact: true }),
  ).toBeVisible();
  expect(saves).toHaveLength(1);
  expect(saves[0]).toMatchObject({
    expected_revision: 2,
    registered_revision: "registered-1",
    configuration: {
      path: "/edited",
      query_parameters: { code: "invitation_code" },
    },
    credentials: {
      secret: "synthetic-browser-password",
      username: "synthetic-browser-username",
    },
  });
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatch(/\/managed-actions\/.+\/connection$/);
  await expect(details).not.toContainText("synthetic-browser-password");
  await expect(
    details.getByRole("button", { name: /test|execute|activate|publish/i }),
  ).toHaveCount(0);
});

test("blocks native multiline clipboard paste into Basic credentials without changing existing bytes or executing", async ({
  page,
}) => {
  const writes = await open(page, "admin");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: new URL(page.url()).origin,
  });
  const paste = async (field: Locator, text: string) => {
    await page.evaluate((value) => navigator.clipboard.writeText(value), text);
    await field.focus();
    await field.press("ControlOrMeta+A");
    await field.press("ControlOrMeta+V");
  };
  const details = page.getByRole("region", { name: "Managed action details" });
  const secret = details.getByLabel("Replacement secret", { exact: true });
  const username = details.getByLabel("Replacement username", { exact: true });
  await secret.fill("owned-password-01");
  await username.fill("owned-username-01");
  for (const field of [secret, username]) {
    for (const separator of ["\r", "\n", "\r\n"]) {
      await paste(field, `synthetic${separator}clipboard-credential`);
      await expect(secret).toHaveValue("owned-password-01");
      await expect(username).toHaveValue("owned-username-01");
      await expect(
        details.getByText(
          "Multiline credential paste or drop blocked. These fields cannot preserve CR/LF; the existing value is unchanged.",
          { exact: true },
        ),
      ).toBeVisible();
    }
  }
  expect(writes).toEqual([]);
  await page
    .getByRole("button", {
      name: "Français — Passer l’interface en français",
      exact: true,
    })
    .click();
  const frenchDetails = page.getByRole("region", {
    name: "Détails de l’action gérée",
  });
  const frenchSecret = frenchDetails.getByLabel("Secret de remplacement", {
    exact: true,
  });
  const frenchUsername = frenchDetails.getByLabel(
    "Nom d’utilisateur de remplacement",
    { exact: true },
  );
  await paste(frenchSecret, "synthetic\r\nclipboard-credential");
  await expect(frenchSecret).toHaveValue("owned-password-01");
  await expect(frenchUsername).toHaveValue("owned-username-01");
  await expect(
    frenchDetails.getByText(
      "Collage ou dépôt d’identifiants multilignes bloqué. Ces champs ne peuvent pas conserver CR/LF ; la valeur existante reste inchangée.",
      { exact: true },
    ),
  ).toBeVisible();
  await paste(frenchSecret, "single-line-password");
  await paste(frenchUsername, "single-line-username");
  await expect(frenchSecret).toHaveValue("single-line-password");
  await expect(frenchUsername).toHaveValue("single-line-username");
  expect(writes).toEqual([]);
});

test("keeps unavailable connection details neutral and reveals collapsed mapping validation without losing edits", async ({
  page,
}) => {
  const saves: ManagedConnectionChange[] = [];
  const writes = await open(page, "admin", { saves, unconfigured: true });
  const details = page.getByRole("region", { name: "Managed action details" });
  await expect(
    details.getByText("Binding status is not verified here.", { exact: true }),
  ).toBeVisible();
  await expect(
    details.getByText("Not configured", { exact: true }),
  ).toHaveCount(0);
  await expect(
    details.getByRole("heading", { name: "Active connection", exact: true }),
  ).toHaveCount(0);
  await expect(
    details.getByRole("heading", { name: "Saved connection", exact: true }),
  ).toHaveCount(0);
  await expect(
    details.getByText("Recent connection revisions", { exact: true }),
  ).toHaveCount(0);
  await expect(details.getByLabel("HTTP method", { exact: true })).toHaveValue(
    "GET",
  );
  await expect(
    details.getByLabel("Authentication", { exact: true }),
  ).toBeVisible();
  await expect(details.getByText(/Credentials are write-only/)).toHaveCount(0);
  await expect(
    details.getByText(/No secret stored|No username stored/),
  ).toHaveCount(0);
  const reload = details.getByRole("button", {
    name: "Reload connection",
    exact: true,
  });
  await reload.focus();
  await expect(page.getByRole("tooltip")).toContainText("Reload connection");
  const reloadBox = await reload.boundingBox();
  expect(reloadBox!.width).toBeGreaterThanOrEqual(44);
  expect(reloadBox!.height).toBeGreaterThanOrEqual(44);
  await details
    .getByLabel("Connection name", { exact: true })
    .fill("Synthetic read API");
  await details
    .getByLabel("Base URL", { exact: true })
    .fill("https://provider.test");
  await details.getByLabel("Request path", { exact: true }).fill("/read");
  const advanced = details.getByText("Advanced field mappings", {
    exact: true,
  });
  await expect(
    details.getByRole("button", {
      name: "Add Query field mappings field",
      exact: true,
    }),
  ).toBeHidden();
  await advanced.focus();
  await page.keyboard.press("Enter");
  await details
    .getByRole("button", {
      name: "Add Query field mappings field",
      exact: true,
    })
    .click();
  await advanced.click();
  await details
    .getByRole("button", { name: "Save connection revision", exact: true })
    .click();
  const field = details.getByLabel("Field name — Query field mappings, row 1", {
    exact: true,
  });
  await expect(field).toBeVisible();
  expect(writes).toEqual([]);
  await field.fill("code");
  await details
    .getByLabel("Mapped value — Query field mappings, row 1", { exact: true })
    .fill("invitation_code");
  await advanced.click();
  await details
    .getByRole("button", { name: "Save connection revision", exact: true })
    .click();
  await expect(
    details.getByText("Connection revision saved; pending activation.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(saves).toHaveLength(1);
  expect(saves[0]?.configuration).toMatchObject({
    method: "GET",
    auth_type: "none",
    auth_header: "Authorization",
    query_parameters: { code: "invitation_code" },
  });
  await expect(
    details.getByText("Saved revision 1", { exact: true }),
  ).toBeHidden();
  await details
    .getByText("Recent connection revisions", { exact: true })
    .click();
  await expect(
    details.getByText("Saved revision 1", { exact: true }),
  ).toBeVisible();
});

test("preserves managed edits after conflict and language changes until explicit discard", async ({
  page,
}) => {
  const writes = await open(page, "admin", { conflict: true });
  const details = page.getByRole("region", { name: "Managed action details" });
  await details.getByLabel("Request path", { exact: true }).fill("/conflicted");
  await details
    .getByRole("button", { name: "Save connection revision", exact: true })
    .click();
  await expect(
    details.getByText(/This connection changed elsewhere/),
  ).toBeVisible();
  await expect(details.getByLabel("Request path", { exact: true })).toHaveValue(
    "/conflicted",
  );
  await page
    .getByRole("button", { name: "Français — Passer l’interface en français" })
    .click();
  const frenchDetails = page.getByRole("region", {
    name: "Détails de l’action gérée",
  });
  await expect(
    frenchDetails.getByLabel("Chemin de la requête", { exact: true }),
  ).toHaveValue("/conflicted");
  await page
    .getByRole("button", { name: "English — Switch interface to English" })
    .click();
  await details
    .getByRole("button", { name: "Discard changes and reload", exact: true })
    .click();
  await expect(details.getByLabel("Request path", { exact: true })).toHaveValue(
    "/saved",
  );
  expect(writes).toHaveLength(1);
});

for (const role of ["admin", "viewer"] as const) {
  test(`managed-only actions are accessible and inspectable as ${role} without provider execution`, async ({
    page,
  }) => {
    const writes = await open(page, role);
    await expect(
      page.getByRole("heading", { name: "Connections", exact: true }),
    ).toHaveCount(1);
    await expect(
      page.getByRole("heading", { name: "API Studio", exact: true }),
    ).toHaveCount(0);
    const library = page.getByRole("radiogroup", { name: "API action" });
    await expect(library.getByRole("radio")).toHaveCount(7);
    await library
      .getByRole("radio", {
        name: "Select API Rent tenant enroll · Version 1.0",
        exact: true,
      })
      .check();
    const details = page.getByRole("region", {
      name: "Managed action details",
    });
    await expect(
      details.getByLabel("Connection name", { exact: true }),
    ).toHaveValue("Synthetic API");
    if (role === "viewer") {
      await expect(
        details.getByLabel("Base URL", { exact: true }),
      ).toBeDisabled();
      await expect(
        details.getByRole("button", {
          name: "Save connection revision",
          exact: true,
        }),
      ).toBeDisabled();
      await expect(
        details.getByLabel("Replacement secret", { exact: true }),
      ).toHaveValue("");
    }
    await expect(
      details
        .getByRole("region", { name: "Inputs", exact: true })
        .getByText("invitation_code", { exact: true }),
    ).toBeVisible();
    const field = details
      .getByRole("region", { name: "Inputs", exact: true })
      .locator(".api-contract-fields > div")
      .filter({ has: page.getByText("invitation_code", { exact: true }) });
    const boxes = await Promise.all([
      field.getByRole("term").boundingBox(),
      field.getByText("string", { exact: true }).boundingBox(),
      field.getByRole("img", { name: "Required", exact: true }).boundingBox(),
    ]);
    const centers = boxes.map((box) => {
      expect(box).not.toBeNull();
      return box!.y + box!.height / 2;
    });
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(2);
    await field.getByRole("img", { name: "Required", exact: true }).focus();
    await expect(page.getByRole("tooltip")).toContainText("Required");
    await expect(
      details
        .getByRole("region", { name: "Outputs", exact: true })
        .getByText("result", { exact: true }),
    ).toBeVisible();
    await expect(
      details.getByRole("textbox", { name: "Action ID", exact: true }),
    ).toBeHidden();
    await expect(
      details
        .getByRole("region", { name: "Active connection", exact: true })
        .getByText("Registered · not verified", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Used in 1 step")).toBeVisible();
    await expect(
      page.getByRole("region", {
        name: "Payments · UAT / test only",
        exact: true,
      }),
    ).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Mock response settings", exact: true }),
    ).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Update API specification" }),
    ).toHaveCount(0);
    await expect(details.getByText("Operation version 1.0")).not.toBeVisible();
    await expect(
      details.getByText(/Deployment-managed connection:/),
    ).toHaveCount(0);
    await details
      .getByLabel("Technical details for Action ID: Rent tenant enroll", {
        exact: true,
      })
      .click();
    await expect(
      details.getByText(/Configuration: protected operation/),
    ).toHaveCount(0);
    await details.getByText("Input and output contracts (read-only)").click();
    await expect(
      details.getByText(/Changing inputs or outputs requires/),
    ).toBeVisible();
    await expect(
      details.locator("pre").filter({ hasText: "invitation_code" }),
    ).toBeVisible();
    const search = page.getByRole("textbox", { name: "Search APIs" });
    await search.fill("rent.tenant.enroll");
    await expect(library.getByRole("radio")).toHaveCount(1);
    await search.fill("");
    await library
      .getByRole("radio", {
        name: "Select API Rent tenant enroll · Version 1.0",
        exact: true,
      })
      .focus();
    await page.keyboard.press("ArrowDown");
    await expect(
      library.getByRole("radio", { checked: true }),
    ).not.toHaveAttribute("value", "rent.tenant.enroll:1.0");
    await page.emulateMedia({ forcedColors: "active" });
    await page.addStyleTag({ content: "html { font-size: 200%; }" });
    expect(
      await page
        .locator(".api-integrations")
        .evaluate((root) => root.scrollWidth <= root.clientWidth + 1),
    ).toBe(true);
    const results = await new AxeBuilder({ page })
      .include(".api-integrations")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations).toEqual([]);
    expect(writes).toEqual([]);
  });
}

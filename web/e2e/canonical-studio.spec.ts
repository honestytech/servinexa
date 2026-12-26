import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import type {
  ExperienceDefinition,
  ExperienceDocument,
  StudioApplication,
  StudioTemplate,
} from "@servinexa/contracts";
import type {
  ApplicationAvailability,
  ApplicationPromotion,
  ChannelBinding,
  ChannelConversation,
  StudioDraft,
  StudioVersion,
} from "@servinexa/contracts";
import { fixtureMenu } from "../tests/fixtures";
import { commercialCases } from "./commercial-cases";
import { controlApiRoot, controlApiRoute } from "./control-paths";
import { chooseLanguage, signOut } from "./account-menu";
const adminToken = process.env.SERVINEXA_STUDIO_ADMIN_TOKEN;
if (!adminToken?.startsWith("fixture-studio-admin-"))
  throw new Error("Owned development browser fixture required");

test.beforeEach(async ({ page }, info) => {
  if (info.title.startsWith("automatic localhost sign-in")) return;
  await page.addInitScript(() => {
    const url = new URL(window.location.href);
    if (
      ["/", "/login", "/signup", "/studio", "/portal", "/admin"].includes(
        url.pathname,
      )
    ) {
      url.searchParams.set("local_auth", "manual");
      window.history.replaceState(null, "", url);
    }
  });
});

async function connect(page: Page) {
  await page
    .getByLabel("Customer-service bearer token", { exact: true })
    .fill(adminToken!);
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
  await expect(page.getByRole("heading", { name: /^My apps/ })).toBeVisible();
}
commercialCases(connect);
async function saveMockResponse(page: Page, expected?: Record<string, string>) {
  const configured = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/connect\/apps\/[^/]+\/integrations$/.test(response.url()),
  );
  const button = page.getByRole("button", {
    name: "Save mock response",
    exact: true,
  });
  await button.click();
  const response = await configured;
  expect(response.status()).toBe(201);
  const integration = await response.json();
  expect(integration.mode).toBe("mock");
  if (expected) expect(JSON.parse(integration.response)).toEqual(expected);
  await expect(button).toBeEnabled();
  const persisted = await page.request.get(response.url(), {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  expect(persisted.status()).toBe(200);
  expect((await persisted.json()).items).toContainEqual(integration);
}
test("permanent app offboarding requires explicit consent and leaves retained settings read-only", async ({
  page,
}, info) => {
  const name = "Owned exit " + info.project.name + " " + Date.now();
  const french = info.project.name === "mobile";
  const l = (en: string, fr: string) => (french ? fr : en);
  await page.goto("/studio");
  await connect(page);
  await create(page, name, "1");
  await navigate(page, "App settings");
  if (french) await chooseLanguage(page, "fr");
  const card = page.getByRole("region", {
    name: l("Offboard this application", "Clôturer cette application"),
    exact: true,
  });
  const submit = card.getByRole("button", {
    name: l(
      "Archive and revoke credentials",
      "Archiver et révoquer les identifiants",
    ),
    exact: true,
  });
  await expect(submit).toBeDisabled();
  await card
    .getByLabel(
      l("Retype the application name", "Retapez le nom de l’application"),
      { exact: true },
    )
    .fill(name);
  await card
    .getByLabel(l("Offboarding reason", "Motif de clôture"), { exact: true })
    .fill("Synthetic browser exit");
  await expect(submit).toBeDisabled();
  await card.getByRole("checkbox").check();
  const response = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/offboarding"),
  );
  await submit.click();
  expect((await response).status()).toBe(200);
  await expect(card.getByRole("status")).toHaveText(
    l(
      "Application archived; stored credentials revoked.",
      "Application archivée ; identifiants stockés révoqués.",
    ),
  );
  await expect(card.getByRole("button")).toHaveCount(0);
  await expect(
    page.getByLabel(l("App name", "Nom de l’application"), { exact: true }),
  ).toBeDisabled();
});
async function selectEnvironment(
  page: Page,
  environment: "sandbox" | "production",
) {
  const selector = page.getByRole("combobox", {
    name: "Environment",
    exact: true,
  });
  await selector.selectOption(environment);
  await expect(selector).toHaveValue(environment);
}
async function navigate(
  page: Page,
  name: string,
  connectionTask: "API actions" | "Channels" = "API actions",
) {
  await expect(page.getByLabel("Switch app", { exact: true })).toBeVisible();
  if (
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .isVisible()
  )
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  await page
    .getByRole("navigation", { name: "Main navigation", exact: true })
    .getByRole("button", { name, exact: true })
    .click();
  if (name === "Connections")
    await page.getByRole("tab", { name: connectionTask, exact: true }).click();
}
async function create(
  page: Page,
  name: string,
  template: string | { label: string } = "0",
) {
  await selectEnvironment(page, "sandbox");
  await page.getByRole("button", { name: "Create app", exact: true }).click();
  await page.getByLabel("App name", { exact: true }).fill(name);
  await page
    .getByLabel("Experience template", { exact: true })
    .selectOption(template);
  await expect(
    page.getByLabel("Assigned shortcode", { exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Create draft app", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Open workspace for ${name}`, exact: true })
    .click();
  await navigate(page, "Menu Studio");
}
test("reloading a published menu discards unapplied canvas buffers with matching node IDs", async ({
  page,
}, info) => {
  await page.goto("/studio");
  await connect(page);
  await create(page, "Reload buffers " + info.project.name, {
    label: "Customer support request (EN)",
  });
  await publish(page);
  await editStep(page);
  const editor = page.locator(".canvas-step-editor");
  const field = editor.getByLabel("Step name", { exact: true });
  const originalName = await field.inputValue();
  await field.fill("Discard this local buffer");
  await page.locator(".studio-draft-menu > summary").click();
  let confirmed = false;
  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("reload the published menu");
    confirmed = true;
    await dialog.accept();
  });
  await page
    .getByRole("button", { name: "Reload live menu", exact: true })
    .click();
  await expect(
    page.getByRole("listitem", {
      name: "Published menu reloaded.",
      exact: true,
    }),
  ).toBeVisible();
  expect(confirmed).toBe(true);
  await expect(editor).toHaveCount(0);
  await page.locator(".studio-draft-menu > summary").click();
  await editStep(page);
  await expect(field).toHaveValue(originalName);
});

test("API importer resets discarded previews and reuses the same specification for another operation", async ({
  page,
}, info) => {
  await page.goto("/studio");
  await connect(page);
  await create(page, "Importer reset " + info.project.name, {
    label: "Customer support request (EN)",
  });
  const specification = {
    openapi: "3.0.3",
    info: { title: "Owned import reset", version: "1.0" },
    servers: [{ url: "https://provider.test" }],
    paths: Object.fromEntries(
      ["first", "second"].map((id) => [
        "/" + id,
        {
          get: {
            operationId: id,
            responses: { "200": { description: "Owned synthetic response" } },
          },
        },
      ]),
    ),
  };
  const file = {
    name: "same-spec.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(specification)),
  };
  await navigate(page, "Connections");
  await page.getByRole("button", { name: "Add API", exact: true }).click();
  await page.getByLabel("OpenAPI file", { exact: true }).setInputFiles(file);
  await expect(
    page.getByLabel("OpenAPI operation", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Close API import", exact: true })
    .click();
  await navigate(page, "Menu Studio");
  await page.locator(".studio-draft-menu > summary").click();
  await expect(
    page.getByRole("button", { name: "Export menu", exact: true }),
  ).toBeEnabled();
  await navigate(page, "Connections");
  for (const id of ["first", "second"]) {
    await page.getByRole("button", { name: "Add API", exact: true }).click();
    const picker = page.getByLabel("OpenAPI file", { exact: true });
    await expect(picker).toHaveValue("");
    await picker.setInputFiles(file);
    await page
      .getByLabel("OpenAPI operation", { exact: true })
      .selectOption("GET /" + id);
    await page
      .getByRole("button", { name: "Import operation", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: id === "first" ? "First" : "Second",
        exact: true,
      }),
    ).toBeVisible();
  }
  await expect(page.getByRole("radio")).toHaveCount(2);
});

test("Studio file import and export preserve saved drafts without publishing", async ({
  page,
}, info) => {
  const { canonicalJson, parseExperience, parseJson } =
    await import("@servinexa/contracts");
  const name = "Studio files " + info.project.name;
  await page.goto("/studio");
  await connect(page);
  const applicationCreated = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/studio/apps"),
  );
  await create(page, name, { label: "Customer support request (EN)" });
  const creation = await applicationCreated;
  expect(creation.status()).toBe(201);
  const appId = ((await creation.json()) as StudioApplication).id;
  const path = new URL(creation.url()).pathname + "/" + appId;
  const headers = { Authorization: `Bearer ${adminToken}` };
  const initialDrafts = await page.request.get(path + "/drafts", { headers });
  expect(initialDrafts.status()).toBe(200);
  const before = await initialDrafts.json();
  const original = before.items[0] as StudioDraft;
  const entry = JSON.parse(original.definition).entry as string;
  const authored: ExperienceDocument = {
    definition: canonicalJson({
      ...parseExperience(parseJson(original.definition)),
      name: "😀".repeat(119) + "A",
    }),
    capabilities: original.capabilities,
    canvas: {
      names: { ...original.canvas.names, [entry]: "An authored menu name" },
      positions: { ...original.canvas.positions, [entry]: { x: 321, y: 123 } },
    },
  };
  await navigate(page, "Connections");
  await page.getByLabel("API action ID", { exact: true }).fill("unapplied_api");
  await page.getByRole("tab", { name: "Authorization", exact: true }).click();
  await page
    .getByLabel("Authorization type", { exact: true })
    .selectOption("bearer");
  await page
    .getByLabel("Token", { exact: true })
    .fill("synthetic-before-import");
  await navigate(page, "Menu Studio");
  await page.locator(".studio-draft-menu > summary").click();
  await expect(
    page.getByRole("button", { name: "Export menu", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Import menu", exact: true }).click();
  const consentDialog = page.getByRole("dialog", {
    name: "Import menu",
    exact: true,
  });
  await consentDialog.getByLabel("Studio file", { exact: true }).setInputFiles({
    name: "consent.studio.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(authored)),
  });
  await expect(consentDialog.getByRole("checkbox")).toBeVisible();
  await expect(
    consentDialog.getByRole("button", {
      name: "Validate and save draft",
      exact: true,
    }),
  ).toBeDisabled();
  await consentDialog
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await page.locator(".studio-draft-menu > summary").click();
  await editStep(page, entry);
  const editor = page.locator(".canvas-step-editor");
  await editor
    .getByLabel("Step name", { exact: true })
    .fill("Unapplied step name");
  const french = info.project.name === "mobile";
  const l = (en: string, fr: string) => (french ? fr : en);
  if (french) await chooseLanguage(page, "fr");
  const writes: string[] = [];
  page.on("request", (request) => {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method()))
      writes.push(new URL(request.url()).pathname);
  });
  await page.locator(".studio-draft-menu > summary").click();
  await page
    .getByRole("button", {
      name: l("Import menu", "Importer un menu"),
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog", {
    name: l("Import menu", "Importer un menu"),
    exact: true,
  });
  const picker = dialog.getByLabel(l("Studio file", "Fichier Studio"), {
    exact: true,
  });
  const save = dialog.getByRole("button", {
    name: l("Validate and save draft", "Valider et enregistrer le brouillon"),
    exact: true,
  });
  const malformedSource = JSON.stringify(authored);
  const malformed = Buffer.from(malformedSource);
  malformed[
    Buffer.byteLength(malformedSource.slice(0, malformedSource.indexOf("😀")))
  ] = 0xff;
  await picker.setInputFiles({
    name: "malformed.studio.json",
    mimeType: "application/json",
    buffer: malformed,
  });
  await expect(dialog.getByRole("alert")).toHaveText(
    l(
      "Choose a valid .studio.json experience document.",
      "Choisissez un document d’expérience .studio.json valide.",
    ),
  );
  await expect(save).toBeDisabled();
  expect(writes).toEqual([]);
  await picker.setInputFiles({
    name: "future.studio.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        ...authored,
        definition: JSON.stringify({
          ...JSON.parse(authored.definition),
          schema_version: "99.0",
        }),
      }),
    ),
  });
  await expect(dialog.getByRole("alert")).toContainText("99.0");
  await expect(save).toBeDisabled();
  expect(writes).toEqual([]);
  const poisoned = parseExperience(parseJson(authored.definition));
  poisoned.messages[Object.keys(poisoned.messages)[0]!] =
    "Bearer synthetic-private-fixture";
  await picker.setInputFiles({
    name: "blocked.studio.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        ...authored,
        definition: canonicalJson(poisoned),
      }),
    ),
  });
  const rejectedResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(`/studio/apps/${appId}/validate`),
  );
  await dialog.getByRole("checkbox").check();
  let releaseValidation!: () => void;
  const validationHold = new Promise<void>((resolve) => {
    releaseValidation = resolve;
  });
  const validationPath = "**/studio/apps/" + appId + "/validate";
  await page.route(validationPath, async (route) => {
    await validationHold;
    await route.continue();
  });
  await save.click();
  await expect(page.locator(".canvas-editor-panel")).toHaveAttribute(
    "inert",
    "",
  );
  await expect(
    editor.getByLabel(l("Step name", "Nom de l’étape"), { exact: true }),
  ).toHaveValue("Unapplied step name");
  releaseValidation();
  const rejected = await rejectedResponse;
  await page.unroute(validationPath);
  expect(rejected.status()).toBe(422);
  expect(await rejected.json()).toMatchObject({ error: "SECRET_PAYLOAD" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveText(
    l(
      "Credentials are forbidden in experience documents.",
      "Les identifiants secrets sont interdits dans les documents.",
    ),
  );
  await expect(
    editor.getByLabel(l("Step name", "Nom de l’étape"), { exact: true }),
  ).toHaveValue("Unapplied step name");
  expect(
    (await (await page.request.get(path + "/drafts", { headers })).json())
      .total,
  ).toBe(before.total);
  await expect(save).toBeEnabled();
  await picker.setInputFiles({
    name: "synthetic.studio.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(authored)),
  });
  await expect(dialog.locator(".fui-MessageBar")).toHaveCount(0);
  await expect(dialog.getByRole("textbox")).toHaveValue("😀".repeat(119) + "A");
  await dialog.getByRole("textbox").fill("😀".repeat(120) + " edited");
  await expect(dialog.getByRole("textbox")).toHaveValue(
    "😀".repeat(120) + " edited",
  );
  await dialog.getByRole("checkbox").check();
  await expect(save).toBeEnabled();
  expect(
    (await new AxeBuilder({ page }).include('[role="dialog"]').analyze())
      .violations,
  ).toEqual([]);
  await dialog.getByRole("textbox").fill("Imported typed menu");
  const draftPath = "**/studio/apps/" + appId + "/drafts";
  await page.route(draftPath, (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 409, json: { error: "VERSION_CONFLICT" } })
      : route.continue(),
  );
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText(
    l("The version changed.", "La version a changé."),
  );
  await expect(
    editor.getByLabel(l("Step name", "Nom de l’étape"), { exact: true }),
  ).toHaveValue("Unapplied step name");
  await page.unroute(draftPath);
  const savedResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(`/studio/apps/${appId}/drafts`),
  );
  await save.click();
  const response = await savedResponse;
  expect(response.status()).toBe(201);
  const saved = (await response.json()) as StudioDraft;
  expect(saved).toMatchObject({
    ...authored,
    title: "Imported typed menu",
    base_version: 0,
    status: "draft",
  });
  expect(saved.id).not.toBe(original.id);
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: l("Export menu", "Exporter le menu"),
      exact: true,
    }),
  ).toBeEnabled();
  const pendingDownload = page.waitForEvent("download");
  await page
    .getByRole("button", {
      name: l("Export menu", "Exporter le menu"),
      exact: true,
    })
    .click();
  const download = await pendingDownload;
  expect(download.suggestedFilename()).toMatch(/\.studio\.json$/);
  const stream = await download.createReadStream();
  let contents = "";
  for await (const chunk of stream!) contents += chunk.toString();
  expect(JSON.parse(contents)).toEqual(authored);
  const after = await (
    await page.request.get(path + "/drafts", { headers })
  ).json();
  expect(after.total).toBe(before.total + 1);
  expect(
    (await (await page.request.get(path, { headers })).json()).version,
  ).toBe(0);
  expect(
    (await (await page.request.get(path + "/versions", { headers })).json())
      .total,
  ).toBe(0);
  if (french) await chooseLanguage(page, "en");
  await navigate(page, "Connections");
  await expect(page.getByLabel("API action ID", { exact: true })).toHaveValue(
    "new_api",
  );
  await page.getByRole("tab", { name: "Authorization", exact: true }).click();
  await page
    .getByLabel("Authorization type", { exact: true })
    .selectOption("bearer");
  await expect(page.getByLabel("Token", { exact: true })).toHaveValue("");
  expect(writes).toEqual([
    path + "/validate",
    path + "/validate",
    path + "/drafts",
    path + "/validate",
    path + "/drafts",
    path + "/validate",
  ]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});
test("existing nodes change type with confirmation, undo and saved-draft persistence", async ({
  page,
}, info) => {
  const name = "Type changes " + info.project.name;
  await page.goto("/studio");
  await connect(page);
  await create(page, name, { label: "Offers and subscriptions (EN)" });
  const node = page.locator('.react-flow__node[data-id="start"]');
  await node.getByRole("button", { name: "Edit step", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Edit step", exact: true });
  await editor
    .getByRole("combobox", { name: "Node type", exact: true })
    .selectOption("collect");
  await expect(
    editor.getByRole("button", { name: "Apply step", exact: true }),
  ).toBeDisabled();
  const typeChange = page.getByRole("dialog", {
    name: "Change node type?",
    exact: true,
  });
  await typeChange
    .getByRole("button", { name: "Keep current type", exact: true })
    .click();
  await expect(
    editor.getByRole("combobox", { name: "Node type", exact: true }),
  ).toHaveValue("menu");
  await editor
    .getByRole("combobox", { name: "Node type", exact: true })
    .selectOption("collect");
  await typeChange
    .getByRole("button", { name: "Change node type", exact: true })
    .click();
  await expect(typeChange).toHaveCount(0);
  await editor
    .getByRole("combobox", { name: "Save answer to variable", exact: true })
    .selectOption("currency");
  await editor
    .getByRole("combobox", { name: "Next step", exact: true })
    .selectOption("welcome");
  await editor.getByRole("button", { name: "Apply step", exact: true }).click();
  await expect(
    node.getByRole("list", { name: "Menu choices", exact: true }),
  ).toHaveCount(0);
  await expect(node).toContainText("Choose your currency");
  await page
    .getByRole("button", { name: "Undo canvas change", exact: true })
    .click();
  await expect(
    node
      .getByRole("list", { name: "Menu choices", exact: true })
      .getByRole("listitem"),
  ).toHaveCount(3);
  await page
    .getByRole("button", { name: "Redo canvas change", exact: true })
    .click();
  await expect(
    node.getByRole("list", { name: "Menu choices", exact: true }),
  ).toHaveCount(0);
  await save(page);
  await page.goto("/studio");
  await connect(page);
  await page
    .getByRole("button", { name: `Open workspace for ${name}`, exact: true })
    .click();
  await navigate(page, "Menu Studio");
  await node.getByRole("button", { name: "Edit step", exact: true }).click();
  await expect(
    editor.getByRole("combobox", { name: "Node type", exact: true }),
  ).toHaveValue("collect");
  await expect(
    editor.getByRole("combobox", {
      name: "Save answer to variable",
      exact: true,
    }),
  ).toHaveValue("currency");
  await expect(
    editor.getByRole("combobox", { name: "Next step", exact: true }),
  ).toHaveValue("welcome");
  await expect(
    editor.getByRole("textbox", { name: "Step message", exact: true }),
  ).toHaveValue("Choose your currency");
});

test("public guide captures current Studio screens using synthetic subscription data", async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== "desktop",
    "The guide uses one desktop capture per authoring screen.",
  );
  await page.goto("/studio");
  await connect(page);
  await create(page, "Guide demonstration", {
    label: "Offers and subscriptions (EN)",
  });
  const canvas = page.getByRole("region", {
    name: "Experience canvas",
    exact: true,
  });
  // Large flows open readable at 100%; the guide shows the whole flow.
  await page.getByRole("button", { name: "Fit view", exact: true }).click();
  await expect(
    canvas.locator('.react-flow__node[data-id="start"]'),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Fit view", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await canvas.screenshot({ path: info.outputPath("guide-studio-canvas.png") });
  await canvas
    .locator('.react-flow__node[data-id="start"]')
    .getByRole("button", { name: "Edit step", exact: true })
    .click();
  const editor = page.getByRole("dialog", { name: "Edit step", exact: true });
  await expect(
    editor.getByRole("tab", { name: "Content", exact: true }),
  ).toBeVisible();
  await editor.screenshot({ path: info.outputPath("guide-studio-editor.png") });
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Simulator", exact: true }).click();
  const simulator = page.getByRole("dialog", {
    name: "Simulator",
    exact: true,
  });
  await simulator
    .getByRole("button", { name: "Start preview", exact: true })
    .click();
  await expect(
    simulator.getByRole("region", {
      name: "Simulated USSD response",
      exact: true,
    }),
  ).toContainText("Choose your currency");
  await simulator
    .locator(".phone")
    .screenshot({ path: info.outputPath("guide-studio-simulator.png") });
});

async function createLocalProductionFixture(
  page: Page,
  name: string,
  template: string | { label: string } = "0",
) {
  const headers = { Authorization: `Bearer ${adminToken}` };
  const api = controlApiRoot;
  const templatesResponse = await page.request.get(`${api}/studio/templates`, {
    headers,
  });
  expect(templatesResponse.ok()).toBe(true);
  const templates = (await templatesResponse.json()) as {
    items: StudioTemplate[];
  };
  const source =
    typeof template === "string"
      ? templates.items[Number(template)]
      : templates.items.find((item) => item.name === template.label);
  expect(source).toBeDefined();
  // Only owned development actors bypass KYC for local channel regression fixtures.
  const creation = await page.request.post(`${api}/studio/apps`, {
    headers,
    data: {
      name,
      description: "Owned local channel fixture",
      environment: "production",
    },
  });
  expect(creation.status()).toBe(201);
  const app = (await creation.json()) as StudioApplication;
  expect(app.environment).toBe("production");
  const draft = await page.request.post(`${api}/studio/apps/${app.id}/drafts`, {
    headers,
    data: {
      definition: source!.definition,
      capabilities: source!.capabilities,
      canvas: source!.canvas,
      title: name,
      base_version: 0,
    },
  });
  expect(draft.status()).toBe(201);
  await selectEnvironment(page, "production");
  await page
    .getByRole("button", { name: `Open workspace for ${name}`, exact: true })
    .click();
  await navigate(page, "Menu Studio");
}
async function inspect(page: Page) {
  await page
    .getByRole("button", { name: "Flow settings", exact: true })
    .click();
}
async function editStep(page: Page, id?: string) {
  if (id) {
    await page.getByRole("button", { name: "Fit view", exact: true }).click();
    await page
      .locator(`.react-flow__node[data-id="${id}"]`)
      .getByRole("button", { name: /^Edit / })
      .click();
  } else {
    await showCanvasTools(page);
    await page
      .getByRole("button", { name: "Edit selected step", exact: true })
      .click();
  }
}
async function closeSettings(page: Page) {
  await page
    .getByRole("button", { name: "Close flow settings", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Flow settings", exact: true }),
  ).toHaveCount(0);
}
async function showCanvasTools(page: Page) {
  await expect(
    page.getByRole("region", { name: "Experience canvas", exact: true }),
  ).toBeVisible();
  const toggle = page.getByRole("button", {
    name: "More canvas tools",
    exact: true,
  });
  if (
    (await toggle.isVisible()) &&
    (await toggle.getAttribute("aria-expanded")) === "false"
  )
    await toggle.click();
}
async function hideCanvasTools(page: Page) {
  const toggle = page.getByRole("button", {
    name: "More canvas tools",
    exact: true,
  });
  if (
    (await toggle.isVisible()) &&
    (await toggle.getAttribute("aria-expanded")) === "true"
  )
    await toggle.click();
}
async function save(page: Page) {
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Save menu draft",
    exact: true,
  });
  await dialog
    .getByRole("textbox", { name: "Draft name", exact: true })
    .fill("Experience draft");
  await dialog.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByRole("listitem", {
      name: "Draft saved. Nothing has been published.",
      exact: true,
    }),
  ).toBeVisible();
}
async function publish(page: Page) {
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.keyboard.press("Tab");
  expect(
    await page
      .getByRole("dialog")
      .evaluate((dialog) => dialog.contains(document.activeElement)),
  ).toBe(true);
  await page
    .getByRole("button", { name: "Confirm publication", exact: true })
    .click();
  await expect(
    page.getByRole("listitem", {
      name: "Version 1 published successfully.",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Refresh data", exact: true }),
  ).toBeEnabled();
}

test("document-free Sandbox authoring promotes an immutable version to a separate Production draft without losing canvas edits", async ({
  page,
}, info) => {
  const headers = { Authorization: `Bearer ${adminToken}` };
  const api = controlApiRoot;
  const name = `Environment journey ${info.project.name} ${crypto.randomUUID()}`;
  const savedMessage = "Authored sandbox welcome, saved and published.";
  const dirtyMessage = "Unsaved sandbox welcome must stay on this canvas.";
  await page.route(controlApiRoute("studio/templates"), async (route) => {
    expect(route.request().method()).toBe("GET");
    await route.fulfill({ json: { items: [] } });
  });
  await page.goto("/studio");
  await connect(page);
  const environment = page.getByRole("combobox", {
    name: "Environment",
    exact: true,
  });
  await expect(environment).toHaveValue("sandbox");
  await expect(
    page.getByText("Build and test your apps in Sandbox", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Business verification", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Create app", exact: true }).click();
  const creation = page.getByRole("dialog", {
    name: "Create a customer-owned app",
    exact: true,
  });
  await expect(
    creation.getByRole("heading", {
      name: "Your exact starter content",
      exact: true,
    }),
  ).toBeVisible();
  await creation.getByLabel("App name", { exact: true }).fill(name);
  await creation
    .getByLabel("Welcome menu text", { exact: true })
    .fill("Original authored sandbox welcome.");
  await creation.getByLabel("Exit option input", { exact: true }).fill("0");
  await creation
    .getByLabel("Exit option label", { exact: true })
    .fill("Finish");
  await creation
    .getByLabel("Goodbye menu text", { exact: true })
    .fill("Authored sandbox goodbye.");
  await creation
    .getByRole("checkbox", {
      name: "I approve this exact starter menu for my new app.",
      exact: true,
    })
    .check();
  const createdResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `${api}/studio/apps` &&
      response.request().method() === "POST",
  );
  await creation
    .getByRole("button", { name: "Create draft app", exact: true })
    .click();
  const created = await createdResponse;
  expect(created.status()).toBe(201);
  const sandbox = (await created.json()) as StudioApplication;
  expect(sandbox).toMatchObject({ environment: "sandbox", version: 0 });
  expect(sandbox.source_application_id).toBeUndefined();
  const appPath = `${api}/studio/apps/${sandbox.id}`;
  await page
    .getByRole("button", { name: `Open workspace for ${name}`, exact: true })
    .click();
  await navigate(page, "Menu Studio");
  const starterResponse = await page.request.get(`${appPath}/drafts?offset=0`, {
    headers,
  });
  expect(starterResponse.ok()).toBe(true);
  const starter = ((await starterResponse.json()) as { items: StudioDraft[] })
    .items[0]!;
  const entry = String(JSON.parse(starter.definition).entry);
  await editStep(page, entry);
  await page
    .getByRole("textbox", { name: "Step message", exact: true })
    .fill(savedMessage);
  await page.getByRole("button", { name: "Apply step", exact: true }).click();
  await save(page);
  await publish(page);
  const versionsResponse = await page.request.get(
    `${appPath}/versions?offset=0`,
    { headers },
  );
  expect(versionsResponse.ok()).toBe(true);
  const versions = (await versionsResponse.json()) as {
    items: StudioVersion[];
  };
  expect(versions.items).toHaveLength(1);
  const immutable = versions.items[0]!;
  expect(immutable.definition).toContain(savedMessage);
  await page.getByRole("button", { name: "Simulator", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "Simulator", exact: true });
  await preview
    .getByRole("button", { name: "Start preview", exact: true })
    .click();
  await expect(
    preview.getByRole("region", {
      name: "Simulated USSD response",
      exact: true,
    }),
  ).toContainText(savedMessage);
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await editStep(page, entry);
  await page
    .getByRole("textbox", { name: "Step message", exact: true })
    .fill(dirtyMessage);
  await page.getByRole("button", { name: "Apply step", exact: true }).click();
  const decline = page.waitForEvent("dialog");
  const declinedSwitch = environment.selectOption("production");
  const declined = await decline;
  expect(declined.type()).toBe("confirm");
  expect(declined.message()).toContain("Discard unsaved changes");
  await declined.dismiss();
  await declinedSwitch;
  await expect(environment).toHaveValue("sandbox");
  await navigate(page, "Versions / Audit");
  const mutations: string[] = [];
  page.on("request", (request) => {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method()))
      mutations.push(new URL(request.url()).pathname);
  });
  await page
    .getByRole("button", {
      name: "Promote to production: version 1",
      exact: true,
    })
    .click();
  const promotion = page.getByRole("dialog", {
    name: "Promote to production",
    exact: true,
  });
  const confirmPromotion = promotion.getByRole("button", {
    name: "Create production draft",
    exact: true,
  });
  await expect(confirmPromotion).toBeDisabled();
  await expect(promotion).toContainText(
    "Workspace verification is reused, not repeated for each promotion.",
  );
  await promotion
    .getByRole("textbox", { name: "Promotion reason", exact: true })
    .fill("Reviewed authored sandbox publication.");
  const promotedResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `${appPath}/promotions` &&
      response.request().method() === "POST",
  );
  await confirmPromotion.click();
  const promoted = await promotedResponse;
  expect(promoted.ok(), await promoted.text()).toBe(true);
  const result = (await promoted.json()) as ApplicationPromotion;
  expect(result.created).toBe(true);
  expect(result.application.id).not.toBe(sandbox.id);
  expect(result.application).toMatchObject({
    environment: "production",
    source_application_id: sandbox.id,
    version: 0,
  });
  expect(result.draft).toMatchObject({
    status: "draft",
    definition: immutable.definition,
    capabilities: immutable.capabilities,
    canvas: immutable.canvas,
    promoted_from: {
      application_id: sandbox.id,
      version_id: immutable.id,
      fingerprint: immutable.fingerprint,
    },
  });
  await expect(promotion).toHaveCount(0);
  await expect(page.getByLabel("Switch app", { exact: true })).toHaveValue(
    sandbox.id,
  );
  await expect(environment).toHaveValue("sandbox");
  await expect(
    page.getByRole("listitem", {
      name: "Production draft ready. Nothing was published or activated; your current canvas is unchanged.",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Application promoted to production draft", { exact: true }),
  ).toHaveCount(0);
  await navigate(page, "Menu Studio");
  await editStep(page, entry);
  await expect(
    page.getByRole("textbox", { name: "Step message", exact: true }),
  ).toHaveValue(dirtyMessage);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(mutations).toEqual([`${appPath}/promotions`]);
  const productionPath = `${api}/studio/apps/${result.application.id}`;
  const productionVersions = await page.request.get(
    `${productionPath}/versions?offset=0`,
    { headers },
  );
  expect(productionVersions.ok()).toBe(true);
  expect((await productionVersions.json()).items).toEqual([]);
  const productionDrafts = await page.request.get(
    `${productionPath}/drafts?offset=0`,
    { headers },
  );
  expect(productionDrafts.ok()).toBe(true);
  expect((await productionDrafts.json()).items).toEqual([result.draft]);
  const unchangedVersions = await page.request.get(
    `${appPath}/versions?offset=0`,
    { headers },
  );
  expect(unchangedVersions.ok()).toBe(true);
  expect((await unchangedVersions.json()).items).toEqual(versions.items);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  const leave = page.waitForEvent("dialog");
  const acceptedSwitch = environment.selectOption("production");
  const confirmation = await leave;
  expect(confirmation.type()).toBe("confirm");
  expect(confirmation.message()).toContain("Discard unsaved changes");
  await confirmation.accept();
  await acceptedSwitch;
  await expect(page.getByRole("heading", { name: /^My apps/ })).toBeVisible();
  await expect(environment).toHaveValue("production");
  await expect(
    page.getByRole("button", {
      name: `Open workspace for ${result.application.name}`,
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: `Open workspace for ${name}`,
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    page.getByText(
      "Complete provider onboarding and contracts directly with your channel provider. Servinexa validates technical connections and production authorization.",
      { exact: true },
    ),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: `Open workspace for ${result.application.name}`,
      exact: true,
    })
    .click();
  await navigate(page, "Versions / Audit");
  await expect(page.getByLabel("Switch app", { exact: true })).toHaveValue(
    result.application.id,
  );
  await expect(
    page.getByText("Application promoted to production draft", { exact: true }),
  ).toBeVisible();
});

test("app and version availability has accessible confirmations and scoped channel enforcement", async ({
  page,
}, info) => {
  const headers = { Authorization: `Bearer ${adminToken}` };
  const api = controlApiRoot;
  const name = `Availability ${info.project.name}`;
  const created = await page.request.post(`${api}/studio/apps`, {
    headers,
    data: {
      name,
      description: "Owned availability browser fixture",
      environment: "production",
    },
  });
  expect(created.status()).toBe(201);
  const app = (await created.json()) as StudioApplication;
  const appPath = `${api}/studio/apps/${app.id}`;
  const saved = await page.request.post(`${appPath}/drafts`, {
    headers,
    data: {
      title: "Availability publication",
      base_version: 0,
      definition: JSON.stringify({
        schema_version: "1.1",
        id: "availability.browser",
        name,
        entry: "start",
        default_locale: "en",
        variables: {},
        capability_refs: {},
        messages: { start: "Choose an option.", end: "Complete." },
        nodes: {
          start: {
            type: "menu",
            message: "start",
            choices: [{ id: "1", label: "Finish", target: "end" }],
          },
          end: { type: "end", message: "end" },
        },
      }),
      capabilities: "[]",
      canvas: { positions: {}, names: {} },
    },
  });
  expect(saved.status()).toBe(201);
  const draft = (await saved.json()) as StudioDraft;
  const published = await page.request.post(
    `${appPath}/drafts/${draft.id}/publish`,
    {
      headers,
      data: { revision: draft.revision },
    },
  );
  expect(published.status()).toBe(200);
  const version = (await published.json()) as StudioVersion;
  const bound = await page.request.post(
    `${api}/connect/apps/${app.id}/channel-bindings`,
    {
      headers,
      data: {
        channel: "web_chat",
        version_id: version.id,
        name: "Availability browser channel",
      },
    },
  );
  expect(bound.status()).toBe(200);
  const binding = (await bound.json()) as ChannelBinding;
  const start = (client_id: string) =>
    page.request.post(`${api}/channels/web-chat/conversations`, {
      headers,
      data: { binding_id: binding.id, client_id, locale: "en" },
    });
  const opened = await start("existing");
  expect(opened.status()).toBe(200);
  const existing = (await opened.json()) as ChannelConversation;
  await page.goto("/studio");
  await connect(page);
  await selectEnvironment(page, "production");
  await page
    .getByRole("button", { name: `Open workspace for ${name}`, exact: true })
    .click();
  await navigate(page, "App settings");
  await expect(
    page.getByRole("heading", { name: "App availability", exact: true }),
  ).toBeVisible();
  const transition = async (label: string, reason: string) => {
    await page.getByRole("button", { name: label, exact: true }).click();
    const dialog = page.getByRole("dialog");
    const confirm = dialog.getByRole("button", {
      name: `Confirm: ${label}`,
      exact: true,
    });
    await expect(confirm).toBeDisabled();
    await page.keyboard.press("Tab");
    expect(
      await dialog.evaluate((element) =>
        element.contains(document.activeElement),
      ),
    ).toBe(true);
    const reasonField = dialog.getByRole("textbox", {
      name: "Reason for availability change",
      exact: true,
    });
    await expect(reasonField).toBeVisible();
    await reasonField.fill(reason);
    await expect(confirm).toBeEnabled();
    await confirm.click();
  };
  await transition("Pause availability", "Browser maintenance review");
  await expect(
    page.getByRole("button", { name: "Resume availability", exact: true }),
  ).toBeVisible();
  expect(
    (
      (await (
        await page.request.get(`${appPath}/availability`, { headers })
      ).json()) as ApplicationAvailability
    ).availability.state,
  ).toBe("paused");
  expect(await (await start("paused-new")).json()).toEqual({
    error: "APP_PAUSED",
  });
  expect(
    (
      await page.request.get(
        `${api}/channels/web-chat/conversations/${existing.id}`,
        { headers },
      )
    ).status(),
  ).toBe(200);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({
    path: info.outputPath("app-availability.png"),
    fullPage: true,
  });
  await transition("Resume availability", "Browser availability restored");
  await expect(
    page.getByRole("button", { name: "Pause availability", exact: true }),
  ).toBeVisible();
  await navigate(page, "Versions / Audit");
  await page
    .getByRole("button", {
      name: "Manage availability: version 1",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("heading", { name: "Version 1 availability", exact: true }),
  ).toBeVisible();
  await transition("Unpublish", "Browser version withdrawal");
  await expect(
    page.getByRole("button", { name: "Restore availability", exact: true }),
  ).toBeVisible();
  expect(await (await start("withdrawn-new")).json()).toEqual({
    error: "APP_UNPUBLISHED",
  });
  const scoped = (await (
    await page.request.get(`${appPath}/availability?version_id=${version.id}`, {
      headers,
    })
  ).json()) as ApplicationAvailability;
  expect(scoped.application_availability.state).toBe("active");
  expect(scoped.availability.state).toBe("unpublished");
  await transition("Restore availability", "Browser version restored");
  await expect(
    page.getByRole("button", { name: "Unpublish", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect((await start("restored-new")).status()).toBe(200);
  await page.reload();
  await connect(page);
  await selectEnvironment(page, "production");
  await page
    .getByRole("button", { name: `Open workspace for ${name}`, exact: true })
    .click();
  await navigate(page, "App settings");
  await expect(
    page.getByText("Browser availability restored", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("Studio actions keep contextual icons, readable names and comfortable touch targets", async ({
  page,
}) => {
  await page.goto("/studio");
  await connect(page);
  await selectEnvironment(page, "sandbox");
  await expect(
    page.getByRole("button", {
      name: "Open workspace for JobAlert (4308)",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "Open workspace for JobAlert (4308)",
      exact: true,
    })
    .click();
  async function checkActions() {
    const problems = await page
      .locator(".app-shell button, .flow-settings-drawer button")
      .evaluateAll((buttons) =>
        buttons.flatMap((button) => {
          const bounds = button.getBoundingClientRect();
          if (
            !bounds.width ||
            !bounds.height ||
            getComputedStyle(button).visibility === "hidden" ||
            button.closest(
              '[hidden], [aria-hidden="true"], .react-flow__viewport',
            )
          )
            return [];
          const name = (
            button.getAttribute("aria-label") ||
            button.textContent ||
            ""
          ).trim();
          const issues = [];
          if (!name) issues.push("missing accessible name");
          // Compact property panels use 28px desktop controls, retaining 44px on mobile.
          // The dense console shell uses 32px controls for a fine pointer on wide screens.
          const desktopPointer =
            innerWidth > 600 && !matchMedia("(pointer: coarse)").matches;
          const minimum =
            innerWidth > 600 && button.closest(".studio-properties")
              ? 28
              : button.closest(".modern-studio .graph-panel")
                ? 36
                : desktopPointer
                  ? 32
                  : 44;
          if (bounds.width < minimum || bounds.height < minimum)
            issues.push(`touch target smaller than ${minimum}px`);
          if (
            button.classList.contains("action-button") &&
            !(
              button.getAttribute("role") === "tab" &&
              button.closest(".studio-properties-tabs")
            ) &&
            !button.querySelector("svg")
          )
            issues.push("missing action icon");
          return issues.map((issue) => `${name}: ${issue}`);
        }),
      );
    expect(problems).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  for (const section of [
    "Overview",
    "Menu Studio",
    "AI Assistant",
    "Connections",
    "Delivery / Outbox",
    "Versions / Audit",
    "App settings",
  ]) {
    await navigate(page, section);
    await checkActions();
    if (section === "Menu Studio") {
      await expect(page.locator(".react-flow__attribution")).toHaveCount(0);
      expect(
        (await page.locator(".toolbar-actions").boundingBox())!.height,
      ).toBeLessThanOrEqual(48);
      await expect(
        page.getByLabel("Select saved draft", { exact: true }),
      ).toBeHidden();
      const graphBounds = (await page.locator(".graph-panel").boundingBox())!;
      expect(graphBounds.height).toBeGreaterThanOrEqual(
        page.viewportSize()!.height * 0.7,
      );
      await page.locator(".studio-draft-menu > summary").click();
      await expect(
        page.getByRole("button", { name: "Reload draft", exact: true }),
      ).toBeVisible();
      await checkActions();
      await page.locator(".studio-draft-menu > summary").press("Escape");
      await expect(
        page.getByLabel("Select saved draft", { exact: true }),
      ).toBeHidden();
      await editStep(page, "currency");
      const bindings = page.locator(".choice-variable-bindings").first();
      await bindings.locator("summary").click();
      const remove = bindings.getByRole("button", {
        name: "Remove assignment currency",
        exact: true,
      });
      await remove.scrollIntoViewIfNeeded();
      await expect(remove).toBeVisible();
      await expect(remove).toHaveClass(/danger/);
      const defaultColor = await remove.evaluate(
        (button) => getComputedStyle(button).color,
      );
      await remove.hover();
      expect(
        await remove.evaluate((button) => getComputedStyle(button).color),
      ).toBe(defaultColor);
      await checkActions();
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await inspect(page);
      await page.getByRole("tab", { name: "Variables", exact: true }).click();
      await page.getByText("New variable", { exact: true }).click();
      await page
        .getByRole("button", { name: "Add variable", exact: true })
        .scrollIntoViewIfNeeded();
      await checkActions();
      await closeSettings(page);
    }
  }
});

test("workspace header separates labeled app context from session and language controls at every screen size", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/studio");
  await connect(page);
  await create(page, `Header organization ${info.project.name}`);
  const header = page.locator(".workspace-header");
  const context = header.getByRole("region", {
    name: "Selected app workspace",
  });
  const selector = context.getByRole("combobox", {
    name: "Switch app",
    exact: true,
  });
  const application = await selector.inputValue();
  await expect(context.getByText("App", { exact: true })).toBeVisible();
  await expect(context.locator(".workspace-environment label")).toContainText(
    "Environment",
  );
  await expect(
    context.getByRole("group", { name: "Status", exact: true }),
  ).toContainText("Draft");
  await expect(
    context.getByRole("group", { name: "Interface language" }),
  ).toHaveCount(0);
  await expect(
    header.getByRole("group", { name: "Interface language" }),
  ).toHaveCount(0);
  await header
    .getByRole("button", { name: /^Account: workspace, language/ })
    .click();
  await expect(
    header.getByRole("group", { name: "Interface language" }),
  ).toBeVisible();
  await expect(header.locator(".workspace-session")).toContainText("Connected");
  for (const width of [1440, 1024, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(
      await header.evaluate(
        (element) => element.scrollWidth <= element.clientWidth + 1,
      ),
    ).toBe(true);
    if ([1440, 390].includes(width))
      await header.screenshot({
        path: info.outputPath(`workspace-header-${width}-en.png`),
      });
  }
  await chooseLanguage(header, "fr");
  await expect(header.getByText("Langue", { exact: true })).toBeVisible();
  await expect(
    header.getByRole("group", { name: "État", exact: true }),
  ).toContainText("Brouillon");
  await page.keyboard.press("Escape");
  await expect(
    header.getByRole("group", { name: "Langue de l’interface" }),
  ).toHaveCount(0);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  expect(
    await header.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
  const controlsFit = await header.evaluate((element) => {
    const frame = element.getBoundingClientRect();
    const boxes = Array.from(element.querySelectorAll("button,select"))
      .map((control) => control.getBoundingClientRect())
      .filter((box) => box.width && box.height);
    return (
      boxes.every(
        (box) => box.left >= frame.left - 1 && box.right <= frame.right + 1,
      ) &&
      !boxes.some((a, index) =>
        boxes
          .slice(index + 1)
          .some(
            (b) =>
              Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1,
          ),
      )
    );
  });
  expect(controlsFit).toBe(true);
  await expect(header.locator("#workspace-app-switcher")).toHaveValue(
    application,
  );
  await header.screenshot({
    path: info.outputPath("workspace-header-320-fr-enlarged.png"),
  });
  await page.emulateMedia({ forcedColors: "active" });
  await expect(
    header.getByRole("group", { name: "État", exact: true }),
  ).toBeVisible();
});

test("canvas node types use accessible icons instead of text badges", async ({
  page,
}, info) => {
  await page.goto("/studio");
  await connect(page);
  await create(page, `Node type icons ${info.project.name}`);
  const header = page.locator(".workspace-header");
  await expect(
    header.getByRole("combobox", { name: "Environment", exact: true }),
  ).toHaveCount(1);
  await expect(
    header.locator(".workspace-environment .studio-badge"),
  ).toHaveCount(0);
  await expect(
    header.getByRole("group", { name: "Status", exact: true }),
  ).toContainText("Draft");
  await expect(header.locator(".workspace-session")).toContainText("Developer");
  await expect(
    header
      .getByRole("combobox", { name: "Switch app", exact: true })
      .locator("option:checked"),
  ).not.toHaveText(/·\s*$/);
  const canvas = page.getByRole("region", {
    name: "Experience canvas",
    exact: true,
  });
  for (const kind of ["Menu", "Decision"]) {
    await canvas.getByRole("button", { name: "Add step", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Add step", exact: true })
      .getByRole("button", { name: kind, exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Edit step", exact: true })
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
  }
  for (const label of [
    "Menu",
    "Collect an answer",
    "Decision",
    "API action",
    "End session",
  ]) {
    const icon = canvas.getByRole("img", { name: label, exact: true }).first();
    await expect(icon).toBeVisible();
    await expect(icon).toHaveAttribute("title", label);
    await expect(icon).toHaveText("");
    await expect(icon.locator("svg")).toHaveCount(1);
    expect(
      await icon.evaluate((element) =>
        element.nextElementSibling?.classList.contains("flow-name"),
      ),
    ).toBe(true);
  }
  if (info.project.name === "mobile") {
    await chooseLanguage(page, "fr");
    await expect(
      page
        .locator(".canonical-canvas")
        .getByRole("img", { name: "Terminer la session", exact: true })
        .first(),
    ).toHaveAttribute("title", "Terminer la session");
  }
  await page.screenshot({
    path: info.outputPath("polished-workspace.png"),
    fullPage: true,
  });
});

test("canvas view modes follow selection and preserve manual framing through edits", async ({
  page,
}, info) => {
  await page.goto("/studio");
  await connect(page);
  await create(page, `Canvas view state ${info.project.name}`);
  const canvas = page.getByRole("region", {
    name: "Experience canvas",
    exact: true,
  });
  const fit = canvas.getByRole("button", { name: "Fit view", exact: true });
  const routes = canvas.getByRole("button", {
    name: "Focus selected routes",
    exact: true,
  });
  const viewport = canvas.locator(".react-flow__viewport");
  await expect(fit).toHaveAttribute("aria-pressed", "true");
  await expect(routes).toHaveAttribute("aria-pressed", "false");
  await expect
    .poll(() =>
      canvas.locator(".react-flow").evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        const nodes = [...element.querySelectorAll(".react-flow__node")];
        return (
          nodes.length > 1 &&
          nodes.every((node) => {
            const box = node.getBoundingClientRect();
            return (
              box.width > 0 &&
              box.left >= bounds.left - 1 &&
              box.top >= bounds.top - 1 &&
              box.right <= bounds.right + 1 &&
              box.bottom <= bounds.bottom + 1
            );
          })
        );
      }),
    )
    .toBe(true);
  const initial = await viewport.getAttribute("style");
  await canvas
    .locator('.react-flow__node[data-id="lookup"] .flow-name')
    .click();
  await expect(viewport).toHaveAttribute("style", initial!);
  await routes.click();
  await expect(routes).toHaveAttribute("aria-pressed", "true");
  const focused = await viewport.getAttribute("style");
  await canvas
    .locator('.react-flow__node[data-id="identifier"] .flow-name')
    .click();
  await expect.poll(() => viewport.getAttribute("style")).not.toBe(focused);
  await canvas.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect(routes).toHaveAttribute("aria-pressed", "false");
  await expect(fit).toHaveAttribute("aria-pressed", "false");
  const manual = await viewport.getAttribute("style");
  await canvas
    .locator('.react-flow__node[data-id="identifier"]')
    .getByRole("button", { name: "Edit step", exact: true })
    .click();
  const editor = page.getByRole("dialog", { name: "Edit step", exact: true });
  await editor
    .getByRole("textbox", { name: "Step message", exact: true })
    .fill("Updated input prompt.");
  await editor.getByRole("button", { name: "Apply step", exact: true }).click();
  await expect(viewport).toHaveAttribute("style", manual!);
  await expect(routes).toHaveAttribute("aria-pressed", "false");
  await fit.click();
  await expect(fit).toHaveAttribute("aria-pressed", "true");
});

test("customer subscription starter opens its own draft and simulates one editable offer list", async ({
  page,
}, info) => {
  const french = info.project.name === "mobile";
  const l = (en: string, fr: string) => (french ? fr : en);
  await page.goto("/studio");
  await connect(page);
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/studio\/apps\/[^/]+\/drafts$/.test(new URL(response.url()).pathname),
  );
  await create(page, `Customer subscriptions ${info.project.name}`, {
    label: l("Offers and subscriptions (EN)", "Offres et souscriptions (FR)"),
  });
  const response = await saved;
  expect(response.status()).toBe(201);
  const draft = (await response.json()) as StudioDraft;
  expect(JSON.parse(draft.definition).id).toBe(
    `starter-subscriptions-${french ? "fr" : "en"}`,
  );
  await expect(
    page.locator('.react-flow__node[data-id="offers"]'),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: /^(Environment|Environnement)$/ }),
  ).toHaveValue("sandbox");
  await page.getByRole("button", { name: "Simulator", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "Simulator", exact: true });
  const screen = preview.getByRole("region", {
    name: "Simulated USSD response",
    exact: true,
  });
  await preview
    .getByRole("button", { name: "Start preview", exact: true })
    .click();
  await expect(screen).toContainText(
    l("Choose your currency", "Choisissez votre devise"),
  );
  for (const [choice, message] of [
    ["2", l("Welcome.", "Bienvenue.")],
    ["1", l("Job alerts", "Alertes emploi")],
    ["2", l("Choose a billing period", "Choisissez une période")],
    ["4", l("Choose your payment method", "Choisissez votre mode de paiement")],
    ["1", l("Confirm activation?", "Confirmer l'activation ?")],
    [
      "1",
      l(
        "No activation or payment has been made.",
        "Aucune activation ni aucun paiement n'a été effectué.",
      ),
    ],
  ]) {
    await preview.getByLabel("Simulation input", { exact: true }).fill(choice!);
    await preview
      .getByRole("button", { name: "Continue simulation", exact: true })
      .click();
    await expect(screen).toContainText(message!);
  }
  await expect(
    preview.getByRole("button", { name: "Continue simulation", exact: true }),
  ).toBeDisabled();
});

test("Menu Studio opens explicit real API testing without dispatching a provider request", async ({
  page,
}, info) => {
  await page.goto("/studio");
  await connect(page);
  await create(page, `Real API testing ${info.project.name}`);
  const dispatches: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      /\/sandbox-(?:test|workflows)(?:\/|$)/.test(request.url())
    )
      dispatches.push(request.url());
  });
  await page
    .getByRole("button", { name: "Real API testing", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Real API testing",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Close", exact: true }),
  ).toBeFocused();
  await expect(
    dialog.getByText(/Each real action requires your confirmation/),
  ).toBeVisible();
  await expect(
    dialog.getByRole("heading", {
      name: "Sandbox API integrations",
      exact: true,
    }),
  ).toBeVisible();
  expect(dispatches).toEqual([]);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();
});

const DESKTOP_CANVAS_CONTROLS = 18;
test("canvas-first editing opens settings on demand, edits steps, supports history and persists the resulting flow", async ({
  page,
}, info) => {
  const name = `Canvas designer ${info.project.name}`;
  await page.goto("/studio");
  await connect(page);
  await create(page, name);
  const count = await page.locator(".react-flow__node").count();
  const canvas = page.getByRole("region", {
    name: "Experience canvas",
    exact: true,
  });
  const entry = (await canvas
    .locator(".react-flow__node")
    .filter({
      has: page.getByText("Entry step", { exact: true }),
    })
    .getAttribute("data-id"))!;
  await expect(
    page.getByRole("region", { name: "Menu inspector", exact: true }),
  ).toHaveCount(0);
  expect(
    (await page.locator(".graph-panel").boundingBox())!.height,
  ).toBeGreaterThanOrEqual(480);
  await expect(
    canvas.getByRole("button", { name: "Fit view", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(
    await canvas
      .locator(".flow-title")
      .first()
      .evaluate((element) => getComputedStyle(element).fontSize),
  ).toBe("15px");
  // Approved canvas: selection actions float above the selected step on
  // desktop; phones keep them under More canvas tools.
  const selectionBar = canvas.getByRole("toolbar", {
    name: "Selected step actions",
    exact: true,
  });
  const editControl = canvas.getByRole("button", {
    name: "Edit selected step",
    exact: true,
  });
  if (info.project.name === "desktop") {
    await expect(selectionBar).toBeVisible();
    await expect(selectionBar.getByRole("button")).toHaveCount(3);
  } else {
    await expect(selectionBar).toHaveCount(0);
    await expect(editControl).toBeHidden();
  }
  await expect(page.locator(".canvas-status-pill")).toHaveText(
    /^\d+ steps · (no issues|\d+ issues)$/,
  );
  const topControls = await page
    .locator(".canvas-command-bar button")
    .evaluateAll((buttons) =>
      buttons.flatMap((button) => {
        const box = button.getBoundingClientRect();
        return box.width && box.height
          ? [
              {
                y: box.y + box.height / 2,
                width: box.width,
                height: box.height,
                text: button.textContent?.trim(),
                name: button.getAttribute("aria-label"),
                add: button.classList.contains("canvas-add-step"),
              },
            ]
          : [];
      }),
    );
  // History · Tools · Find · Layout · Routes · View · Panels · Add step.
  expect(topControls).toHaveLength(
    info.project.name === "desktop" ? DESKTOP_CANVAS_CONTROLS : 7,
  );
  expect(
    Math.max(...topControls.map((button) => button.y)) -
      Math.min(...topControls.map((button) => button.y)),
  ).toBeLessThanOrEqual(1);
  const size = info.project.name === "desktop" ? 36 : 44;
  expect(
    topControls.every((button) =>
      button.add && info.project.name === "desktop"
        ? button.text === "Add step" && button.height === size
        : button.width === size &&
          button.height === size &&
          !button.text &&
          button.name,
    ),
  ).toBe(true);
  expect(topControls.at(-1)?.add).toBe(true);
  expect((await page.locator(".graph-header").boundingBox())!.height).toBe(0);
  await canvas.getByRole("button", { name: "Add step", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Add step", exact: true })
    .getByRole("button", { name: "Menu", exact: true })
    .click();
  const editor = page.getByRole("dialog", { name: "Edit step", exact: true });
  await editor.getByLabel("Step name", { exact: true }).fill("Canvas start");
  await editor
    .getByLabel("Step message", { exact: true })
    .fill("Created directly on the canvas.");
  await editor.getByLabel("Choice label", { exact: true }).fill("Begin");
  await editor.getByLabel("Next step", { exact: true }).selectOption(entry);
  await editor
    .getByRole("button", { name: "Set as entry step", exact: true })
    .click();
  await expect(editor).toHaveCount(0);
  await expect(page.locator(".react-flow__node")).toHaveCount(count + 1);
  const start = page.locator('.react-flow__node[data-id="menu_1"]');
  await expect(start).toContainText("Canvas start");
  await expect(start).toContainText("Created directly on the canvas.");
  await expect(start).toContainText("Entry step");
  await page
    .getByRole("button", { name: "Undo canvas change", exact: true })
    .click();
  await expect(start).not.toContainText("Canvas start");
  await page
    .getByRole("button", { name: "Redo canvas change", exact: true })
    .click();
  await expect(start).toContainText("Canvas start");
  await canvas.focus();
  await canvas.press("Control+d");
  await expect(page.locator(".react-flow__node")).toHaveCount(count + 2);
  await showCanvasTools(page);
  await canvas
    .getByRole("button", { name: "Delete selection", exact: true })
    .click();
  const deletion = page.getByRole("dialog", {
    name: "Delete selected steps",
    exact: true,
  });
  await deletion
    .getByRole("button", { name: "Delete steps", exact: true })
    .click();
  await expect(deletion).toHaveCount(0);
  await expect(page.locator(".react-flow__node")).toHaveCount(count + 1);
  await page
    .getByRole("button", { name: "Undo canvas change", exact: true })
    .click();
  await expect(page.locator(".react-flow__node")).toHaveCount(count + 2);
  await page
    .getByRole("button", { name: "Undo canvas change", exact: true })
    .click();
  await expect(page.locator(".react-flow__node")).toHaveCount(count + 1);
  await canvas.focus();
  await canvas.press("Control+c");
  await canvas.press("Control+v");
  await expect(page.locator(".react-flow__node")).toHaveCount(count + 2);
  await canvas.press("Control+z");
  await expect(page.locator(".react-flow__node")).toHaveCount(count + 1);
  await canvas
    .getByRole("button", { name: "Search steps", exact: true })
    .click();
  const search = canvas.getByRole("search", {
    name: "Search steps",
    exact: true,
  });
  await search.getByRole("textbox").fill("Canvas start");
  await search
    .getByRole("button", { name: "Canvas start", exact: true })
    .click();
  await expect(start).toHaveClass(/selected/);
  await showCanvasTools(page);
  await canvas
    .getByRole("button", { name: "Snap to grid", exact: true })
    .click();
  await expect(
    canvas.getByRole("button", { name: "Snap to grid", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const minimap = canvas.getByRole("button", {
    name: "Show minimap",
    exact: true,
  });
  // The minimap is on by default on desktop (approved canvas), off on phones.
  if (info.project.name === "desktop") {
    await expect(minimap).toHaveAttribute("aria-pressed", "true");
    await expect(canvas.locator(".react-flow__minimap")).toBeVisible();
    await minimap.click();
  }
  await expect(minimap).toHaveAttribute("aria-pressed", "false");
  await minimap.click();
  await expect(minimap).toHaveAttribute("aria-pressed", "true");
  await expect(canvas.locator(".react-flow__minimap")).toBeVisible();
  await minimap.click();
  await expect(minimap).toHaveAttribute("aria-pressed", "false");
  await expect(canvas.locator(".react-flow__minimap")).toHaveCount(0);
  await minimap.click();
  await canvas.getByRole("button", { name: "Hand tool", exact: true }).click();
  await expect(
    canvas.getByRole("button", { name: "Hand tool", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await canvas
    .getByRole("button", { name: "Select tool", exact: true })
    .click();
  await canvas
    .getByRole("button", { name: "Fullscreen canvas", exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => document.fullscreenElement !== null))
    .toBe(true);
  await page
    .getByRole("button", { name: "Flow settings", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Flow settings", exact: true }),
  ).toBeVisible();
  await closeSettings(page);
  await page.getByRole("button", { name: "Simulator", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Simulator", exact: true }),
  ).toBeVisible();
  await page.mouse.click(4, 4);
  await expect(
    page.getByRole("dialog", { name: "Simulator", exact: true }),
  ).toHaveCount(0);
  await showCanvasTools(page);
  await canvas
    .getByRole("button", { name: "Exit fullscreen", exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => document.fullscreenElement === null))
    .toBe(true);
  await canvas.screenshot({
    path: info.outputPath(`canvas-designer-${info.project.name}.png`),
  });
  await save(page);
  await page.goto("/studio");
  await connect(page);
  await page
    .getByRole("button", { name: `Open workspace for ${name}`, exact: true })
    .click();
  await navigate(page, "Menu Studio");
  await expect(page.locator(".react-flow__node")).toHaveCount(count + 1);
  await editStep(page, "menu_1");
  await expect(
    page.getByRole("textbox", { name: "Step message", exact: true }),
  ).toHaveValue("Created directly on the canvas.");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await inspect(page);
  const drawer = page.getByRole("dialog", {
    name: "Flow settings",
    exact: true,
  });
  const bounds = (await drawer.boundingBox())!;
  // Fluent's stable gutter changes the root layout box, not root clientWidth.
  const layoutRight = await page.evaluate(
    () => document.documentElement.getBoundingClientRect().right,
  );
  // The drawer sits flush against the right edge (console layout).
  const drawerInset = 0;
  expect(bounds.x + bounds.width).toBeCloseTo(layoutRight - drawerInset, 0);
  // Model a reserved classic scrollbar even on overlay-scrollbar hosts.
  const reservedGutter = await drawer.evaluate((surface) => {
    const container = document.createElement("div");
    container.style.cssText =
      "position:fixed;inset:0 auto 0 0;width:calc(100% - 15px);transform:translateZ(0);visibility:hidden;pointer-events:none";
    const clone = surface.cloneNode(true) as HTMLElement;
    container.append(clone);
    surface.parentElement!.append(container);
    try {
      return {
        containerRight: container.getBoundingClientRect().right,
        drawerRight: clone.getBoundingClientRect().right,
      };
    } finally {
      container.remove();
    }
  });
  expect(reservedGutter.drawerRight).toBeCloseTo(
    reservedGutter.containerRight - drawerInset,
    0,
  );
  await expect(
    page.getByRole("tab", { name: "Variables", exact: true }),
  ).toBeVisible();
  await expect(
    drawer.getByRole("tab", { name: "Node", exact: true }),
  ).toHaveCount(0);
  await expect(drawer.getByLabel("Selected step", { exact: true })).toHaveCount(
    0,
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await drawer.getByRole("textbox").first().focus();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Flow settings", exact: true }),
  ).toBeFocused();
});

test("canvas keeps the basic flow connected and shared failures use incoming links", async ({
  page,
}, info) => {
  const name = "Readable canvas " + info.project.name + " " + Date.now();
  const headers = { Authorization: `Bearer ${adminToken}` };
  const creation = await page.request.post(`${controlApiRoot}/studio/apps`, {
    headers,
    data: { name, description: "" },
  });
  expect(creation.status()).toBe(201);
  const app = (await creation.json()) as StudioApplication;
  const source = JSON.parse(
    readFileSync("../demos/rent-service.studio.json", "utf8"),
  ) as ExperienceDocument;
  const document = {
    ...source,
    canvas: {
      ...source.canvas,
      names: {
        ...source.canvas.names,
        load_leases: "Load API",
        lease_menu: "Rental options",
        unavailable: "Unavailable",
      },
    },
  };
  const definition = JSON.parse(document.definition) as ExperienceDefinition;
  const failureCount = Object.values(definition.nodes).filter(
    (node) => node.type === "action",
  ).length;
  const sharedFailureCount = Object.values(definition.nodes).filter(
    (node) => node.type === "action" && node.failure === "unavailable",
  ).length;
  const draft = await page.request.post(
    `${controlApiRoot}/studio/apps/${app.id}/drafts`,
    {
      headers,
      data: { ...document, title: "Readable rental menu", base_version: 0 },
    },
  );
  expect(draft.status()).toBe(201);
  await page.goto("/studio");
  await connect(page);
  await page
    .getByRole("button", { name: `Open workspace for ${name}`, exact: true })
    .click();
  await navigate(page, "Menu Studio");
  const canvas = page.getByRole("region", {
    name: "Experience canvas",
    exact: true,
  });
  await expect(
    canvas.locator(".react-flow__node:not(.react-flow__node-apiConnector)"),
  ).toHaveCount(Object.keys(definition.nodes).length);
  await expect(canvas.locator(".shared-api-connector")).toHaveCount(1);
  await expect(canvas.locator(".shared-api-call")).toHaveCount(12);
  const forwardEdges = canvas.locator(".canonical-forward-edge");
  const forwardIds = await forwardEdges.evaluateAll((items) =>
    items.map((item) => item.getAttribute("data-id")).sort(),
  );
  expect(forwardIds.length).toBeGreaterThan(2);
  expect(forwardIds).toContain("home:choice:1:load_leases");
  expect(forwardIds).not.toContain("load_leases:success:leases");
  const apiIds = Object.entries(definition.nodes)
    .filter(([, node]) => node.type === "action")
    .map(([id]) => id);
  const basicIds = forwardIds.filter(
    (id) =>
      id &&
      !id.startsWith("$api-route:") &&
      !apiIds.some((api) => id.startsWith(`${api}:`) || id.endsWith(`:${api}`)),
  );
  const assertBasicFlow = async () => {
    const visible = await forwardEdges.evaluateAll((items) =>
      items.map((item) => item.getAttribute("data-id")),
    );
    for (const id of basicIds) expect(visible).toContain(id);
  };
  await expect(canvas.locator(".canonical-failure-edge")).toHaveCount(0);
  await canvas
    .getByRole("button", { name: "Search steps", exact: true })
    .click();
  const search = canvas.getByRole("search", {
    name: "Search steps",
    exact: true,
  });
  await search
    .getByRole("textbox", { name: "Search steps", exact: true })
    .fill("Rental options");
  await search
    .getByRole("button", { name: "Rental options", exact: true })
    .click();
  const rentalNode = canvas.locator('.react-flow__node[data-id="lease_menu"]');
  const rentalActions = rentalNode.locator(".canvas-node-actions");
  const expand = rentalActions.getByRole("button", {
    name: /^Show \d+ more choices for Rental options$/,
  });
  await expect(expand.locator("svg")).toHaveCount(1);
  await expect(expand.locator(".action-button-label")).toHaveCount(0);
  const rentalEditBox = (await rentalActions
    .getByRole("button", { name: "Edit step", exact: true })
    .boundingBox())!;
  const expandBox = (await expand.boundingBox())!;
  expect(Math.abs(rentalEditBox.y - expandBox.y)).toBeLessThan(2);
  expect(expandBox.x).toBeGreaterThan(rentalEditBox.x);
  await expand.press("Enter");
  const collapse = rentalActions.getByRole("button", {
    name: "Show fewer choices for Rental options",
    exact: true,
  });
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  await expect(rentalNode.getByRole("listitem")).toHaveCount(
    definition.nodes.lease_menu.type === "menu"
      ? definition.nodes.lease_menu.choices.length
      : 0,
  );
  await collapse.press("Enter");
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  await expect(rentalNode.getByRole("listitem")).toHaveCount(3);
  await canvas
    .getByRole("button", { name: "Search steps", exact: true })
    .click();
  await search
    .getByRole("textbox", { name: "Search steps", exact: true })
    .fill("Load API");
  await search.getByRole("button", { name: "Load API", exact: true }).click();
  await assertBasicFlow();
  await expect(
    canvas.locator('.react-flow__edge[data-id="load_leases:success:leases"]'),
  ).toHaveCount(1);
  const actions = canvas
    .locator('.react-flow__node[data-id="load_leases"]')
    .locator(".canvas-node-actions");
  const failureButton = actions.getByRole("button", {
    name: "On failure: Unavailable",
    exact: true,
  });
  await expect(failureButton.locator("svg")).toHaveCount(1);
  await expect(failureButton.locator(".action-button-label")).toHaveCount(0);
  const editBox = (await actions
    .getByRole("button", { name: "Edit step", exact: true })
    .boundingBox())!;
  const failureBox = (await failureButton.boundingBox())!;
  expect(Math.abs(editBox.y - failureBox.y)).toBeLessThan(2);
  expect(failureBox.x).toBeGreaterThan(editBox.x);
  await failureButton.click();
  await assertBasicFlow();
  await expect(canvas.locator(".canonical-inspected-edge")).toHaveAttribute(
    "data-id",
    "load_leases:failure:unavailable",
  );
  await expect
    .poll(() =>
      canvas
        .locator(".canonical-inspected-edge .react-flow__edge-path")
        .evaluate((path) => {
          const viewport = path.closest(".react-flow")!.getBoundingClientRect();
          const bounds = path.getBoundingClientRect();
          return (
            bounds.left >= viewport.left - 2 &&
            bounds.right <= viewport.right + 2 &&
            bounds.top >= viewport.top - 2 &&
            bounds.bottom <= viewport.bottom + 2
          );
        }),
    )
    .toBe(true);
  const incoming = canvas.getByRole("region", {
    name: "Incoming steps",
    exact: true,
  });
  await expect(incoming.getByRole("listitem")).toHaveCount(
    sharedFailureCount + 1,
  );
  await expect(
    incoming.locator(".canvas-incoming-route.is-failure"),
  ).toHaveCount(sharedFailureCount);
  await expect(incoming.locator(".canvas-incoming-count")).toHaveText(
    String(sharedFailureCount + 1),
  );
  const incomingLayout = await incoming.evaluate((panel) => {
    const list = panel.querySelector(".canvas-incoming-list")!;
    const row = panel.querySelector(".canvas-incoming-link")!;
    const bounds = panel.getBoundingClientRect();
    return {
      width: bounds.width,
      height: bounds.height,
      rowHeight: row.getBoundingClientRect().height,
      scrolls: list.scrollHeight > list.clientHeight,
      overflows: list.scrollWidth > list.clientWidth,
    };
  });
  expect(incomingLayout.width).toBeLessThanOrEqual(288);
  expect(incomingLayout.height).toBeLessThanOrEqual(320);
  expect(incomingLayout.rowHeight).toBeGreaterThanOrEqual(44);
  expect(incomingLayout.rowHeight).toBeLessThanOrEqual(44);
  expect(incomingLayout.scrolls).toBe(true);
  expect(incomingLayout.overflows).toBe(false);
  await expect(
    incoming.getByRole("button", {
      name: "From Load API: Failure",
      exact: true,
    }),
  ).toBeVisible();
  await incoming
    .getByRole("button", { name: "Close incoming steps", exact: true })
    .press("Enter");
  await expect(canvas).toBeFocused();
  await canvas
    .locator('.react-flow__node[data-id="unavailable"] .flow-meta')
    .click();
  await expect(canvas.locator(".canonical-api-handoff-edge")).not.toHaveCount(
    0,
  );
  await expect(canvas.locator(".canonical-failure-edge")).toHaveCount(0);
  await expect(incoming).toBeVisible();
  await incoming
    .getByRole("button", { name: "From Load API: Failure", exact: true })
    .press("Enter");
  await expect(
    canvas.locator('.react-flow__node[data-id="load_leases"]'),
  ).toBeFocused();
  await assertBasicFlow();
  await expect(canvas.locator(".canonical-inspected-edge")).toHaveAttribute(
    "data-id",
    "load_leases:failure:unavailable",
  );
  await expect(
    canvas.locator('.react-flow__node[data-id="load_leases"]'),
  ).toHaveClass(/selected/);
  await showCanvasTools(page);
  const selectedMode = canvas.getByRole("button", {
    name: "API links: Selected",
    exact: true,
  });
  await selectedMode.click();
  await expect(canvas.locator(".canonical-inspected-edge")).toHaveAttribute(
    "data-id",
    "load_leases:failure:unavailable",
  );
  const all = canvas.getByRole("button", {
    name: "Include failure routes",
    exact: true,
  });
  await all.click();
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(selectedMode).toHaveAttribute("aria-pressed", "true");
  await canvas
    .getByRole("button", { name: "API links: All", exact: true })
    .click();
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(canvas.locator(".canonical-failure-edge")).toHaveCount(
    failureCount,
  );
  const allForwardIds = await forwardEdges.evaluateAll((items) =>
    items.map((item) => item.getAttribute("data-id")).sort(),
  );
  expect(allForwardIds.length).toBeGreaterThan(forwardIds.length);
  for (const id of forwardIds.filter((id) => !id?.startsWith("$api-route:")))
    expect(allForwardIds).toContain(id);
  await expect(canvas.locator(".canonical-api-handoff-edge")).toHaveCount(0);
  await all.click();
  await expect(
    canvas.getByRole("button", { name: "API links: All", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await selectedMode.click();
  await assertBasicFlow();
  await expect(canvas.locator(".canonical-failure-edge")).toHaveCount(0);
  if (info.project.name === "mobile") {
    await chooseLanguage(page, "fr");
    const frenchCanvas = page.getByRole("region", {
      name: "Canevas de l’expérience",
      exact: true,
    });
    await expect(
      frenchCanvas.getByRole("button", {
        name: "Inclure les chemins d’échec",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      frenchCanvas.getByRole("button", {
        name: "Liens API : sélectionnés",
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      frenchCanvas
        .locator('.react-flow__node[data-id="load_leases"]')
        .getByRole("button", {
          name: "En cas d’échec : Unavailable",
          exact: true,
        }),
    ).toBeVisible();
  }
});

test("outgoing steps card navigates real routes without changing the menu", async ({
  page,
}, info) => {
  const name = "Outgoing canvas " + info.project.name + " " + Date.now();
  const headers = { Authorization: `Bearer ${adminToken}` };
  const creation = await page.request.post(`${controlApiRoot}/studio/apps`, {
    headers,
    data: { name, description: "" },
  });
  expect(creation.status()).toBe(201);
  const app = (await creation.json()) as StudioApplication;
  const source = JSON.parse(
    readFileSync("../demos/rent-service.studio.json", "utf8"),
  ) as ExperienceDocument;
  const draft = await page.request.post(
    `${controlApiRoot}/studio/apps/${app.id}/drafts`,
    {
      headers,
      data: {
        ...source,
        canvas: {
          ...source.canvas,
          names: {
            ...source.canvas.names,
            load_leases: "Load API",
            lease_menu: "Rental options",
            activation_gate: "Activation gate",
            goodbye: "Goodbye",
          },
        },
        title: "Outgoing rental menu",
        base_version: 0,
      },
    },
  );
  expect(draft.status()).toBe(201);
  await page.goto("/studio");
  await connect(page);
  await page
    .getByRole("button", { name: `Open workspace for ${name}`, exact: true })
    .click();
  await navigate(page, "Menu Studio");
  const canvas = page.getByRole("region", {
    name: "Experience canvas",
    exact: true,
  });
  const outgoing = canvas.getByRole("region", {
    name: "Outgoing steps",
    exact: true,
  });
  const incoming = canvas.getByRole("region", {
    name: "Incoming steps",
    exact: true,
  });
  const outgoingButton = canvas.getByRole("button", {
    name: "Outgoing steps",
    exact: true,
    includeHidden: true,
  });
  const incomingButton = canvas.getByRole("button", {
    name: "Incoming steps",
    exact: true,
    includeHidden: true,
  });
  const select = async (label: string) => {
    await canvas
      .getByRole("button", { name: "Search steps", exact: true })
      .click();
    await expect(incomingButton).toHaveAttribute("aria-pressed", "false");
    await expect(outgoingButton).toHaveAttribute("aria-pressed", "false");
    const search = canvas.getByRole("search", {
      name: "Search steps",
      exact: true,
    });
    await search.getByRole("textbox").fill(label);
    await search.getByRole("button", { name: label, exact: true }).click();
    await showCanvasTools(page);
  };
  await select("Load API");
  await incomingButton.click();
  const moreTools = canvas.getByRole("button", {
    name: "More canvas tools",
    exact: true,
  });
  if (await moreTools.isVisible()) await moreTools.click();
  await canvas
    .locator('.react-flow__node[data-id="load_leases"] .flow-name')
    .click();
  await showCanvasTools(page);
  const incomingArrow = canvas.locator(
    '.react-flow__edge[data-id="home:choice:1:load_leases"]',
  );
  const outgoingArrow = canvas.locator(
    '.react-flow__edge[data-id="load_leases:success:leases"]',
  );
  await expect(incomingArrow).toHaveClass(/canonical-incoming-highlight/);
  await expect(outgoingArrow).toHaveClass(/canonical-outgoing-highlight/);
  await expect(incomingArrow.locator(".react-flow__edge-path")).toHaveCSS(
    "stroke-width",
    "3.5px",
  );
  await expect(outgoingArrow.locator(".react-flow__edge-path")).toHaveCSS(
    "stroke-width",
    "3.5px",
  );
  await expect(
    canvas.locator(
      '.react-flow__edge[data-id="enter_code:next:code_navigation"]',
    ),
  ).not.toHaveClass(/canonical-connected-edge/);
  await outgoingButton.click();
  await expect(outgoingButton).toHaveAttribute("aria-expanded", "true");
  await expect(incomingButton).toHaveAttribute("aria-expanded", "true");
  await expect(outgoingButton).toHaveAttribute("aria-pressed", "true");
  await expect(incomingButton).toHaveAttribute("aria-pressed", "true");
  await expect(outgoingButton).toHaveCSS(
    "background-color",
    "rgb(236, 232, 249)",
  );
  await expect(incomingButton).toHaveCSS(
    "background-color",
    "rgb(236, 232, 249)",
  );
  await expect(incoming).toBeVisible();
  await expect(outgoing.locator("header p")).toHaveText("Load API");
  await expect(outgoing.getByRole("listitem")).toHaveCount(2);
  await expect(outgoing.locator(".canvas-outgoing-count")).toHaveText("2");
  await expect(
    outgoing.getByRole("button", { name: "To Leases: Success", exact: true }),
  ).toBeVisible();
  await expect(
    outgoing.getByRole("button", {
      name: "To Unavailable: Failure",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    outgoing.locator(".canvas-outgoing-route.is-failure"),
  ).toHaveText("Failure");
  const layout = await outgoing.evaluate((panel) => {
    const list = panel.querySelector("ul")!;
    return {
      width: panel.getBoundingClientRect().width,
      height: panel.getBoundingClientRect().height,
      rowHeight: panel.querySelector("li button")!.getBoundingClientRect()
        .height,
      overflows: list.scrollWidth > list.clientWidth,
    };
  });
  expect(layout.width).toBeLessThanOrEqual(288);
  expect(layout.height).toBeLessThanOrEqual(320);
  expect(layout.rowHeight).toBe(44);
  expect(layout.overflows).toBe(false);
  await outgoing
    .getByRole("button", { name: "To Unavailable: Failure", exact: true })
    .press("Enter");
  await expect(
    canvas.locator('.react-flow__node[data-id="unavailable"]'),
  ).toBeFocused();
  await expect(canvas.locator(".canonical-inspected-edge")).toHaveAttribute(
    "data-id",
    "load_leases:failure:unavailable",
  );
  await expect(outgoing.locator("header p")).toHaveText("Unavailable");
  await expect(incoming.locator("header p")).toHaveText("Unavailable");
  const assertCardsDoNotOverlap = async () => {
    const first = (await incoming.boundingBox())!;
    const second = (await outgoing.boundingBox())!;
    const bounds = (await canvas.locator(".react-flow").boundingBox())!;
    const toolbar = (await canvas.locator(".canvas-view-tools").boundingBox())!;
    expect(first.y + first.height).toBeLessThanOrEqual(second.y - 7);
    expect(second.y + second.height).toBeLessThanOrEqual(toolbar.y);
    expect(second.y + second.height).toBeLessThanOrEqual(
      bounds.y + bounds.height,
    );
    expect(first.x).toBeGreaterThanOrEqual(bounds.x);
    expect(second.x + second.width).toBeLessThanOrEqual(
      bounds.x + bounds.width,
    );
  };
  await assertCardsDoNotOverlap();
  const minimap = canvas.getByRole("button", {
    name: "Show minimap",
    exact: true,
  });
  // On by default on desktop (approved canvas); phones turn it on here.
  if ((await minimap.getAttribute("aria-pressed")) !== "true")
    await minimap.click();
  await assertCardsDoNotOverlap();
  const minimapBox = (await canvas
    .locator(".react-flow__minimap")
    .boundingBox())!;
  const outgoingBox = (await outgoing.boundingBox())!;
  expect(outgoingBox.y + outgoingBox.height).toBeLessThanOrEqual(minimapBox.y);
  const originalViewport = page.viewportSize()!;
  const assertUsableRouteLists = async () => {
    const minimapPanel = canvas.locator(".react-flow__minimap");
    const map = (await minimapPanel.count())
      ? await minimapPanel.boundingBox()
      : null;
    const toolbar = (await canvas.locator(".canvas-view-tools").boundingBox())!;
    for (const card of [incoming, outgoing]) {
      if ((await card.count()) === 0) continue;
      const list = card.getByRole("list");
      await expect
        .poll(() => list.evaluate((element) => element.clientHeight))
        .toBeGreaterThanOrEqual(52);
      const lastRoute = list.getByRole("button").last();
      await lastRoute.scrollIntoViewIfNeeded();
      const listBox = (await list.boundingBox())!;
      const row = (await lastRoute.boundingBox())!;
      const box = (await card.boundingBox())!;
      expect(row.y).toBeGreaterThanOrEqual(listBox.y - 1);
      expect(row.y + row.height).toBeLessThanOrEqual(
        listBox.y + listBox.height + 1,
      );
      expect(box.y + box.height).toBeLessThanOrEqual(toolbar.y);
      if (map) expect(box.x).toBeGreaterThanOrEqual(map.x + map.width);
    }
  };
  for (const viewport of [
    { width: 844, height: 390 },
    { width: 390, height: 600 },
  ]) {
    await page.setViewportSize(viewport);
    await showCanvasTools(page);
    await canvas
      .getByRole("button", { name: "Fullscreen canvas", exact: true })
      .click();
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement !== null))
      .toBe(true);
    await assertUsableRouteLists();
    await assertCardsDoNotOverlap();
    await showCanvasTools(page);
    await incomingButton.click();
    await assertUsableRouteLists();
    await incomingButton.click();
    await outgoingButton.click();
    await assertUsableRouteLists();
    await outgoingButton.click();
    await assertUsableRouteLists();
    await minimap.click();
    await assertUsableRouteLists();
    await assertCardsDoNotOverlap();
    await minimap.click();
    await canvas
      .getByRole("button", { name: "Exit fullscreen", exact: true })
      .click();
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement === null))
      .toBe(true);
  }
  await page.setViewportSize(originalViewport);
  await showCanvasTools(page);
  await minimap.click();
  await outgoing
    .getByRole("button", { name: "Close outgoing steps", exact: true })
    .press("Enter");
  await expect(canvas).toBeFocused();
  await expect(outgoingButton).toHaveAttribute("aria-expanded", "false");
  await expect(outgoingButton).toHaveAttribute("aria-pressed", "false");
  await expect(outgoingButton).not.toHaveCSS(
    "background-color",
    "rgb(236, 232, 249)",
  );
  await expect(incoming).toBeVisible();
  await expect(incomingButton).toHaveAttribute("aria-expanded", "true");
  await expect(incomingButton).toHaveAttribute("aria-pressed", "true");
  await outgoingButton.click();
  await expect(outgoing).toBeVisible();
  await incomingButton.click();
  await expect(outgoing).toBeVisible();
  await expect(incoming).toHaveCount(0);
  await expect(incomingButton).toHaveAttribute("aria-expanded", "false");
  await expect(incomingButton).toHaveAttribute("aria-pressed", "false");
  await expect(outgoingButton).toHaveAttribute("aria-pressed", "true");
  await incomingButton.click();
  await expect(incoming).toBeVisible();
  await expect(incomingButton).toHaveAttribute("aria-expanded", "true");
  await outgoingButton.click();
  await expect(outgoing).toHaveCount(0);
  await expect(incomingButton).toHaveAttribute("aria-expanded", "true");
  await outgoingButton.click();
  await expect(outgoing).toBeVisible();
  await outgoingButton.click();
  await expect(outgoing).toHaveCount(0);
  await expect(incoming).toBeVisible();
  await expect(outgoingButton).toHaveAttribute("aria-expanded", "false");

  await select("Rental options");
  await outgoingButton.click();
  await expect(outgoing.getByRole("listitem")).toHaveCount(7);
  await outgoing
    .getByRole("button", { name: "To Goodbye: Exit", exact: true })
    .press("Enter");
  await expect(
    canvas.locator('.react-flow__node[data-id="goodbye"]'),
  ).toBeFocused();
  await expect(outgoing).toHaveCount(0);
  await expect(outgoingButton).toBeDisabled();
  await expect(outgoingButton).toHaveAttribute("aria-expanded", "false");
  await expect(outgoingButton).toHaveAttribute("aria-pressed", "false");
  await expect(incomingButton).toBeEnabled();

  await select("Activation gate");
  await expect(outgoing).toBeVisible();
  await expect(outgoing.getByRole("listitem")).toHaveCount(3);
  await expect(
    outgoing.getByRole("button", {
      name: "To Unavailable: Otherwise",
      exact: true,
    }),
  ).toBeVisible();
  if (info.project.name === "mobile") {
    await select("Load API");
    await chooseLanguage(page, "fr");
    const frenchOutgoing = page.getByRole("region", {
      name: "Étapes sortantes",
      exact: true,
    });
    await expect(
      frenchOutgoing.getByRole("button", {
        name: "Vers Unavailable : Échec",
        exact: true,
      }),
    ).toBeVisible();
    await frenchOutgoing
      .getByRole("button", {
        name: "Fermer les étapes sortantes",
        exact: true,
      })
      .press("Enter");
    await expect(
      page.getByRole("region", {
        name: "Canevas de l’expérience",
        exact: true,
      }),
    ).toBeFocused();
  }
});

test("shared API connector preserves caller mappings, routes and saved layout", async ({
  page,
}, info) => {
  const headers = { Authorization: `Bearer ${adminToken}` };
  const name = `Shared rental API ${info.project.name} ${Date.now()}`;
  const creation = await page.request.post(`${controlApiRoot}/studio/apps`, {
    headers,
    data: { name, description: "" },
  });
  expect(creation.status()).toBe(201);
  const app = (await creation.json()) as StudioApplication;
  const source = JSON.parse(
    readFileSync("../demos/rent-service.studio.json", "utf8"),
  ) as ExperienceDocument;
  const definition = JSON.parse(source.definition) as ExperienceDefinition;
  if (definition.nodes.home.type !== "menu") throw new Error("Menu required");
  definition.nodes.home.choices[1].label = "R".repeat(120);
  source.definition = JSON.stringify(definition);
  const draft = await page.request.post(
    `${controlApiRoot}/studio/apps/${app.id}/drafts`,
    {
      headers,
      data: { ...source, title: "Shared rental API", base_version: 0 },
    },
  );
  expect(draft.status()).toBe(201);
  const open = async () => {
    await page.goto("/studio");
    await connect(page);
    await page
      .getByRole("button", { name: `Open workspace for ${name}`, exact: true })
      .click();
    await navigate(page, "Menu Studio");
  };
  await open();
  const canvas = page.getByRole("region", {
    name: "Experience canvas",
    exact: true,
  });
  const connector = canvas.locator(".react-flow__node-apiConnector");
  await expect(connector).toHaveCount(1);
  await expect(connector).toContainText("8 actions · 12 calls");
  await expect(canvas.locator(".shared-api-call")).toHaveCount(12);
  const geometryIsMeasured = () =>
    canvas.evaluate((element) => {
      const frame = element
        .querySelector(".shared-api-connector")!
        .getBoundingClientRect();
      const header = element
        .querySelector(".shared-api-connector header")!
        .getBoundingClientRect();
      const zoom = new DOMMatrix(
        getComputedStyle(element.querySelector(".react-flow__viewport")!)
          .transform,
      ).a;
      const rows = [...element.querySelectorAll(".shared-api-call")]
        .map((row) => ({
          bounds: row.getBoundingClientRect(),
          actions: row
            .querySelector(".canvas-node-actions")!
            .getBoundingClientRect(),
        }))
        .sort((a, b) => a.bounds.top - b.bounds.top);
      return (
        rows[0].bounds.top >= header.bottom &&
        rows.at(-1)!.bounds.bottom <= frame.bottom &&
        rows.every(
          (row, index) =>
            row.actions.bottom <= row.bounds.bottom + 0.5 &&
            (!index ||
              Math.abs(
                row.bounds.top - rows[index - 1].bounds.bottom - 8 * zoom,
              ) < 0.5),
        )
      );
    });
  await expect.poll(geometryIsMeasured).toBe(true);
  const enlargedText = await page.addStyleTag({
    content:
      ".shared-api-call .flow-name, .shared-api-connector header strong { font-size: 30px !important; } .shared-api-call .flow-title { font-size: 24px !important; }",
  });
  await expect.poll(geometryIsMeasured).toBe(true);
  await enlargedText.evaluate((style) => style.parentNode?.removeChild(style));
  await expect.poll(geometryIsMeasured).toBe(true);
  const connectorPosition = () =>
    connector.evaluate((node) => (node as HTMLElement).style.transform);
  let originalPosition = await connectorPosition();
  const forwardIds = await canvas
    .locator(".canonical-forward-edge")
    .evaluateAll((edges) =>
      edges.map((edge) => edge.getAttribute("data-id")).sort(),
    );
  const callIds = Object.entries(definition.nodes)
    .filter(([, node]) => node.type === "action")
    .map(([id]) => id);
  const connectorWireIds = () =>
    canvas
      .locator(".react-flow__edge")
      .evaluateAll(
        (edges, calls) =>
          edges
            .map((edge) => edge.getAttribute("data-id")!)
            .filter(
              (id) =>
                !id.startsWith("$api-route:") &&
                calls.some(
                  (call) =>
                    id.startsWith(`${call}:`) || id.endsWith(`:${call}`),
                ),
            ),
        callIds,
      );
  const basicIds = forwardIds.filter(
    (id) =>
      id &&
      !id.startsWith("$api-route:") &&
      !callIds.some(
        (call) => id.startsWith(`${call}:`) || id.endsWith(`:${call}`),
      ),
  );
  expect(
    await canvas.locator(".canonical-forward-edge").evaluateAll(
      (edges, calls) =>
        edges.filter((edge) => {
          const id = edge.getAttribute("data-id")!;
          return (
            !id.startsWith("$api-route:") &&
            calls.some(
              (call) => id.startsWith(`${call}:`) || id.endsWith(`:${call}`),
            )
          );
        }).length,
      callIds,
    ),
  ).toBeLessThanOrEqual(2);
  await expect(
    canvas.getByRole("button", { name: /Inspect API call:/ }).first(),
  ).toBeAttached();
  expect(
    await canvas
      .locator(".canvas-api-handoff-label")
      .first()
      .evaluate((button) =>
        button.getAttribute("aria-label")!.includes(button.textContent!.trim()),
      ),
  ).toBe(true);
  expect(
    await canvas
      .locator(".canvas-api-handoff-label")
      .first()
      .evaluate((button) => button.scrollWidth <= button.clientWidth + 1),
  ).toBe(true);
  // The rental menu opens readable at 100%; frame all of it to reach the wire.
  await canvas.getByRole("button", { name: "Fit view", exact: true }).click();
  const selectedWire = canvas.locator(
    '.react-flow__edge[data-id="home:choice:1:load_leases"]',
  );
  const wirePoint = await selectedWire
    .locator(".react-flow__edge-path")
    .evaluate((path) => {
      const shape = path as SVGPathElement;
      const point = shape.getPointAtLength(shape.getTotalLength() / 2);
      return new DOMPoint(point.x, point.y)
        .matrixTransform(shape.getScreenCTM()!)
        .toJSON();
    });
  await page.mouse.click(wirePoint.x, wirePoint.y);
  await expect(selectedWire).toHaveClass(/selected/);
  await expect(selectedWire.locator(".react-flow__edgeupdater")).toHaveCount(2);
  await canvas.locator('.react-flow__node[data-id="home"] .flow-meta').click();
  await showCanvasTools(page);
  const linkModes = canvas
    .getByRole("toolbar", { name: "Canvas editing tools", exact: true })
    .getByRole("group", { name: "API links", exact: true });
  const selectedLinks = linkModes.getByRole("button", {
    name: "API links: Selected",
    exact: true,
  });
  const allLinks = linkModes.getByRole("button", {
    name: "API links: All",
    exact: true,
  });
  const hiddenLinks = linkModes.getByRole("button", {
    name: "API links: Hidden",
    exact: true,
  });
  const assertMode = async (button: typeof selectedLinks) => {
    await expect(linkModes.getByRole("button", { pressed: true })).toHaveCount(
      1,
    );
    await expect(button).toHaveAttribute("aria-pressed", "true");
  };
  await expect(selectedLinks).toBeVisible();
  await assertMode(selectedLinks);
  await allLinks.click();
  await assertMode(allLinks);
  await expect(canvas.locator(".canonical-api-handoff-edge")).toHaveCount(0);
  await expect(canvas.locator(".canonical-failure-edge")).toHaveCount(0);
  const allLinksCount = await canvas.locator(".canonical-forward-edge").count();
  await selectedLinks.click();
  await assertMode(selectedLinks);
  await expect
    .poll(() => canvas.locator(".canonical-forward-edge").count())
    .toBeLessThan(allLinksCount);
  const failureRoutes = canvas.getByRole("button", {
    name: "Include failure routes",
    exact: true,
  });
  await failureRoutes.click();
  await assertMode(selectedLinks);
  await selectedLinks.click();
  await expect(failureRoutes).toHaveAttribute("aria-pressed", "true");
  await hiddenLinks.click();
  await assertMode(hiddenLinks);
  await expect(failureRoutes).toHaveAttribute("aria-pressed", "true");
  await expect(canvas.locator(".canonical-failure-edge")).toHaveCount(0);
  await expect(canvas.locator(".canvas-api-handoff-label")).toHaveCount(0);
  await expect.poll(connectorWireIds).toEqual([]);
  await allLinks.click();
  await assertMode(allLinks);
  await expect(failureRoutes).toHaveAttribute("aria-pressed", "true");
  await expect(canvas.locator(".canonical-failure-edge")).toHaveCount(
    callIds.length,
  );
  await failureRoutes.click();
  await assertMode(allLinks);
  await expect(canvas.locator(".canonical-failure-edge")).toHaveCount(0);
  await hiddenLinks.click();
  await assertMode(hiddenLinks);
  await canvas
    .locator(".react-flow__pane")
    .click({ position: { x: 12, y: 12 } });
  await expect(canvas.locator(".canonical-connected-edge")).toHaveCount(0);
  expect(
    await canvas.locator(".canonical-forward-edge").evaluateAll(
      (edges, calls) =>
        edges.filter((edge) => {
          const id = edge.getAttribute("data-id")!;
          return (
            !id.startsWith("$api-route:") &&
            calls.some(
              (call) => id.startsWith(`${call}:`) || id.endsWith(`:${call}`),
            )
          );
        }).length,
      callIds,
    ),
  ).toBe(0);
  await expect(canvas.locator(".canvas-api-handoff-label")).toHaveCount(0);
  await showCanvasTools(page);
  await selectedLinks.click();
  await assertMode(selectedLinks);
  await expect(
    canvas.getByRole("button", { name: "Focus selected routes", exact: true }),
  ).toBeDisabled();
  await expect(
    canvas.getByRole("button", { name: "Incoming steps", exact: true }),
  ).toBeDisabled();
  await expect(
    canvas.getByRole("button", { name: "Incoming steps", exact: true }),
  ).toHaveAttribute("aria-expanded", "false");
  await expect(
    canvas.getByRole("button", { name: "Incoming steps", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  await expect(
    canvas.getByRole("button", { name: "Outgoing steps", exact: true }),
  ).toBeDisabled();
  await expect(
    canvas.getByRole("button", { name: "Outgoing steps", exact: true }),
  ).toHaveAttribute("aria-expanded", "false");
  await expect(
    canvas.getByRole("button", { name: "Outgoing steps", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  await expect(canvas.locator(".canvas-api-handoff-label")).toHaveCount(0);
  await expect.poll(connectorWireIds).toEqual([]);
  const deselectedIds = await canvas
    .locator(".canonical-forward-edge")
    .evaluateAll((edges) => edges.map((edge) => edge.getAttribute("data-id")));
  for (const id of basicIds) expect(deselectedIds).toContain(id);
  await canvas.getByRole("button", { name: "Fit view", exact: true }).click();
  const menuHeader = canvas.locator(
    '.react-flow__node[data-id="home"] .flow-meta',
  );
  const menuBox = (await menuHeader.boundingBox())!;
  await page.mouse.move(
    menuBox.x + menuBox.width / 2,
    menuBox.y + menuBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    menuBox.x + menuBox.width / 2 + 24,
    menuBox.y + menuBox.height / 2 + 16,
    { steps: 8 },
  );
  await page.mouse.up();
  await save(page);
  const afterMenuMove = await page.request.get(
    `${controlApiRoot}/studio/apps/${app.id}/drafts`,
    { headers },
  );
  expect(afterMenuMove.ok()).toBe(true);
  const movedDraft = ((await afterMenuMove.json()) as { items: StudioDraft[] })
    .items[0]!;
  for (const id of callIds)
    expect(movedDraft.canvas.positions[id]).toEqual(
      source.canvas.positions[id],
    );
  await open();
  await expect.poll(geometryIsMeasured).toBe(true);
  originalPosition = await connectorPosition();
  const editCall = async (id: string) => {
    await canvas
      .getByRole("button", { name: "Search steps", exact: true })
      .click();
    const search = canvas.getByRole("search", {
      name: "Search steps",
      exact: true,
    });
    await search.getByRole("textbox").fill(source.canvas.names[id]);
    await search
      .getByRole("button", { name: source.canvas.names[id], exact: true })
      .click();
    await canvas
      .locator(`.react-flow__node[data-id="${id}"]`)
      .getByRole("button", { name: "Edit step", exact: true })
      .click();
  };
  await editCall("load_leases");
  const editor = page.getByRole("dialog", { name: "Edit step", exact: true });
  await expect(
    editor.getByRole("combobox", { name: "API capability", exact: true }),
  ).toHaveValue("rent.tenant.leases");
  await expect(
    editor.getByRole("combobox", { name: "Success", exact: true }),
  ).toHaveValue("leases");
  await expect(
    editor.getByRole("combobox", { name: "Failure", exact: true }),
  ).toHaveValue("unavailable");
  await editor.getByRole("tab", { name: "Behaviour", exact: true }).click();
  await editor.getByText("Input mappings", { exact: true }).click();
  await expect(
    editor.getByRole("combobox", { name: "API input cursor", exact: true }),
  ).toHaveValue("empty_cursor");
  await editor
    .getByRole("combobox", { name: "API input cursor", exact: true })
    .selectOption("next_lease_cursor");
  await editor.getByRole("button", { name: "Apply step", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page
    .getByRole("button", { name: "Undo canvas change", exact: true })
    .click();
  await editCall("next_leases");
  await editor.getByRole("tab", { name: "Behaviour", exact: true }).click();
  await editor.getByText("Input mappings", { exact: true }).click();
  await expect(
    editor.getByRole("combobox", { name: "API input cursor", exact: true }),
  ).toHaveValue("next_lease_cursor");
  // Escape from the canvas itself still asks before discarding edits.
  await editor
    .getByRole("combobox", { name: "API input cursor", exact: true })
    .selectOption("empty_cursor");
  await canvas.focus();
  await page.keyboard.press("Escape");
  const discard = page.getByRole("dialog", {
    name: "Discard unapplied changes?",
    exact: true,
  });
  await discard
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await expect(editor).toBeVisible();
  await editor
    .getByRole("button", { name: "Close step editor", exact: true })
    .click();
  await discard
    .getByRole("button", { name: "Discard changes", exact: true })
    .click();
  await expect(editor).toHaveCount(0);
  await showCanvasTools(page);
  const grouped = canvas.getByRole("button", {
    name: "Group API calls",
    exact: true,
  });
  await grouped.click();
  await expect(connector).toHaveCount(0);
  await grouped.click();
  await expect(connector).toHaveCount(1);
  const arrange = canvas.getByRole("button", {
    name: "Auto-arrange",
    exact: true,
  });
  await arrange.click();
  await expect(arrange).toBeEnabled({ timeout: 30000 });
  await expect.poll(connectorPosition).not.toBe(originalPosition);
  const arranged = await connectorPosition();
  await page
    .getByRole("button", { name: "Undo canvas change", exact: true })
    .click();
  await expect.poll(connectorPosition).toBe(originalPosition);
  await page
    .getByRole("button", { name: "Redo canvas change", exact: true })
    .click();
  await expect.poll(connectorPosition).toBe(arranged);
  const arrangedIds = await canvas
    .locator(".canonical-forward-edge")
    .evaluateAll((edges) => edges.map((edge) => edge.getAttribute("data-id")));
  for (const id of basicIds) expect(arrangedIds).toContain(id);
  const moreTools = page.getByRole("button", {
    name: "More canvas tools",
    exact: true,
  });
  if (
    (await moreTools.isVisible()) &&
    (await moreTools.getAttribute("aria-expanded")) === "true"
  )
    await moreTools.click();
  // Clear the selection: its floating actions sit above the selected step
  // and can cover the connector header.
  await canvas.locator(".react-flow__pane").click({ position: { x: 6, y: 6 } });
  await expect(
    canvas.getByRole("toolbar", { name: "Selected step actions" }),
  ).toBeHidden();
  const header = connector.locator("header > div");
  await header.scrollIntoViewIfNeeded();
  await header.hover();
  const box = (await header.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 48,
    box.y + box.height / 2 + 32,
    { steps: 8 },
  );
  await page.mouse.up();
  await expect.poll(connectorPosition).not.toBe(arranged);
  const dragged = await connectorPosition();
  await save(page);
  const response = await page.request.get(
    `${controlApiRoot}/studio/apps/${app.id}/drafts`,
    { headers },
  );
  expect(response.ok()).toBe(true);
  const saved = ((await response.json()) as { items: StudioDraft[] }).items[0]!;
  const { parseExperienceDraft } = await import("@servinexa/contracts");
  expect(parseExperienceDraft(JSON.parse(saved.definition))).toEqual(
    parseExperienceDraft(definition),
  );
  expect(JSON.parse(saved.capabilities)).toEqual(
    JSON.parse(source.capabilities),
  );
  expect(saved.canvas.names).toEqual(source.canvas.names);
  expect(Object.keys(saved.canvas.positions).sort()).toEqual(
    Object.keys(definition.nodes).sort(),
  );
  await open();
  await expect(connector).toHaveCount(1);
  await expect.poll(connectorPosition).toBe(dragged);
});

test("auto-arrange is explicit, undoable and preserves the rental menu when saved", async ({
  page,
}, info) => {
  const name = `Auto-arranged rentals ${info.project.name} ${Date.now()}`;
  const headers = { Authorization: `Bearer ${adminToken}` };
  const creation = await page.request.post(`${controlApiRoot}/studio/apps`, {
    headers,
    data: { name, description: "" },
  });
  expect(creation.status()).toBe(201);
  const app = (await creation.json()) as StudioApplication;
  const source = JSON.parse(
    readFileSync("../demos/rent-service.studio.json", "utf8"),
  ) as ExperienceDocument;
  const ids = Object.keys(
    (JSON.parse(source.definition) as ExperienceDefinition).nodes,
  );
  const original = {
    ...source,
    canvas: {
      ...source.canvas,
      positions: Object.fromEntries(
        ids.map((id, index) => [
          id,
          { x: (index % 6) * 500, y: Math.floor(index / 6) * 500 },
        ]),
      ),
    },
  };
  const draft = await page.request.post(
    `${controlApiRoot}/studio/apps/${app.id}/drafts`,
    {
      headers,
      data: {
        ...original,
        title: "Auto-arranged rental menu",
        base_version: 0,
      },
    },
  );
  expect(draft.status()).toBe(201);
  await page.goto("/studio");
  await connect(page);
  await page
    .getByRole("button", { name: `Open workspace for ${name}`, exact: true })
    .click();
  await navigate(page, "Menu Studio");
  const canvas = page.getByRole("region", {
    name: "Experience canvas",
    exact: true,
  });
  const nodes = canvas.locator(".react-flow__node");
  const positions = () =>
    nodes.evaluateAll((items) =>
      Object.fromEntries(
        items.map((item) => {
          const position = new DOMMatrixReadOnly(
            (item as HTMLElement).style.transform,
          );
          return [
            item.getAttribute("data-id"),
            { x: position.m41, y: position.m42 },
          ];
        }),
      ),
    );
  await canvas
    .getByRole("button", { name: "Show individual API steps", exact: true })
    .click();
  await expect(nodes).toHaveCount(ids.length);
  const arrange = canvas.getByRole("button", {
    name: "Auto-arrange",
    exact: true,
  });
  await expect(arrange).toBeEnabled();
  await expect.poll(positions).toEqual(original.canvas.positions);
  const forwardIds = await canvas
    .locator(".canonical-forward-edge")
    .evaluateAll((items) =>
      items.map((item) => item.getAttribute("data-id")).sort(),
    );
  const undo = page.getByRole("button", {
    name: "Undo canvas change",
    exact: true,
  });
  await expect(undo).toBeDisabled();
  await arrange.click();
  await expect(arrange).toBeEnabled({ timeout: 30000 });
  await expect.poll(positions).not.toEqual(original.canvas.positions);
  const arranged = await positions();
  await expect
    .poll(() =>
      nodes.evaluateAll((items) => {
        const boxes = items.map((item) => item.getBoundingClientRect());
        return boxes.some((a, index) =>
          boxes
            .slice(index + 1)
            .some(
              (b) =>
                a.left < b.right &&
                a.right > b.left &&
                a.top < b.bottom &&
                a.bottom > b.top,
            ),
        );
      }),
    )
    .toBe(false);
  expect(
    await canvas
      .locator(".canonical-forward-edge")
      .evaluateAll((items) =>
        items.map((item) => item.getAttribute("data-id")).sort(),
      ),
  ).toEqual(forwardIds);
  await expect(canvas.locator(".canonical-return-edge")).not.toHaveCount(0);
  await undo.click();
  await expect.poll(positions).toEqual(original.canvas.positions);
  await expect(undo).toBeDisabled();
  await page
    .getByRole("button", { name: "Redo canvas change", exact: true })
    .click();
  await expect.poll(positions).toEqual(arranged);
  await save(page);
  const response = await page.request.get(
    `${controlApiRoot}/studio/apps/${app.id}/drafts`,
    { headers },
  );
  expect(response.ok()).toBe(true);
  const saved = ((await response.json()) as { items: StudioDraft[] }).items[0]!;
  const { parseExperienceDraft } = await import("@servinexa/contracts");
  expect(parseExperienceDraft(JSON.parse(saved.definition))).toEqual(
    parseExperienceDraft(JSON.parse(original.definition)),
  );
  expect(JSON.parse(saved.capabilities)).toEqual(
    JSON.parse(original.capabilities),
  );
  expect(saved.canvas.names).toEqual(original.canvas.names);
  expect(saved.canvas.positions).toEqual(arranged);
  await page.goto("/studio");
  await connect(page);
  await page
    .getByRole("button", { name: `Open workspace for ${name}`, exact: true })
    .click();
  await navigate(page, "Menu Studio");
  // The rental menu opens readable at 100%, so this connector can sit
  // outside the visible frame.
  await canvas
    .getByRole("button", { name: "Show individual API steps", exact: true })
    .dispatchEvent("click");
  await expect(nodes).toHaveCount(ids.length);
  await expect.poll(positions).toEqual(arranged);
  await page.goto("/studio");
  await page
    .getByLabel("Customer-service bearer token", { exact: true })
    .fill("fixture-studio-viewer-" + "v".repeat(40));
  await page
    .getByRole("button", { name: "Connect workspace", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Open workspace for ${name}`, exact: true })
    .click();
  await navigate(page, "Menu Studio");
  await canvas
    .getByRole("button", { name: "Show individual API steps", exact: true })
    .dispatchEvent("click");
  await expect(arrange).toBeDisabled();
  await expect.poll(positions).toEqual(arranged);
});

test("drawing and removing canvas connections validates incomplete work before save", async ({
  page,
}, info) => {
  const headers = { Authorization: `Bearer ${adminToken}` };
  const name = `Canvas connections ${info.project.name}`;
  const creation = await page.request.post(
    "/servinexa-api/control/api/studio/apps",
    {
      headers,
      data: { name, description: "" },
    },
  );
  expect(creation.status()).toBe(201);
  const app = (await creation.json()) as StudioApplication;
  const draft = await page.request.post(
    `/servinexa-api/control/api/studio/apps/${app.id}/drafts`,
    {
      headers,
      data: {
        definition: JSON.stringify({
          schema_version: "1.2",
          id: "canvas.connections",
          name,
          entry: "start",
          default_locale: "en",
          messages: { start: "Start", done: "Done" },
          variables: {},
          capability_refs: {},
          navigation: { history_return: false, main_menu_return: false },
          nodes: {
            start: {
              type: "menu",
              message: "start",
              choices: [{ id: "1", label: "Continue", target: "done" }],
            },
            done: { type: "end", message: "done" },
          },
        }),
        capabilities: "[]",
        canvas: {
          names: {},
          positions: { start: { x: 0, y: 40 }, done: { x: 700, y: 40 } },
        },
        title: "Initial connected flow",
        base_version: 0,
      },
    },
  );
  expect(draft.status()).toBe(201);
  await page.goto("/studio");
  await connect(page);
  await page
    .getByRole("button", { name: `Open workspace for ${name}`, exact: true })
    .click();
  await navigate(page, "Menu Studio");
  const canvas = page.getByRole("region", {
    name: "Experience canvas",
    exact: true,
  });
  await canvas.getByRole("button", { name: "Add step", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Add step", exact: true })
    .getByRole("button", { name: "Menu", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Edit step", exact: true })
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Save draft", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Simulator", exact: true }),
  ).toBeDisabled();
  await canvas.getByRole("button", { name: "Fit view", exact: true }).click();
  await showCanvasTools(page);
  await canvas
    .getByRole("button", { name: "Include failure routes", exact: true })
    .click();
  // On phones the More canvas tools popover covers the cards; close it.
  await hideCanvasTools(page);
  async function connectHandles(source: string, target: string) {
    const from = canvas.locator(
      `.react-flow__node[data-id="${source}"] .react-flow__handle[data-handleid="choice:0"]`,
    );
    const to = canvas.locator(
      `.react-flow__node[data-id="${target}"] .react-flow__handle[data-handleid="in"]`,
    );
    await canvas.scrollIntoViewIfNeeded();
    const a = (await from.boundingBox())!;
    const b = (await to.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 20 });
    await page.mouse.up();
  }
  await connectHandles("menu_1", "done");
  await expect(canvas.locator(".react-flow__edge")).toHaveCount(2);
  await connectHandles("start", "menu_1");
  await expect(
    page.getByRole("button", { name: "Simulator", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Save draft", exact: true }),
  ).toBeEnabled();
  await showCanvasTools(page);
  await canvas
    .getByRole("button", { name: "Include failure routes", exact: true })
    .click();
  await hideCanvasTools(page);
  await canvas
    .locator('.react-flow__node[data-id="menu_1"] .flow-meta')
    .click();
  await canvas
    .getByRole("region", { name: "Incoming steps", exact: true })
    .getByRole("button", { name: /^From / })
    .click();
  const edge = canvas.locator(
    '.react-flow__edge[data-id="start:choice:0:menu_1"]',
  );
  await edge.click();
  await showCanvasTools(page);
  await canvas
    .getByRole("button", { name: "Delete selection", exact: true })
    .click();
  await expect(canvas.locator(".react-flow__edge")).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Save draft", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Undo canvas change", exact: true })
    .click();
  await expect(canvas.locator(".react-flow__edge")).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: "Save draft", exact: true }),
  ).toBeEnabled();
  await save(page);
});

for (const kind of ["legacy", "canonical"] as const) {
  test(`saved ${kind} canvas loads without overlap and keeps dropped node positions`, async ({
    page,
  }, info) => {
    const { importLegacyMenu } = await import("@servinexa/contracts");
    const headers = { Authorization: `Bearer ${adminToken}` };
    const templatesResponse = await page.request.get(
      "/servinexa-api/control/api/studio/templates",
      { headers },
    );
    expect(templatesResponse.ok()).toBe(true);
    const templates = (await templatesResponse.json()) as {
      items: StudioTemplate[];
    };
    const menu = fixtureMenu();
    menu.invalid_choice_text = "";
    const id = "node_usd_welcome_" + "b".repeat(32);
    menu.nodes[id] = {
      ...menu.nodes.entry,
      name: id,
      title: Array(9).fill("A readable USSD menu message.").join("\n"),
    };
    delete menu.nodes.entry;
    menu.start = id;
    const document =
      kind === "legacy"
        ? importLegacyMenu(menu, "browser-" + crypto.randomUUID(), "en")
        : templates.items[0];
    const ids = Object.keys(JSON.parse(document.definition).nodes);
    const name = `Canvas placement ${kind} ${info.project.name}`;
    const creation = await page.request.post(
      "/servinexa-api/control/api/studio/apps",
      { headers, data: { name, description: "" } },
    );
    expect(creation.status()).toBe(201);
    const app = (await creation.json()) as StudioApplication;
    const draft = await page.request.post(
      `/servinexa-api/control/api/studio/apps/${app.id}/drafts`,
      {
        headers,
        data: {
          definition: document.definition,
          capabilities: document.capabilities,
          canvas: {
            ...document.canvas,
            positions: Object.fromEntries(
              ids.map((id) => [id, { x: 0, y: 0 }]),
            ),
          },
          title: "Overlapping imported layout",
          base_version: 0,
        },
      },
    );
    expect(draft.status()).toBe(201);
    await page.goto("/studio");
    await connect(page);
    await page
      .getByRole("button", { name: `Open workspace for ${name}`, exact: true })
      .click();
    await navigate(page, "Menu Studio");
    const canvas = page.getByRole("region", {
      name: "Experience canvas",
      exact: true,
    });
    const nodes = canvas.locator(".react-flow__node");
    await expect(nodes).toHaveCount(ids.length);
    await expect(
      page.getByRole("button", { name: "Design on canvas", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Flow settings", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("dialog", { name: "Edit step", exact: true }),
    ).toHaveCount(0);
    await expect
      .poll(() =>
        nodes.evaluateAll((items) => {
          const rectangles = items.map((item) => item.getBoundingClientRect());
          if (rectangles.some((item) => !item.width || !item.height))
            return true;
          return rectangles.some((a, index) =>
            rectangles
              .slice(index + 1)
              .some(
                (b) =>
                  a.left < b.right &&
                  a.right > b.left &&
                  a.top < b.bottom &&
                  a.bottom > b.top,
              ),
          );
        }),
      )
      .toBe(false);
    if (kind === "legacy")
      await expect(
        canvas.getByText("usd_welcome", { exact: true }),
      ).toBeVisible();
    const node = nodes.first();
    const position = () =>
      node.evaluate((item) => (item as HTMLElement).style.transform);
    const before = await position();
    await node.locator(".flow-meta").scrollIntoViewIfNeeded();
    const header = await node.locator(".flow-meta").boundingBox();
    expect(header).not.toBeNull();
    await page.mouse.move(
      header!.x + header!.width / 2,
      header!.y + header!.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      header!.x + header!.width / 2 + 55,
      header!.y + header!.height / 2 + 30,
      { steps: 12 },
    );
    await page.mouse.up();
    await expect.poll(position).not.toBe(before);
    const dropped = await position();
    await nodes.last().click();
    await expect.poll(position).toBe(dropped);
    await save(page);
    await page.goto("/studio");
    await connect(page);
    await page
      .getByRole("button", { name: `Open workspace for ${name}`, exact: true })
      .click();
    await navigate(page, "Menu Studio");
    await expect(
      canvas.locator(".react-flow__edge-path").first(),
    ).toHaveAttribute("d", /[LH]/);
    await expect.poll(position).toBe(dropped);
    await canvas.screenshot({
      path: info.outputPath(`canvas-${kind}-${info.project.name}.png`),
    });
  });
}

test("automatic localhost sign-in keeps portal identities separate and respects sign-out and manual mode", async ({
  page,
}) => {
  await page.goto("/studio");
  await expect(page.getByRole("heading", { name: /^My apps/ })).toBeVisible();
  await expect(
    page.getByLabel("Customer-service bearer token", { exact: true }),
  ).not.toBeVisible();
  expect(
    await page.evaluate(() =>
      JSON.stringify([
        Object.entries(localStorage),
        Object.entries(sessionStorage),
      ]),
    ),
  ).not.toContain("fixture-studio-");
  await page.reload();
  await expect(page.getByRole("heading", { name: /^My apps/ })).toBeVisible();
  await signOut(page);
  await expect(
    page.getByLabel("Customer-service bearer token", { exact: true }),
  ).toHaveValue("");
  await page.goto("/admin");
  await expect(
    page.getByRole("button", { name: /^Review / }).first(),
  ).toBeVisible();
  await expect(
    page.getByLabel("Development operator token", { exact: true }),
  ).not.toBeVisible();
  expect(
    await page.evaluate(() =>
      JSON.stringify([
        Object.entries(localStorage),
        Object.entries(sessionStorage),
      ]),
    ),
  ).not.toContain("fixture-studio-");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByLabel("Development operator token", { exact: true }),
  ).toHaveValue("");
  await page.goto("/studio?local_auth=manual");
  await expect(
    page.getByLabel("Customer-service bearer token", { exact: true }),
  ).toHaveValue("");
  await page.goto("/admin?local_auth=manual");
  await expect(
    page.getByLabel("Development operator token", { exact: true }),
  ).toHaveValue("");
});

test("Servinexa branding preserves legacy French preferences across portal paths", async ({
  page,
}) => {
  await page.context().addCookies([
    {
      name: "signal-studio-language",
      value: "fr",
      url: process.env.SERVINEXA_STUDIO_URL!,
    },
  ]);
  await page.goto("/studio");
  await expect(page).toHaveTitle("Servinexa");
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("servinexa-language")))
    .toBe("fr");
  await expect(page.locator("body")).not.toContainText(/signal[ -]?studio/i);
  await chooseLanguage(page, "en");
  await page.goto("/admin");
  await expect(page).toHaveTitle("Servinexa · Administration");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("operator production controls record attested scope and suspend without changing sandbox/provider state", async ({
  page,
}) => {
  test.setTimeout(30000);
  const operatorToken = process.env.SERVINEXA_STUDIO_OPERATOR_TOKEN!;
  const grant = {
    binding_id: "1".repeat(32),
    version_id: "2".repeat(32),
    fingerprint: "a".repeat(64),
  };
  let state = {
    configured: true,
    production_allowed: false,
    state: "inactive",
    revision: 0,
    expires_at: null as number | null,
    blockers: [] as string[],
    grants: [] as (typeof grant)[],
    candidates: [{ ...grant, name: "Synthetic production publication" }],
  };
  const changes: Record<string, unknown>[] = [];
  // Transport-only production UI fixture; the real owned backend remains a sandbox.
  await page.route(
    controlApiRoute("platform/tenants/*/production"),
    async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        expect(body.revision).toBe(state.revision);
        changes.push(body);
        state = {
          ...state,
          revision: state.revision + 1,
          state: String(body.state),
          production_allowed: body.state === "active",
          expires_at:
            typeof body.expires_at === "number"
              ? body.expires_at
              : state.expires_at,
          grants: body.state === "active" ? [grant] : state.grants,
        };
      }
      await route.fulfill({ json: state });
    },
  );
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto("/admin");
  await page
    .getByLabel("Development operator token", { exact: true })
    .fill(operatorToken);
  await page
    .getByRole("button", { name: "Connect operator portal", exact: true })
    .click();
  await page
    .getByRole("button", { name: /^Review / })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "Production activation", exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Release review reference", { exact: true })
    .fill("synthetic-browser-review");
  await page
    .getByLabel("Activation expiry", { exact: true })
    .fill(new Date(Date.now() + 86400000).toISOString().slice(0, 16));
  await page
    .getByRole("textbox", { name: "Reason", exact: true })
    .fill("Synthetic original evidence and content reviewed");
  await page
    .getByRole("button", { name: "Activate selected publication", exact: true })
    .click();
  await expect(
    page.getByText("Production status: Production active", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Production allowed", { exact: true }),
  ).toBeVisible();
  expect(changes[0]).toMatchObject({
    revision: 0,
    state: "active",
    evidence_ref: "synthetic-browser-review",
    grants: [{ binding_id: grant.binding_id, version_id: grant.version_id }],
  });
  await page
    .getByRole("textbox", { name: "Reason", exact: true })
    .fill("Synthetic browser suspension");
  await page
    .getByRole("button", { name: "Suspend production", exact: true })
    .click();
  await expect(
    page.getByText("Production status: Production suspended", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Production blocked", { exact: true }),
  ).toBeVisible();
  expect(changes[1]).toEqual({
    revision: 1,
    state: "suspended",
    reason: "Synthetic browser suspension",
  });
  await chooseLanguage(page, "fr");
  await expect(
    page.getByRole("heading", {
      name: "Activation en production",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Statut de production: Production suspendue", {
      exact: true,
    }),
  ).toBeVisible();
});

test("imported 4308 opens on the modern canvas and keeps server-mediated phone behavior", async ({
  page,
}, testInfo) => {
  await page.goto("/studio");
  await connect(page);
  await createLocalProductionFixture(
    page,
    "JobAlert browser " + testInfo.project.name,
    {
      label: "JobAlert (4308)",
    },
  );
  await expect(
    page.getByRole("heading", { name: "Menu inspector", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Experience canvas", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Flow settings", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".app-shell .sidebar .brand")).toBeAttached();
  await save(page);
  await page.getByRole("button", { name: "Simulator", exact: true }).click();
  await page
    .getByRole("button", { name: "Start preview", exact: true })
    .click();
  const preview = page.getByRole("region", {
    name: "Simulated USSD response",
    exact: true,
  });
  await expect(preview).toContainText("Choisir la devise de paiement");
  expect(
    await preview.evaluate(
      (element) => element.scrollHeight <= element.clientHeight,
    ),
  ).toBe(true);
  const dialPad = page.getByRole("group", {
    name: "Phone dial pad",
    exact: true,
  });
  await expect(page.getByLabel("Computer local time")).toHaveText(
    await page.evaluate(() =>
      new Intl.DateTimeFormat(undefined, {
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date()),
    ),
  );
  const abcKey = dialPad.getByRole("button", { name: "2 ABC", exact: true });
  await expect(abcKey.getByText("ABC", { exact: true })).toBeVisible();
  await expect(
    dialPad
      .getByRole("button", { name: "7 PQRS", exact: true })
      .getByText("PQRS", { exact: true }),
  ).toBeVisible();
  const keyBounds = await abcKey.boundingBox();
  expect(keyBounds?.width).toBeGreaterThanOrEqual(44);
  expect(keyBounds?.height).toBeGreaterThanOrEqual(44);
  await abcKey.click();
  await expect(
    page.getByRole("textbox", { name: "Simulation input", exact: true }),
  ).toHaveValue("2");
  await page
    .getByRole("button", { name: "Delete last input character", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Simulation input", exact: true }),
  ).toHaveValue("");
  await page.locator(".simulator-panel .phone").screenshot({
    path: testInfo.outputPath("phone-keypad-" + testInfo.project.name + ".png"),
  });
  for (const [key, name, expected] of [
    ["1", "1", "Bienvenue sur JobAlert"],
    ["1", "1", "Choisissez votre domaine"],
    ["0", "0 +", "Bienvenue sur JobAlert"],
    ["3", "3 DEF", "Au revoir"],
  ]) {
    await dialPad.getByRole("button", { name, exact: true }).click();
    await expect(
      page.getByRole("textbox", { name: "Simulation input", exact: true }),
    ).toHaveValue(key);
    await page
      .getByRole("button", { name: "Continue simulation", exact: true })
      .click();
    await expect(preview).toContainText(expected);
  }
  await expect(preview).toContainText("Session ended. Reset to start again.");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Start preview", exact: true }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: "Validate experience", exact: true })
    .click();
  await publish(page);
  await navigate(page, "Connections", "Channels");
  await page
    .getByLabel("Local USSD code", { exact: true })
    .fill(testInfo.project.name === "desktop" ? "4308" : "430800");
  await page
    .getByRole("button", { name: "Bind local USSD", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Start USSD session", exact: true })
    .click();
  const interaction = page.getByRole("region", {
    name: "USSD interaction",
    exact: true,
  });
  await expect(interaction).toContainText("Choisir la devise de paiement");
  for (const [input, expected] of [
    ["1", "Bienvenue sur JobAlert"],
    ["1", "Choisissez votre domaine"],
    ["0", "Bienvenue sur JobAlert"],
    ["3", "Au revoir"],
  ]) {
    await page.getByLabel("USSD input", { exact: true }).fill(input);
    await page
      .getByRole("button", { name: "Send USSD input", exact: true })
      .click();
    await expect(interaction).toContainText(expected);
  }
  await expect(page.getByText("Session closed", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Replay last USSD request", exact: true })
    .click();
  await expect(
    page.getByLabel("Local USSD usage", { exact: true }),
  ).toContainText("Local requests: 5.");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("external approval preserves authenticated historical document downloads through the private local adapter", async ({
  page,
}, testInfo) => {
  await page.goto("/studio");
  await connect(page);
  await selectEnvironment(page, "production");
  await page
    .getByRole("button", { name: "Production access", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Production access",
      level: 1,
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByLabel("Document file", { exact: true })).toHaveCount(
    0,
  );
  const endpoint = "/servinexa-api/control/api/platform/onboarding";
  const headers = { Authorization: `Bearer ${adminToken}` };
  const onboarding = await page.request.get(endpoint, { headers });
  expect(onboarding.status()).toBe(200);
  const record = await onboarding.json();
  expect(record.approval_mode).toBe("external");
  expect(record.documents_configured).toBe(true);
  const original = Buffer.from(
    "%PDF-1.7\nSynthetic localhost verification " +
      testInfo.project.name +
      "\n%%EOF",
  );
  const upload = await page.request.post(endpoint + "/documents", {
    headers: { ...headers, "Content-Type": "application/pdf" },
    params: {
      revision: String(record.revision),
      category: "business_registration",
    },
    data: original,
  });
  expect(upload.status(), await upload.text()).toBe(200);
  const updated = await upload.json();
  const document = updated.documents.at(-1);
  expect(document.stored).toBe(true);
  expect(updated.production_allowed).toBe(false);
  const anonymous = await page.request.get(
    endpoint + "/documents/" + document.id,
  );
  expect(anonymous.status()).toBe(401);
  await page
    .getByRole("button", { name: "Refresh approval", exact: true })
    .click();
  await page
    .getByText("Historical verification details", { exact: true })
    .click();
  await expect(
    page.getByText(
      "Historical profiles and documents are retained. They do not constitute external approval and are not Production prerequisites.",
      { exact: true },
    ),
  ).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page
      .getByRole("button", {
        name: "Download verification document",
        exact: true,
      })
      .last()
      .click(),
  ]);
  const stream = await download.createReadStream();
  expect(stream).not.toBeNull();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  expect(Buffer.concat(chunks)).toEqual(original);
  const persisted = await page.request.get(endpoint, { headers });
  expect((await persisted.json()).documents).toEqual(updated.documents);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await testInfo.attach("localhost-private-document-onboarding", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
});

test("action toasts do not resize the canvas and dismiss automatically", async ({
  page,
}, info) => {
  await page.goto("/studio");
  await connect(page);
  await create(page, `Toast example ${info.project.name}`);
  const canvas = page.getByRole("region", {
    name: "Experience canvas",
    exact: true,
  });
  const before = await canvas.boundingBox();
  const validate = page.getByRole("button", {
    name: "Validate experience",
    exact: true,
  });
  await validate.click();
  const toast = page.getByRole("listitem", {
    name: "The flow and its contracts are valid. Simulator mocks and live integrations are checked separately.",
    exact: true,
  });
  await expect(toast).toBeVisible();
  await expect
    .poll(() =>
      toast.locator(".fui-ToastTitle").evaluate((element) => {
        let opacity = 1;
        for (
          let current: Element | null = element;
          current;
          current = current.parentElement
        )
          opacity *= Number(getComputedStyle(current).opacity);
        return opacity;
      }),
    )
    .toBe(1);
  expect(
    await toast.evaluate((element) => element.contains(document.activeElement)),
  ).toBe(false);
  expect(await canvas.boundingBox()).toEqual(before);
  expect(
    await toast
      .locator("..")
      .evaluate((element) => getComputedStyle(element).position),
  ).toBe("fixed");
  const bounds = await toast.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
  const accessibility = await new AxeBuilder({ page })
    .include(".fui-Toaster")
    .exclude("i[data-tabster-dummy]")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
  await expect(toast).toHaveCount(0, { timeout: 10000 });
  await validate.click();
  await expect(toast).toBeVisible();
  await page
    .getByRole("button", { name: "Dismiss notification", exact: true })
    .click();
  await expect(toast).toHaveCount(0);
});

test("Postman request editor creates and persists a public API and downloads unsaved specification edits", async ({
  page,
}, testInfo) => {
  await page.goto("/studio");
  await connect(page);
  await createLocalProductionFixture(
    page,
    "Request editor fixture " + testInfo.project.name,
  );
  await navigate(page, "Connections");
  await expect(
    page.getByText("YOUR CONVERSATION CONTROL CENTER", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText(
      "Configure HTTP application workflows for your XML-RPC USSD orchestration.",
      { exact: true },
    ),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "API integrations", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Connections", exact: true }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("heading", { name: "API Studio", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Add API", exact: true }).click();
  await page
    .getByLabel("API action ID", { exact: true })
    .fill("browser_request");
  await page
    .getByRole("combobox", { name: "Request method", exact: true })
    .selectOption("POST");
  await page
    .getByRole("textbox", { name: "Request endpoint", exact: true })
    .fill("https://provider.test/status");
  await page.getByRole("button", { name: "Add field", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Field name 1", exact: true })
    .fill("reference");
  await page
    .getByRole("checkbox", { name: "Required field 1", exact: true })
    .check();
  await page.getByRole("tab", { name: "Body", exact: true }).click();
  await page.getByRole("radio", { name: "Raw", exact: true }).check();
  await page
    .getByLabel("Raw JSON body", { exact: true })
    .fill('{"customer":"sample","count":1}');
  await page.getByRole("button", { name: "Format JSON", exact: true }).click();
  await expect(page.getByLabel("Raw JSON body", { exact: true })).toHaveValue(
    '{\n  "count": 1,\n  "customer": "sample"\n}',
  );
  await page.getByRole("tab", { name: "Headers", exact: true }).click();
  await page.getByRole("button", { name: "Add header", exact: true }).click();
  await page.getByLabel("Header name 1", { exact: true }).fill("X-Client");
  await page
    .getByLabel("Header value 1", { exact: true })
    .fill("studio-browser");
  await page.getByRole("button", { name: "Save request", exact: true }).click();
  await expect(
    page.getByRole("radio", {
      name: "Select API Browser request · Version 1.0",
      exact: true,
    }),
  ).toBeChecked();
  await navigate(page, "Menu Studio");
  await save(page);
  await navigate(page, "Connections");
  await page.getByRole("tab", { name: "Specification", exact: true }).click();
  const editor = page.getByLabel("OpenAPI specification", { exact: true });
  const spec = JSON.parse(await editor.inputValue());
  spec.info.version = "2.0.0";
  await editor.fill(JSON.stringify(spec, null, 2));
  const downloadEvent = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download specification", exact: true })
    .click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe("browser_request.openapi.json");
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream!) chunks.push(chunk);
  const downloaded = JSON.parse(Buffer.concat(chunks).toString());
  expect(downloaded.info.version).toBe("2.0.0");
  expect(downloaded.paths["/status"].post["x-servinexa-headers"]).toEqual({
    "X-Client": "studio-browser",
  });
  await expect(
    page.getByRole("radio", {
      name: "Select API Browser request · Version 1.0",
      exact: true,
    }),
  ).toBeChecked();
  await page
    .getByRole("button", { name: "Discard request edits", exact: true })
    .click();
  await page.getByRole("tab", { name: "Body", exact: true }).click();
  await expect(
    page.getByRole("radio", { name: "Raw", exact: true }),
  ).toBeChecked();
  await expect(
    page.getByRole("combobox", { name: "Raw body language", exact: true }),
  ).toHaveValue("json");
  for (const mode of await page.locator(".api-body-modes > label").all())
    await expect(mode).toHaveCSS("flex-direction", "row");
  expect(
    JSON.parse(
      await page.getByLabel("Raw JSON body", { exact: true }).inputValue(),
    ),
  ).toEqual({ customer: "sample", count: 1 });
  await expect(
    page.getByRole("button", { name: "Add field", exact: true }),
  ).toHaveCount(0);
  await page
    .locator(".api-workspace")
    .screenshot({ path: testInfo.outputPath("raw-json-body.png") });
  await page.screenshot({
    path: testInfo.outputPath("compact-api-page.png"),
    fullPage: true,
  });
  const bodyA11y = await new AxeBuilder({ page })
    .include(".api-workspace")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(bodyA11y.violations).toEqual([]);
  await page.getByRole("tab", { name: "Params", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "Params", exact: true }),
  ).toHaveCSS("white-space", "nowrap");
  await expect(page.locator(".api-request-required")).toHaveCSS(
    "flex-direction",
    "row",
  );
  const endpointBox = await page
    .getByRole("textbox", { name: "Request endpoint", exact: true })
    .boundingBox();
  const saveBox = await page
    .getByRole("button", { name: "Save request", exact: true })
    .boundingBox();
  if (testInfo.project.name === "desktop")
    expect(Math.abs(endpointBox!.y - saveBox!.y)).toBeLessThan(3);
  else {
    expect(saveBox!.width).toBeGreaterThan(85);
    const sendBox = await page
      .getByRole("button", { name: "Send", exact: true })
      .boundingBox();
    expect(Math.abs(sendBox!.y - saveBox!.y)).toBeLessThan(3);
  }
  if (testInfo.project.name === "desktop")
    expect(
      (await page
        .getByRole("region", { name: "Selected API", exact: true })
        .boundingBox())!.height,
    ).toBeLessThan(760);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.mouse.move(0, 0);
  await page.keyboard.press("Escape");
  await page
    .locator(".api-workspace")
    .screenshot({ path: testInfo.outputPath("request-builder.png") });
  const results = await new AxeBuilder({ page })
    .include(".api-workspace")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(results.violations).toEqual([]);
  await chooseLanguage(page, "fr");
  await expect(
    page.getByRole("tab", { name: "En-têtes", exact: true }),
  ).toBeVisible();
  await chooseLanguage(page, "en");
  await page.reload();
  await connect(page);
  await page
    .getByRole("button", {
      name:
        "Open workspace for Request editor fixture " + testInfo.project.name,
      exact: true,
    })
    .click();
  await navigate(page, "Connections");
  await page
    .getByRole("radio", {
      name: "Select API Browser request · Version 1.0",
      exact: true,
    })
    .check();
  await expect(
    page.getByRole("textbox", { name: "Request endpoint", exact: true }),
  ).toHaveValue("https://provider.test/status");
  await expect(
    page.getByRole("button", { name: "Request", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Connection", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Test API", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("tab", { name: "Body", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Raw body language", exact: true })
    .selectOption("xml");
  const xmlBody = page.getByRole("textbox", {
    name: "Raw XML body",
    exact: true,
  });
  await xmlBody.fill("<order></order>");
  await xmlBody.evaluate((input: HTMLTextAreaElement) =>
    input.setSelectionRange(7, 7),
  );
  await xmlBody.press("Enter");
  await expect(xmlBody).toHaveValue("<order>\n  \n</order>");
  await xmlBody.pressSequentially("<customer>sample</customer>");
  await page.getByRole("button", { name: "Format XML", exact: true }).click();
  await expect(xmlBody).toHaveValue(
    "<order>\n  <customer>sample</customer>\n</order>",
  );
  await page.getByRole("button", { name: "Save request", exact: true }).click();
  await page.getByRole("tab", { name: "Authorization", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Authorization type", exact: true })
    .selectOption("bearer");
  await page
    .getByLabel("Token", { exact: true })
    .fill("synthetic-browser-private-token");
  await page.getByRole("button", { name: "Save request", exact: true }).click();
  await page.getByRole("tab", { name: "Specification", exact: true }).click();
  const xmlSpec = JSON.parse(
    await page
      .getByLabel("OpenAPI specification", { exact: true })
      .inputValue(),
  );
  expect(
    xmlSpec.paths["/status"].post.requestBody.content["application/xml"].schema
      .xml.name,
  ).toBe("order");
  expect(JSON.stringify(xmlSpec)).not.toContain(
    "synthetic-browser-private-token",
  );
  await navigate(page, "Menu Studio");
  await save(page);
  await navigate(page, "Connections");
  await page.getByRole("tab", { name: "Body", exact: true }).click();
  await page.mouse.move(0, 0);
  await page
    .locator(".api-workspace")
    .screenshot({ path: testInfo.outputPath("raw-xml-body.png") });
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "API test", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Close API test", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "API test", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await connect(page);
  await page
    .getByRole("button", {
      name:
        "Open workspace for Request editor fixture " + testInfo.project.name,
      exact: true,
    })
    .click();
  await navigate(page, "Connections");
  await page
    .getByRole("radio", {
      name: "Select API Browser request · Version 1.0",
      exact: true,
    })
    .check();
  await page.getByRole("tab", { name: "Body", exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "Raw body language", exact: true }),
  ).toHaveValue("xml");
  await expect(
    page.getByRole("textbox", { name: "Raw XML body", exact: true }),
  ).toHaveValue("<order>\n  <customer>sample</customer>\n</order>");
});

test("visual experience, validation, draft, mock result, publication and canonical USSD", async ({
  page,
}, testInfo) => {
  await page.goto("/studio");
  await connect(page);
  await createLocalProductionFixture(
    page,
    "Synthetic browser application " + testInfo.project.name,
  );
  await expect(
    page.getByRole("region", { name: "Experience canvas" }),
  ).toBeVisible();
  await editStep(page);
  await page
    .getByRole("textbox", { name: "Step message", exact: true })
    .fill("Enter a browser synthetic identifier.");
  await page.getByLabel("Step name", { exact: true }).fill("Synthetic input");
  await page.getByRole("button", { name: "Apply step", exact: true }).click();
  await page
    .getByRole("button", { name: "Validate experience", exact: true })
    .click();
  await expect(
    page.getByRole("listitem", {
      name: "The flow and its contracts are valid. Simulator mocks and live integrations are checked separately.",
      exact: true,
    }),
  ).toBeVisible();
  await save(page);
  await page.locator(".studio-draft-menu > summary").click();
  await page
    .getByLabel("Select saved draft", { exact: true })
    .selectOption({ label: "Experience draft · base v0" });
  await page.locator(".studio-draft-menu > summary").press("Escape");
  await page
    .getByRole("button", { name: "Validate experience", exact: true })
    .click();
  const validNotice = page.getByRole("listitem", {
    name: "The flow and its contracts are valid. Simulator mocks and live integrations are checked separately.",
    exact: true,
  });
  await expect(validNotice).toHaveCount(1);
  await expect(validNotice).toBeVisible();
  await navigate(page, "Connections");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText("Mock response", { exact: true }).click();
  await saveMockResponse(page);
  await navigate(page, "Menu Studio");
  await page.getByRole("button", { name: "Simulator", exact: true }).click();
  await page
    .getByRole("button", { name: "Start preview", exact: true })
    .click();
  await expect(
    page
      .getByText("Enter a browser synthetic identifier.", { exact: true })
      .last(),
  ).toBeVisible();
  await page.getByLabel("Simulation input", { exact: true }).fill("synthetic");
  await page
    .getByRole("button", { name: "Continue simulation", exact: true })
    .click();
  await expect(
    page.getByLabel("Execution result", { exact: true }),
  ).toContainText("available");
  await page.keyboard.press("Escape");
  await publish(page);
  await navigate(page, "Versions / Audit");
  await expect(
    page.getByRole("button", {
      name: "Restore into draft: version 1",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Experience draft", { exact: true }),
  ).toBeVisible();
  await navigate(page, "Connections", "Channels");
  await page
    .getByLabel("Local USSD code", { exact: true })
    .fill(testInfo.project.name === "desktop" ? "777001" : "777002");
  await page
    .getByRole("button", { name: "Bind local USSD", exact: true })
    .click();
  await expect(
    page.getByText("Local binding ready", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Switch app", exact: true }),
  ).toContainText(testInfo.project.name === "desktop" ? "777001" : "777002");
  await page
    .getByRole("button", { name: "Start USSD session", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "USSD interaction", exact: true }),
  ).toContainText("Enter a browser synthetic identifier.");
  await page.getByLabel("USSD input", { exact: true }).fill("synthetic");
  await page
    .getByRole("button", { name: "Send USSD input", exact: true })
    .click();
  await expect(page.getByText("Session closed", { exact: true })).toBeVisible();
  await page.getByText("USSD execution result", { exact: true }).click();
  await expect(
    page.getByLabel("USSD execution result", { exact: true }),
  ).toContainText('"status":"available"');
  await expect(
    page.getByLabel("Local USSD usage", { exact: true }),
  ).toContainText("Local requests: 2.");
  await page
    .getByRole("button", { name: "Replay last USSD request", exact: true })
    .click();
  await expect(
    page.getByLabel("Local USSD usage", { exact: true }),
  ).toContainText("Local requests: 2.");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  // Tabster's hidden focus-transfer sentinels are not authored controls; keep all application controls in the scan.
  const accessibility = await new AxeBuilder({ page })
    .exclude("i[data-tabster-dummy]")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
});

test("confirmation, French UI and separate operator authorization", async ({
  page,
}) => {
  await page.goto("/studio");
  await connect(page);
  await create(page, "Synthetic write browser " + crypto.randomUUID(), "1");
  const headers = { Authorization: `Bearer ${adminToken}` };
  const api = controlApiRoot;
  const templatesResponse = await page.request.get(`${api}/studio/templates`, {
    headers,
  });
  expect(templatesResponse.ok()).toBe(true);
  const template = (
    (await templatesResponse.json()).items as StudioTemplate[]
  ).find((item) => JSON.parse(item.definition).id === "demo.service-request")!;
  const capability = JSON.parse(template.capabilities)[0];
  const appId = await page
    .getByLabel("Switch app", { exact: true })
    .inputValue();
  const mock = await page.request.post(
    `${api}/connect/apps/${appId}/integrations`,
    {
      headers,
      data: {
        name: "Owned sample fixture",
        mode: "mock",
        capability: JSON.stringify(capability),
        response:
          template.responses[`${capability.id}:${capability.contract_version}`],
        configuration: "{}",
      },
    },
  );
  expect(mock.status(), await mock.text()).toBe(201);
  await navigate(page, "Connections");
  await expect(
    page.getByText("No endpoints yet.", { exact: true }),
  ).toHaveCount(0);
  const library = page.getByRole("radiogroup", {
    name: "API action",
    exact: true,
  });
  await expect(library.getByRole("radio")).toHaveCount(1);
  await expect(
    library.getByRole("radio", {
      name: "Select API Demo submit · Version 1.0",
      exact: true,
    }),
  ).toBeChecked();
  const managed = page.getByRole("region", {
    name: "Managed action details",
    exact: true,
  });
  await expect(managed).toBeVisible();
  await expect(
    managed.getByRole("region", { name: "Inputs", exact: true }),
  ).toContainText("category");
  await expect(
    managed.getByRole("region", { name: "Outputs", exact: true }),
  ).toContainText("reference");
  await navigate(page, "Menu Studio");
  await page.getByRole("button", { name: "Simulator", exact: true }).click();
  await page
    .getByRole("button", { name: "Start preview", exact: true })
    .click();
  const simulation = page.getByRole("region", {
    name: "Simulated USSD response",
    exact: true,
  });

  for (const [prompt, input] of [
    ["Enter a synthetic category.", "synthetic"],
    ["Describe the synthetic request.", "Synthetic browser request"],
  ]) {
    await expect(simulation.getByText(prompt, { exact: true })).toBeVisible();
    await page.getByLabel("Simulation input", { exact: true }).fill(input);
    await page
      .getByRole("button", { name: "Continue simulation", exact: true })
      .click();
  }
  await expect(
    page.getByRole("button", { name: "Execute mock operation", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByLabel("Submission summary", { exact: true }),
  ).toContainText("Synthetic browser request");
  await expect(
    simulation.getByText("Confirm submission", { exact: true }),
  ).toBeVisible();
  await expect(
    simulation.getByText("Cancel submission", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Simulation input", { exact: true }).fill("1");
  await page
    .getByRole("button", { name: "Continue simulation", exact: true })
    .click();
  await expect(
    page.getByLabel("Execution result", { exact: true }),
  ).toContainText("mock-reference-001");
  await page.keyboard.press("Escape");
  await chooseLanguage(page, "fr");
  await page
    .getByRole("button", { name: "Paramètres du parcours", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Paramètres du parcours", exact: true }),
  ).toBeVisible();
  await page.goto(process.env.SERVINEXA_OPERATOR_URL + "/admin");
  await page
    .getByLabel("Jeton opérateur de développement", { exact: true })
    .fill(adminToken);
  await page
    .getByRole("button", {
      name: "Connecter le portail opérateur",
      exact: true,
    })
    .click();
  await expect(
    page.getByText("Une permission opérateur est requise.", { exact: true }),
  ).toBeVisible();
});

test("generic process follows the configured API result rather than a hard-coded next step", async ({
  page,
}) => {
  await page.goto("/studio");
  await connect(page);
  await create(page, "API process " + crypto.randomUUID(), {
    label: "API-directed process (mock)",
  });
  await editStep(page, "decide");
  await page.getByRole("tab", { name: "Behaviour", exact: true }).click();
  await page
    .locator("summary")
    .filter({ hasText: /^API-selected next step$/ })
    .click();
  await expect(page.getByLabel("Routing output", { exact: true })).toHaveValue(
    "next_node",
  );
  await expect(
    page.getByLabel("Next step for review", { exact: true }),
  ).toHaveValue("review");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await navigate(page, "Connections");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText("Mock response", { exact: true }).click();
  await page.getByText("Response example", { exact: true }).click();
  await page.getByLabel("JSON example", { exact: true }).fill(
    JSON.stringify({
      next_node: "review",
      message: "Selected by the configured API result.",
    }),
  );
  await page.getByRole("button", { name: "Use example", exact: true }).click();
  await saveMockResponse(page, {
    next_node: "review",
    message: "Selected by the configured API result.",
  });
  await navigate(page, "Menu Studio");
  await page.getByRole("button", { name: "Simulator", exact: true }).click();
  await page
    .getByRole("button", { name: "Start preview", exact: true })
    .click();
  await page
    .getByLabel("Simulation input", { exact: true })
    .fill("process-example");
  await page
    .getByRole("button", { name: "Continue simulation", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Simulated USSD response", exact: true }),
  ).toContainText(
    "Request requires review. Selected by the configured API result.",
  );
  await page.mouse.click(5, 5);
  await expect(
    page.getByRole("dialog", { name: "Simulator", exact: true }),
  ).toHaveCount(0);
});

test("single-origin portal, Studio and base-path administration survive navigation and refresh", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Build connected customer services — visually.",
  );
  await page.getByRole("link", { name: "Log in", exact: true }).first().click();
  await expect(
    page.getByLabel("Customer-service bearer token", { exact: true }),
  ).toBeVisible();
  await page.goto("/portal");
  await connect(page);
  await selectEnvironment(page, "sandbox");
  await expect(
    page.getByRole("button", {
      name: "Open workspace for JobAlert (4308)",
      exact: true,
    }),
  ).toBeVisible();
  const name = "Portal application " + crypto.randomUUID();
  await create(page, name);
  const appId = await page
    .getByLabel("Switch app", { exact: true })
    .inputValue();
  await page.goto("/studio?application=" + appId);
  await page.reload();
  await page
    .getByLabel("Customer-service bearer token", { exact: true })
    .fill(adminToken);
  await page
    .getByRole("button", { name: "Connect workspace", exact: true })
    .click();
  await expect(page.getByLabel("Switch app", { exact: true })).toHaveValue(
    new URL(page.url()).searchParams.get("application")!,
  );
  await signOut(page);
  await expect(
    page.getByLabel("Customer-service bearer token", { exact: true }),
  ).toHaveValue("");
  const preferences = await page.evaluate(() => ({
    storage: Object.values(localStorage).join(" "),
    cookies: document.cookie,
  }));
  expect(preferences.storage).not.toContain(adminToken);
  expect(preferences.cookies).toContain("servinexa-language=");
  expect(preferences.cookies).not.toContain(adminToken);
  await page.goto("/studio?application=unavailable-in-this-tenant");
  await page
    .getByLabel("Customer-service bearer token", { exact: true })
    .fill(adminToken);
  await page
    .getByRole("button", { name: "Connect workspace", exact: true })
    .click();
  await expect(
    page.getByText("The selected application is unavailable in this tenant.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.goto("/admin");
  await page.reload();
  await expect(
    page.getByRole("heading", {
      name: "Customer administration",
      exact: true,
    }),
  ).toBeVisible();
  const assets = await page
    .locator("script[src]")
    .evaluateAll((scripts) =>
      scripts
        .map((script) => script.getAttribute("src")!)
        .filter((src) => src.includes("/_next/")),
    );
  expect(assets.length).toBeGreaterThan(0);
  expect(assets.every((src) => src.startsWith("/admin/_next/"))).toBe(true);
  const operatorToken = process.env.SERVINEXA_STUDIO_OPERATOR_TOKEN;
  if (!operatorToken?.startsWith("fixture-studio-operator-"))
    throw new Error("Owned operator fixture required");
  await page
    .getByLabel("Development operator token", { exact: true })
    .fill(adminToken);
  await page
    .getByRole("button", { name: "Connect operator portal", exact: true })
    .click();
  await expect(
    page.getByText("Operator permission is required.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Customer onboarding", exact: true }),
  ).not.toBeVisible();
  await page
    .getByLabel("Development operator token", { exact: true })
    .fill(operatorToken);
  await page
    .getByRole("button", { name: "Connect operator portal", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Customer onboarding", exact: true }),
  ).toBeVisible();
  const directory = await page.request.get(
    "/admin/servinexa-api/control/api/platform/tenants?limit=50&offset=0",
    { headers: { Authorization: `Bearer ${operatorToken}` } },
  );
  expect(directory.status()).toBe(200);
  const tenants = (await directory.json()) as {
    items: { id: string; name: string }[];
  };
  expect(tenants.items.length).toBeGreaterThan(0);
  await expect(
    page
      .getByRole("table", { name: "Customer verification queue", exact: true })
      .getByText(tenants.items[0]!.name, { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Onboard new customer", exact: true })
    .click();
  const tenantName = "Operator customer " + crypto.randomUUID();
  await page.getByLabel("Business name", { exact: true }).fill(tenantName);
  await expect(
    page.getByLabel("Representative email", { exact: true }),
  ).not.toBeVisible();
  const creation = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname ===
        "/admin/servinexa-api/control/api/platform/tenants" &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Create tenant", exact: true })
    .click();
  const tenantCreationResponse = await creation;
  expect(tenantCreationResponse.status()).toBe(201);
  expect(tenantCreationResponse.request().postDataJSON()).toEqual({
    name: tenantName,
  });
  expect(await tenantCreationResponse.json()).toMatchObject({
    name: tenantName,
    production_allowed: false,
  });
  await expect(
    page.getByRole("listitem", {
      name: "Tenant created without Developer credentials. Production requires separate operator approval.",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: tenantName, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Production blocked", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Record user invitation", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Grant audited AI credits", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "View user credit ledger", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByLabel("Credits to grant", { exact: true }),
  ).toHaveValue("");
  await expect(
    page.getByText(
      "Paid credit grants, balances, ledgers and reconciliation are unavailable in the canonical API. No credit data is displayed or changed.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Invitation recorded", exact: true }),
  ).not.toBeVisible();
  await expect(
    page.getByLabel("Development customer token", { exact: true }),
  ).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "Record decision", exact: true }),
  ).not.toBeVisible();
  await page.getByRole("button", { name: "Workspaces", exact: true }).click();
  await expect(
    page
      .getByRole("table", { name: "Customer verification queue", exact: true })
      .getByText(tenantName, { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByLabel("Development operator token", { exact: true }),
  ).toHaveValue("");
  const legacy = await page.request.get("/backend/health");
  expect(legacy.status()).toBe(404);
  const privateApi = await page.request.get(
    "/admin/servinexa-api/control/api/platform/tenants",
  );
  expect(privateApi.status()).toBe(401);
});

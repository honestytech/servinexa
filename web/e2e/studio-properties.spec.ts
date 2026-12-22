import { readFileSync } from "node:fs";
import { expect, test, type Locator } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { StudioApplication } from "@servinexa/contracts";
import { apiRequest, login } from "./approval-support";
import { translate } from "../lib/locale";
import {
  contextCapability,
  contextExperience,
} from "../../tests/fixtures/channel-context";

test("channel tester controls save masked Sandbox routing with accessible desktop and mobile layouts", async ({
  page,
  request,
}, info) => {
  const mobile = info.project.name === "mobile";
  const l = (message: string) => translate(message, mobile ? "fr" : "en");
  const status = await apiRequest(info, request, "/platform/production");
  const productionStatus = await status.json();
  const approval = await apiRequest(
    info,
    request,
    "/platform/tenants/default/workspace-approval",
    {
      actor: "operator",
      data: {
        revision: productionStatus.workspace_approval?.revision ?? 0,
        state: "approved",
        reference: "owned-tester-routing",
        reason: "Synthetic channel tester qualification",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
      },
    },
  );
  expect(approval.status(), await approval.text()).toBe(200);
  const creation = await apiRequest(info, request, "/studio/apps", {
    data: {
      name: "Owned channel testers",
      description: "",
      environment: "sandbox",
    },
  });
  expect(creation.status()).toBe(201);
  const sandbox = await creation.json();
  const source = {
    ...contextExperience,
    variables: {},
    capability_refs: {},
    messages: { start: "Production menu.", end: "Production end." },
    nodes: {
      start: {
        type: "menu",
        message: "start",
        choices: [{ id: "1", label: "Finish", target: "end" }],
      },
      end: { type: "end", message: "end" },
    },
  };
  const save = await apiRequest(
    info,
    request,
    `/studio/apps/${sandbox.id}/drafts`,
    {
      data: {
        definition: JSON.stringify(source),
        capabilities: "[]",
        canvas: { positions: {}, names: {} },
        title: "Production source",
        base_version: 0,
      },
    },
  );
  expect(save.status(), await save.text()).toBe(201);
  const initialDraft = await save.json();
  const publish = await apiRequest(
    info,
    request,
    `/studio/apps/${sandbox.id}/drafts/${initialDraft.id}/publish`,
    { data: { revision: initialDraft.revision } },
  );
  expect(publish.status(), await publish.text()).toBe(200);
  const original = await publish.json();
  const promoted = await apiRequest(
    info,
    request,
    `/studio/apps/${sandbox.id}/promotions`,
    {
      data: {
        version_id: original.id,
        reason: "Synthetic browser tester routing",
      },
    },
  );
  expect(promoted.status(), await promoted.text()).toBe(200);
  const production = await promoted.json();
  const published = await apiRequest(
    info,
    request,
    `/studio/apps/${production.application.id}/drafts/${production.draft.id}/publish`,
    { data: { revision: production.draft.revision } },
  );
  expect(published.status(), await published.text()).toBe(200);
  const live = await published.json();
  const bound = await apiRequest(
    info,
    request,
    `/connect/apps/${production.application.id}/channel-bindings`,
    {
      data: {
        channel: "web_chat",
        version_id: live.id,
        name: "Owned tester channel",
      },
    },
  );
  expect(bound.status(), await bound.text()).toBe(200);
  const binding = await bound.json();
  const mock = await apiRequest(
    info,
    request,
    `/connect/apps/${sandbox.id}/integrations`,
    {
      data: {
        name: "Context mock",
        mode: "mock",
        capability: JSON.stringify(contextCapability),
        response: JSON.stringify({ reference: "browser-sandbox" }),
        configuration: "{}",
      },
    },
  );
  expect(mock.status(), await mock.text()).toBe(201);
  const candidate = await apiRequest(
    info,
    request,
    `/studio/apps/${sandbox.id}/drafts`,
    {
      data: {
        definition: JSON.stringify(contextExperience),
        capabilities: JSON.stringify([contextCapability]),
        canvas: { positions: {}, names: {} },
        title: "Sandbox candidate",
        base_version: 1,
      },
    },
  );
  expect(candidate.status(), await candidate.text()).toBe(201);
  const candidateDraft = await candidate.json();
  const target = await apiRequest(
    info,
    request,
    `/studio/apps/${sandbox.id}/drafts/${candidateDraft.id}/publish`,
    { data: { revision: candidateDraft.revision } },
  );
  expect(target.status(), await target.text()).toBe(200);
  const version = await target.json();
  const identity = await (
    await apiRequest(info, request, "/platform/me")
  ).json();

  await login(page, info);
  await page
    .getByRole("combobox", { name: "Environment", exact: true })
    .selectOption("production");
  await page
    .getByRole("button", {
      name: "Open workspace for " + production.application.name,
      exact: true,
    })
    .click();
  if (mobile)
    await page
      .getByRole("button", {
        name: "Français — Passer l’interface en français",
        exact: true,
      })
      .click();
  const navigation = page.getByRole("button", {
    name: l("Open navigation"),
    exact: true,
  });
  if (mobile) {
    await expect(navigation).toBeVisible();
    await navigation.click();
  }
  await page
    .getByRole("navigation", { name: l("Main navigation"), exact: true })
    .getByRole("button", { name: l("Connections"), exact: true })
    .click();
  const card = page
    .getByRole("heading", { name: l("Sandbox testers"), exact: true })
    .locator("..");
  await expect(card).toBeVisible();
  await card.getByLabel(l("Route testers to Sandbox"), { exact: true }).check();
  await card
    .getByRole("combobox", { name: l("Sandbox version"), exact: true })
    .selectOption(version.id);
  await card
    .getByLabel(l("Add tester user IDs"), { exact: true })
    .fill(identity.actor_id);
  await card
    .getByRole("button", { name: l("Save tester routing"), exact: true })
    .click();
  await expect(card.getByRole("status")).toHaveText(l("Tester routing saved."));
  await expect(
    card.getByLabel(l("Add tester user IDs"), { exact: true }),
  ).toHaveValue("");
  const persisted = await apiRequest(
    info,
    request,
    `/connect/apps/${production.application.id}/sandbox-test-routing`,
  );
  const rule = (await persisted.json()).bindings.find(
    (item: { id: string }) => item.id === binding.id,
  ).sandbox_test_routing;
  expect(rule).toMatchObject({
    enabled: true,
    version_id: version.id,
    revision: 1,
  });
  expect(rule.testers).toHaveLength(1);
  expect(rule.testers[0].id).toMatch(/^usr_[a-f0-9]{64}$/);
  expect(JSON.stringify(rule)).not.toContain(identity.actor_id);
  expect(
    await card.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
  const axe = await new AxeBuilder({ page })
    .include(".channel-testers")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations).toEqual([]);
  await card.screenshot({ path: info.outputPath("sandbox-testers.png") });
});

test("compact flow properties and step editing preserve draft semantics and exact mock setup", async ({
  page,
  request,
}, info) => {
  const mobile = info.project.name === "mobile";
  const l = (text: string) => translate(text, mobile ? "fr" : "en");
  const source = JSON.parse(
    readFileSync("../demos/api-directed-process.mock.json", "utf8"),
  );
  const definition = source.experience;
  definition.entry = "start";
  definition.name = "Owned compact workflow";
  definition.messages.start = "Choose a request path.";
  definition.nodes.start = {
    type: "menu",
    message: "start",
    choices: [
      { id: "1", label: "Start a request", target: "request" },
      { id: "2", label: "Review a request", target: "review" },
      { id: "3", label: "Finish", target: "accepted" },
    ],
  };
  const document = {
    definition: JSON.stringify(definition),
    capabilities: JSON.stringify(source.capabilities),
    canvas: { positions: {}, names: {} },
  };
  const creation = await apiRequest(info, request, "/studio/apps", {
    data: {
      name: "Owned compact editor",
      description: "",
      environment: "sandbox",
    },
  });
  expect(creation.status()).toBe(201);
  const app = (await creation.json()) as StudioApplication;
  const saved = await apiRequest(
    info,
    request,
    `/studio/apps/${app.id}/drafts`,
    {
      data: { ...document, title: "Owned compact draft", base_version: 0 },
    },
  );
  expect(saved.status(), await saved.text()).toBe(201);
  await login(page, info);
  await page
    .getByRole("button", {
      name: "Open workspace for Owned compact editor",
      exact: true,
    })
    .click();
  if (mobile)
    await page
      .getByRole("button", {
        name: "Français — Passer l’interface en français",
        exact: true,
      })
      .click();
  const navigation = page.getByRole("button", {
    name: l("Open navigation"),
    exact: true,
  });
  if (mobile) {
    await expect(navigation).toBeVisible();
    await navigation.click();
  }
  await page
    .getByRole("navigation", { name: l("Main navigation"), exact: true })
    .getByRole("button", { name: l("Menu Studio"), exact: true })
    .click();
  await page
    .getByRole("button", { name: l("Flow settings"), exact: true })
    .click();
  let settings = page.getByRole("dialog", {
    name: l("Flow settings"),
    exact: true,
  });
  await expect(settings).toBeVisible();
  const settingsBox = await settings.boundingBox();
  expect(settingsBox!.width).toBeLessThanOrEqual(390);
  expect(
    await settings
      .getByRole("tabpanel", { name: l("General"), exact: true })
      .evaluate((element) => element.scrollHeight <= element.clientHeight + 1),
  ).toBe(true);
  if (!mobile) {
    expect(
      await settings
        .getByLabel(l("Flow name"), { exact: true })
        .evaluate((element) =>
          Number.parseFloat(getComputedStyle(element).fontSize),
        ),
    ).toBeLessThanOrEqual(13);
  }
  const checkLayout = async (panel: Locator) => {
    expect(
      await panel.evaluate(
        (element) => element.scrollWidth <= element.clientWidth + 1,
      ),
    ).toBe(true);
    const axe = await new AxeBuilder({ page })
      .include(".studio-properties")
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
  };
  await checkLayout(settings);
  await settings.screenshot({ path: info.outputPath("compact-general.png") });
  await settings
    .getByRole("tab", { name: l("General"), exact: true })
    .press("ArrowRight");
  await expect(
    settings.getByRole("tab", { name: l("Variables"), exact: true }),
  ).toBeFocused();
  await settings.screenshot({ path: info.outputPath("compact-variables.png") });
  await page
    .getByRole("button", { name: l("Close flow settings"), exact: true })
    .click();
  await page.getByRole("button", { name: l("Fit view"), exact: true }).click();
  await page.locator('.react-flow__node[data-id="start"]').dblclick();
  const editor = page.getByRole("dialog", {
    name: l("Edit step"),
    exact: true,
  });
  await expect(editor).toBeVisible();
  await expect(
    editor.getByRole("textbox", { name: l("Choice label"), exact: true }),
  ).toHaveCount(1);
  await checkLayout(editor);
  const apply = editor.getByRole("button", {
    name: l("Apply step"),
    exact: true,
  });
  await expect(apply).toBeInViewport();
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ ...viewport, height: mobile ? 640 : 800 });
  await expect(apply).toBeInViewport();
  await page.setViewportSize(viewport);
  await editor
    .getByRole("textbox", { name: l("Choice label"), exact: true })
    .fill("Changed only in this draft");
  await editor.screenshot({ path: info.outputPath("compact-step-editor.png") });
  await apply.click();
  const validation = await apiRequest(
    info,
    request,
    `/studio/apps/${app.id}/validate`,
    { data: document },
  );
  expect(validation.status(), await validation.text()).toBe(200);
  const before = await apiRequest(
    info,
    request,
    `/studio/apps/${app.id}/simulations`,
    { data: document },
  );
  expect(before.status()).toBe(409);
  expect(await before.json()).toMatchObject({
    error: "CONFIGURE_EXACT_MOCK_CAPABILITY",
  });
  await page.getByRole("button", { name: l("Simulator"), exact: true }).click();
  const phone = page.getByRole("dialog", { name: l("Simulator"), exact: true });
  await phone
    .getByRole("button", { name: l("Start preview"), exact: true })
    .click();
  await expect(phone.getByRole("alert")).toContainText(
    l("Save a mock response in Connections."),
  );
  await page.mouse.click(4, 4);
  await expect(phone).toHaveCount(0);
  if (mobile) await navigation.click();
  await page
    .getByRole("navigation", { name: l("Main navigation"), exact: true })
    .getByRole("button", { name: l("Connections"), exact: true })
    .click();
  settings = page.locator(".api-integrations");
  await settings
    .getByRole("button", { name: l("Add API"), exact: true })
    .click();
  await settings.getByLabel(l("OpenAPI file"), { exact: true }).setInputFiles({
    name: "external-request.openapi.yaml",
    mimeType: "application/yaml",
    buffer: readFileSync("../demos/external-request.openapi.yaml"),
  });
  await expect(
    settings.getByRole("combobox", {
      name: l("OpenAPI operation"),
      exact: true,
    }),
  ).toHaveValue("GET /external-requests/{external_reference}");
  await settings
    .getByRole("button", { name: l("Import operation"), exact: true })
    .click();
  await expect(
    settings.getByRole("radio", {
      name: l("Select API {0}").replace("{0}", `GetExternalRequest · ${l("Version {0}").replace("{0}", "1.0")}`),
      exact: true,
    }),
  ).toBeChecked();
  await expect(
    settings.getByRole("button", {
      name: l("Edit capability {0}").replace("{0}", "getExternalRequest"),
      exact: true,
    }),
  ).toHaveCount(0);
  await checkLayout(settings);
  await settings.screenshot({
    path: info.outputPath("no-code-endpoint-contract.png"),
  });
  await settings.getByRole("button", { name: l("Send"), exact: true }).click();
  await settings.getByText(l("Mock response"), { exact: true }).click();
  await expect(
    settings.getByRole("textbox", {
      name: l("Capabilities JSON"),
      exact: true,
    }),
  ).toHaveCount(0);
  await settings
    .getByRole("button", {
      name: l("Generate random mock response for {0}").replace(
        "{0}",
        "getExternalRequest",
      ),
      exact: true,
    })
    .click();
  await checkLayout(settings);
  const importedMock = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/integrations") &&
      !!response.request().postData()?.includes("getExternalRequest"),
  );
  await settings
    .getByRole("button", {
      name: l("Save mock response"),
      exact: true,
    })
    .click();
  const importedResult = await importedMock;
  expect(importedResult.ok(), await importedResult.text()).toBe(true);
  await settings.screenshot({
    path: info.outputPath("no-code-mock-responses.png"),
  });
  await settings
    .getByRole("radio", {
      name: l("Select API {0}").replace("{0}", `Demo process-decision · ${l("Version {0}").replace("{0}", "1.0")}`),
      exact: true,
    })
    .check();
  const outputName = (field: string) =>
    l("Mock output {0}").replace("{0}", `demo.process-decision: ${field}`);
  await settings
    .getByRole("combobox", { name: outputName("next_node"), exact: true })
    .selectOption("0");
  await settings
    .getByRole("textbox", { name: outputName("message"), exact: true })
    .fill(source.responses.decide.outputs.message);
  const configured = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/integrations") &&
      !!response.request().postData()?.includes("demo.process-decision"),
  );
  await settings
    .getByRole("button", { name: l("Save mock response"), exact: true })
    .click();
  const result = await configured;
  expect(result.ok(), await result.text()).toBe(true);
  expect(JSON.parse((await result.json()).capability)).toMatchObject({
    execution: source.capabilities[0].execution,
    inputs: source.capabilities[0].inputs,
    outputs: source.capabilities[0].outputs,
    policy: source.capabilities[0].policy,
  });
  if (mobile) await navigation.click();
  await page
    .getByRole("navigation", { name: l("Main navigation"), exact: true })
    .getByRole("button", { name: l("Menu Studio"), exact: true })
    .click();
  await page
    .getByRole("textbox", { name: l("Draft title"), exact: true })
    .fill("No-code endpoint contract and compact menu");
  const persisted = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(`/studio/apps/${app.id}/drafts`),
  );
  await page
    .getByRole("button", { name: l("Save draft"), exact: true })
    .click();
  const persistedDraft = await persisted;
  expect(persistedDraft.status(), await persistedDraft.text()).toBe(201);
  const persistedDocument = await persistedDraft.json();
  expect(JSON.parse(persistedDocument.capabilities)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: "getExternalRequest",
        inputs: expect.objectContaining({ required: ["external_reference"] }),
      }),
    ]),
  );
  expect(
    JSON.parse(persistedDocument.definition).variables.external_reference,
  ).toEqual({
    type: "string",
    sensitivity: "internal",
    persistence: "conversation",
    min_length: 1,
    max_length: 64,
  });
  await page.getByRole("button", { name: l("Simulator"), exact: true }).click();
  await phone
    .getByRole("button", { name: l("Start preview"), exact: true })
    .click();
  await expect(phone).toContainText("Choose a request path.");
  await phone.getByText("Changed only in this draft", { exact: true }).click();
  await expect(phone).toContainText("Choose a request path.");
  await phone
    .getByRole("textbox", { name: l("Simulation input"), exact: true })
    .fill("1");
  await phone
    .getByRole("button", { name: l("Continue simulation"), exact: true })
    .click();
  await expect(phone).toContainText("Enter a request reference.");
  await phone
    .getByRole("textbox", { name: l("Simulation input"), exact: true })
    .fill("OWNED-123");
  await phone
    .getByRole("button", { name: l("Continue simulation"), exact: true })
    .click();
  await expect(phone).toContainText(
    "Request accepted. The configured decision returned this result.",
  );
  await phone.screenshot({
    path: info.outputPath("configured-mock-phone.png"),
  });
});

test("submission confirmation is reviewed and answered only through the input", async ({
  page,
  request,
}, info) => {
  const l = (text: string) =>
    translate(text, info.project.name === "mobile" ? "fr" : "en");
  const source = JSON.parse(
    readFileSync("../demos/service-request.mock.json", "utf8"),
  );
  const created = await apiRequest(info, request, "/studio/apps", {
    data: {
      name: "Owned confirmation phone",
      description: "",
      environment: "sandbox",
    },
  });
  expect(created.status()).toBe(201);
  const app = (await created.json()) as StudioApplication;
  const mock = await apiRequest(
    info,
    request,
    `/connect/apps/${app.id}/integrations`,
    {
      data: {
        name: "Owned confirmation mock",
        mode: "mock",
        capability: JSON.stringify(source.capabilities[0]),
        response: JSON.stringify(source.responses.submit.outputs),
        configuration: "{}",
      },
    },
  );
  expect(mock.status(), await mock.text()).toBe(201);
  const saved = await apiRequest(
    info,
    request,
    `/studio/apps/${app.id}/drafts`,
    {
      data: {
        definition: JSON.stringify(source.experience),
        capabilities: JSON.stringify(source.capabilities),
        canvas: { positions: {}, names: {} },
        title: "Input-only confirmation",
        base_version: 0,
      },
    },
  );
  expect(saved.status(), await saved.text()).toBe(201);
  await login(page, info);
  await page
    .getByRole("button", {
      name: "Open workspace for Owned confirmation phone",
      exact: true,
    })
    .click();
  if (info.project.name === "mobile")
    await page
      .getByRole("button", {
        name: "Français — Passer l’interface en français",
        exact: true,
      })
      .click();
  const navigation = page.getByRole("button", {
    name: l("Open navigation"),
    exact: true,
  });
  if (info.project.name === "mobile") {
    await expect(navigation).toBeVisible();
    await navigation.click();
  }
  await page
    .getByRole("navigation", { name: l("Main navigation"), exact: true })
    .getByRole("button", { name: l("Menu Studio"), exact: true })
    .click();
  await page.getByRole("button", { name: l("Simulator"), exact: true }).click();
  const phone = page.getByRole("dialog", { name: l("Simulator"), exact: true });
  const display = phone.getByRole("region", {
    name: l("Simulated USSD response"),
    exact: true,
  });
  let confirms = 0,
    executions = 0;
  page.on("request", (sent) => {
    if (sent.method() !== "POST") return;
    if (/\/simulations\/[^/]+\/confirm$/.test(sent.url())) confirms++;
    if (/\/simulations\/[^/]+\/execute$/.test(sent.url())) executions++;
  });
  const send = async (value: string) => {
    await phone.getByLabel(l("Simulation input"), { exact: true }).fill(value);
    await phone
      .getByRole("button", { name: l("Continue simulation"), exact: true })
      .click();
  };
  for (const choice of ["2", "1"]) {
    await phone
      .getByRole("button", { name: l("Start preview"), exact: true })
      .click();
    await expect(display).toContainText("Enter a synthetic category.");
    await send("support");
    await expect(display).toContainText("Describe the synthetic request.");
    await send("Owned submission description");
    const summary = phone.getByLabel(l("Submission summary"), { exact: true });
    await expect(summary).toContainText("support");
    await expect(summary).toContainText("Owned submission description");
    await expect(display.getByRole("button")).toHaveCount(0);
    await display.getByText(l("Confirm submission"), { exact: true }).click();
    await expect(summary).toBeVisible();
    expect(confirms).toBe(0);
    expect(executions).toBe(0);
    await send("3");
    await expect(phone.getByRole("alert")).toContainText(
      l("Enter 1 to confirm or 2 to cancel."),
    );
    await expect(summary).toBeVisible();
    const axe = await new AxeBuilder({ page })
      .include(".phone")
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
    await phone.screenshot({
      path: info.outputPath(`input-only-confirmation-${choice}.png`),
    });
    await send(choice);
    await expect(display).toContainText(
      choice === "1"
        ? "Mock reference returned; nothing was submitted externally."
        : "Mock request cancelled or failed.",
    );
    expect(confirms).toBe(choice === "1" ? 1 : 0);
    expect(executions).toBe(choice === "1" ? 1 : 0);
    await phone.getByRole("button", { name: l("Done"), exact: true }).click();
  }
});

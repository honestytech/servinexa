import { test, expect, type Page } from "@playwright/test";
import { controlApiPathname } from "./control-paths";

async function editStep(page: Page, id: string) {
  await page.getByRole("button", { name: "Fit view", exact: true }).click();
  await page
    .locator(`.react-flow__node[data-id="${id}"]`)
    .getByRole("button", { name: /^Edit / })
    .click();
}

test("JobAlert 4308 shares session currency and opens a compact phone dialog", async ({
  page,
}, info) => {
  await page.goto("/studio");
  await expect(page.getByRole("heading", { name: /^My apps/ })).toBeVisible();
  await page
    .getByRole("combobox", { name: "Environment", exact: true })
    .selectOption("sandbox");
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
  await page
    .getByRole("button", { name: "Open Menu Studio", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Experience canvas" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Menu inspector", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Flow settings", exact: true })
    .click();
  await expect(page.getByLabel("Selected step", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("tab", { name: "Node", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Shared variables" }),
  ).toHaveCount(0);
  await expect(page.locator(".phone")).toHaveCount(0);
  await expect(page.locator(".react-flow__node")).toHaveCount(5);
  await expect(page.locator(".react-flow__edge")).toHaveCount(4);
  for (const name of ["General", "Variables"]) {
    await expect(
      page
        .getByRole("tab", { name, exact: true })
        .locator(".action-button-icon svg"),
    ).toBeVisible();
  }
  expect(
    await page
      .getByLabel("Goodbye screen", { exact: true })
      .locator("option")
      .evaluateAll((options) =>
        options.map((option) => (option as HTMLOptionElement).value),
      ),
  ).toEqual(["", "payment", "goodbye"]);
  await page
    .getByRole("button", { name: "Close flow settings", exact: true })
    .click();
  expect(
    await page
      .locator(".react-flow__node")
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("data-id")),
      ),
  ).toEqual(["currency", "welcome", "domain", "validity", "payment"]);
  const currencyCard = page.locator('.react-flow__node[data-id="currency"]');
  const currencyChoices = currencyCard.getByRole("list", {
    name: "Menu choices",
    exact: true,
  });
  await expect(currencyChoices.getByText("CDF", { exact: true })).toBeVisible();
  await expect(currencyChoices.getByText("USD", { exact: true })).toBeVisible();
  const navigation = currencyCard.getByRole("list", {
    name: "Navigation for this step",
    exact: true,
  });
  await expect(navigation.getByText("Goodbye", { exact: true })).toBeVisible();
  for (const label of ["Previous screen", "Main menu"]) {
    await expect(navigation.getByText(label, { exact: true })).toHaveCount(0);
    await expect(
      page
        .locator('.react-flow__node[data-id="welcome"]')
        .getByRole("list", { name: "Navigation for this step", exact: true })
        .getByText(label, { exact: true }),
    ).toBeVisible();
  }
  await expect(
    page
      .locator('.react-flow__node[data-id="welcome"]')
      .getByText("Unsupported", { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .locator('.react-flow__node[data-id="payment"]')
      .getByRole("list", { name: "Navigation for this step", exact: true }),
  ).toHaveCount(0);
  const views = page.getByRole("group", {
    name: "Canvas navigation views",
    exact: true,
  });
  for (const name of [
    "Fit view",
    "Focus selected routes",
    "Zoom to 100 percent",
    "Reset layout",
  ]) {
    await expect(
      views.getByRole("button", { name, exact: true }),
    ).toBeVisible();
  }
  const viewControls = await Promise.all(
    ["Fit view", "Focus selected routes", "Zoom to 100 percent"].map(
      async (name) => {
        const button = views.getByRole("button", { name, exact: true });
        return {
          icon: await button.locator("svg").getAttribute("class"),
          y: (await button.boundingBox())!.y,
        };
      },
    ),
  );
  expect(new Set(viewControls.map((control) => control.icon)).size).toBe(3);
  expect(
    Math.max(...viewControls.map((control) => control.y)) -
      Math.min(...viewControls.map((control) => control.y)),
  ).toBeLessThanOrEqual(1);
  await views.getByRole("button", { name: "Fit view", exact: true }).click();
  await expect
    .poll(() =>
      page
        .locator(".react-flow__viewport")
        .evaluate(
          (element) => new DOMMatrix(getComputedStyle(element).transform).a,
        ),
    )
    .toBeLessThan(0.9);
  const zoomBefore = await page
    .locator(".react-flow__viewport")
    .evaluate(
      (element) => new DOMMatrix(getComputedStyle(element).transform).a,
    );
  await page.locator('.react-flow__node[data-id="domain"]').click();
  await views
    .getByRole("button", { name: "Focus selected routes", exact: true })
    .click();
  await expect
    .poll(() =>
      page
        .locator(".react-flow__viewport")
        .evaluate(
          (element) => new DOMMatrix(getComputedStyle(element).transform).a,
        ),
    )
    .toBeGreaterThan(zoomBefore);
  const domainCard = page.locator('.react-flow__node[data-id="domain"]');
  await domainCard
    .getByRole("button", { name: /^Show 2 more choices/ })
    .click();
  await expect(
    domainCard
      .getByRole("list", { name: "Menu choices", exact: true })
      .getByRole("listitem"),
  ).toHaveCount(5);
  await views
    .getByRole("button", { name: "Reset layout", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Flow settings", exact: true })
    .click();
  const inspector = page.getByRole("dialog", {
    name: "Flow settings",
    exact: true,
  });
  const canvasPanel = page.locator(".graph-panel");
  const inspectorBounds = (await inspector.boundingBox())!;
  const canvasBounds = (await canvasPanel.boundingBox())!;
  expect(inspectorBounds.height).toBeGreaterThan(400);
  expect(inspectorBounds.height).toBeLessThanOrEqual(
    page.viewportSize()!.height,
  );
  const canvasViewport = page.locator(".canonical-canvas");
  const viewportBounds = (await canvasViewport.boundingBox())!;
  expect(viewportBounds.y + viewportBounds.height).toBeCloseTo(
    canvasBounds.y + canvasBounds.height - 1,
    0,
  );
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
  const positions = await page
    .locator(".react-flow__node")
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const transform = new DOMMatrix(getComputedStyle(node).transform);
        return {
          id: node.getAttribute("data-id"),
          x: transform.m41,
          y: transform.m42,
        };
      }),
    );
  expect(new Set(positions.map((position) => position.y)).size).toBe(1);
  expect(
    [...positions].sort((a, b) => a.x - b.x).map((position) => position.id),
  ).toEqual(["currency", "welcome", "domain", "validity", "payment"]);
  for (const name of [
    "0 · Return to the previous screen",
    "00 · Return to the main menu",
  ]) {
    await expect(
      page.getByRole("checkbox", { name, exact: true }),
    ).toBeChecked();
  }
  await page.getByRole("tab", { name: "Variables", exact: true }).click();
  expect((await inspector.boundingBox())!.height).toBeCloseTo(
    inspectorBounds.height,
    0,
  );
  expect((await canvasPanel.boundingBox())!.height).toBeCloseTo(
    canvasBounds.height,
    0,
  );
  await expect(page.getByLabel("Default value for currency")).toHaveValue(
    "CDF",
  );
  const variableInput = page.getByLabel("Default value for currency", {
    exact: true,
  });
  await variableInput.scrollIntoViewIfNeeded();
  const inputBounds = (await variableInput.boundingBox())!;
  const variableHeader = page
    .locator(".shared-variable-row")
    .filter({ has: variableInput })
    .locator(".shared-variable-label");
  const nameBounds = (await variableHeader.locator("code").boundingBox())!;
  const typeBounds = (await variableHeader
    .locator(".fui-Badge")
    .boundingBox())!;
  expect(nameBounds.y + nameBounds.height / 2).toBeCloseTo(
    typeBounds.y + typeBounds.height / 2,
    0,
  );
  for (const name of ["Apply variable currency", "Remove variable currency"]) {
    const action = page.getByRole("button", { name, exact: true });
    const bounds = (await action.boundingBox())!;
    const minimum = info.project.name === "mobile" ? 44 : 28;
    expect(bounds.height).toBeGreaterThanOrEqual(minimum);
    expect(bounds.width).toBeGreaterThanOrEqual(minimum);
    expect(bounds.y + bounds.height / 2).toBeCloseTo(
      inputBounds.y + inputBounds.height / 2,
      0,
    );
    expect(bounds.x).toBeGreaterThan(inputBounds.x + inputBounds.width);
  }
  const variable = "company_" + info.project.name;
  await page.getByText("New variable", { exact: true }).click();
  await page.getByLabel("Variable name", { exact: true }).fill(variable);
  await page.getByLabel("Initial value", { exact: true }).fill("JobAlert");
  await page.getByRole("button", { name: "Add variable", exact: true }).click();
  await expect(page.getByLabel("Default value for " + variable)).toHaveValue(
    "JobAlert",
  );
  await page
    .getByRole("button", { name: "Close flow settings", exact: true })
    .click();
  await editStep(page, "welcome");
  await page
    .getByLabel("Step message", { exact: true })
    .fill("Bienvenue sur {" + variable + "} ({currency})");
  await page.getByRole("button", { name: "Apply step", exact: true }).click();
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  const saveDialog = page.getByRole("dialog", {
    name: "Save menu draft",
    exact: true,
  });
  await saveDialog
    .getByRole("textbox", { name: "Draft name", exact: true })
    .fill("Shared currency " + info.project.name);
  const saving = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /^\/studio\/apps\/[a-f0-9]+\/drafts$/.test(
        controlApiPathname(new URL(response.url()).pathname) ?? "",
      ),
  );
  await saveDialog
    .getByRole("button", { name: "Save draft", exact: true })
    .click();
  const saved = await saving;
  expect(saved.status()).toBe(201);
  const draft = await saved.json();
  const persisted = await page.request.get(saved.url(), {
    headers: {
      Authorization: `Bearer ${process.env.SERVINEXA_STUDIO_ADMIN_TOKEN}`,
    },
  });
  expect(persisted.status()).toBe(200);
  const storedDraft = (await persisted.json()).items.find(
    (item: { id: string }) => item.id === draft.id,
  );
  expect(storedDraft).toBeDefined();
  const definition = JSON.parse(storedDraft.definition);
  expect(definition.variables[variable].default).toBe("JobAlert");
  expect(definition.messages[definition.nodes.welcome.message]).toBe(
    "Bienvenue sur {" + variable + "} ({currency})",
  );
  await expect(
    page.getByRole("listitem", {
      name: "Draft saved. Nothing has been published.",
      exact: true,
    }),
  ).toBeVisible();
  const panel = page.locator(".graph-panel");
  await expect(panel).toBeVisible();
  const height = (await panel.boundingBox())!.height;
  const launch = page.getByRole("button", { name: "Simulator", exact: true });
  await launch.click();
  const dialog = page.getByRole("dialog", { name: "Simulator", exact: true });
  await expect(dialog).toBeVisible();
  expect((await panel.boundingBox())!.height).toBeCloseTo(height, 0);
  await expect(dialog.locator("h2:not(.sr-only)")).toHaveCount(0);
  await expect(dialog.locator(".phone-app-heading")).toHaveCount(0);
  await expect(
    dialog.getByText(
      "Canonical Runtime · Mock execution only. No provider request is sent.",
      { exact: true },
    ),
  ).toHaveCount(0);
  await dialog
    .getByRole("button", { name: "Start preview", exact: true })
    .click();
  const response = dialog.getByRole("region", {
    name: "Simulated USSD response",
    exact: true,
  });
  async function reply(value: string) {
    await dialog.getByLabel("Simulation input", { exact: true }).fill(value);
    await dialog
      .getByRole("button", { name: "Continue simulation", exact: true })
      .click();
  }
  await expect(response).toContainText("Choisissez votre devise");
  await reply("1");
  await expect(response).toContainText("Bienvenue sur JobAlert (CDF)");
  await reply("1");
  await reply("1");
  await expect(response).toContainText("Journalier (1000 CDF)");
  await expect(response).toContainText("Hebdomadaire (5120 CDF)");
  await expect(response).toContainText("Mensuel (15360 CDF)");
  await reply("0");
  await expect(response).toContainText("Choisissez votre domaine");
  expect(
    await dialog.evaluate(
      (element) => element.scrollHeight <= element.clientHeight + 1,
    ),
  ).toBe(true);
  await reply("00");
  await expect(response).toContainText("Choisissez votre devise");
  await reply("2");
  await expect(response).toContainText("Bienvenue sur JobAlert (USD)");
  await reply("1");
  await reply("1");
  await expect(response).toContainText("Hebdomadaire (2.0 USD)");
  await expect(response).toContainText("Mensuel (6.0 USD)");
  await expect(response).toContainText("Journalier (Tarif à configurer USD)");
  expect(
    await dialog.evaluate(
      (element) => element.scrollHeight <= element.clientHeight + 1,
    ),
  ).toBe(true);
  expect((await dialog.boundingBox())!.height).toBeLessThanOrEqual(
    page.viewportSize()!.height,
  );
  await dialog.screenshot({
    path: info.outputPath(
      "jobalert-shared-phone-" + info.project.name + ".png",
    ),
  });
  await page.mouse.click(5, 5);
  await expect(dialog).toHaveCount(0);
  await expect(launch).toBeFocused();
});

test("JobAlert runs daily, weekly and monthly for both currencies with shared domain selections", async ({
  page,
}) => {
  await page.goto("/studio");
  await page
    .getByRole("combobox", { name: "Environment", exact: true })
    .selectOption("sandbox");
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
  await page
    .getByRole("button", { name: "Open Menu Studio", exact: true })
    .click();
  await page.getByRole("button", { name: "Simulator", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Simulator", exact: true });
  const response = dialog.getByRole("region", {
    name: "Simulated USSD response",
    exact: true,
  });
  for (const [currencyIndex, currency] of ["CDF", "USD"].entries())
    for (const [periodIndex, period] of [
      "Journalier",
      "Hebdomadaire",
      "Mensuel",
    ].entries()) {
      await dialog
        .getByRole("button", { name: "Start preview", exact: true })
        .click();
      await expect(response).toContainText("99");
      for (const input of [
        String(currencyIndex + 1),
        "1",
        String(periodIndex + 1),
        String(periodIndex + 1),
      ]) {
        await dialog
          .getByLabel("Simulation input", { exact: true })
          .fill(input);
        await dialog
          .getByRole("button", { name: "Continue simulation", exact: true })
          .click();
      }
      await expect(response).toContainText(period);
      await expect(response).toContainText(currency);
      await expect(response).toContainText(
        ["FIN et MKTG", "TECH et IT", "SANTE"][periodIndex]!,
      );
      await expect(response).toContainText("Aucun paiement réel");
      await dialog.getByRole("button", { name: "Done", exact: true }).click();
    }
});

import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const app = process.env.SERVINEXA_RENT_TENANT_APP;
const token = process.env.SERVINEXA_STUDIO_ADMIN_TOKEN;
test.skip(!app, "Use the owned --rent-tenant-browser runner");
test.use({ trace: "off", screenshot: "off" });

test("connected rent tenant uses explicit real API consent, private inputs and cancellation without changing the USSD phone", async ({
  page,
}) => {
  const errors: string[] = [];
  const executions: unknown[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().includes("/operation-runs/")
    ) {
      const body = request.postDataJSON() as { operation?: string };
      if (body.operation === "execute") executions.push(body.operation);
    }
  });
  await page.goto(`/studio?local_auth=manual&application=${app}`);
  await page
    .getByLabel("Customer-service bearer token", { exact: true })
    .fill(token!);
  await page
    .getByRole("button", { name: "Connect workspace", exact: true })
    .click();
  await expect(page.getByLabel("Switch app", { exact: true })).toHaveValue(
    app!,
  );
  const navigation = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  if (await navigation.isVisible()) await navigation.click();
  await page.getByRole("button", { name: "Applications & Actions", exact: true }).click();
  await page.getByRole("tab", { name: "Channels & testing", exact: true }).click();
  const panel = page.getByRole("region", {
    name: "Real API workflow test",
    exact: true,
  });
  await expect(panel).toBeVisible();
  await panel
    .getByRole("button", { name: "Start workflow test", exact: true })
    .click();
  await expect(
    panel.getByText("Welcome to Rent-service", { exact: true }),
  ).toBeVisible();
  await expect(panel.getByText("Add my rental", { exact: true })).toBeVisible();
  await expect(panel.getByText("My rentals", { exact: true })).toBeVisible();
  await panel.getByLabel("Choice number", { exact: true }).fill("2");
  await panel
    .getByRole("button", { name: "Continue workflow", exact: true })
    .click();
  const execute = panel.getByRole("button", {
    name: "Authorize and execute this real API call",
    exact: true,
  });
  await expect(execute).toBeVisible();
  expect(executions).toHaveLength(0);
  const discovery = page.waitForResponse(
    async (response) =>
      response.url().includes("/operation-runs/") &&
      response.request().postDataJSON()?.operation === "execute",
  );
  await execute.click();
  expect((await (await discovery).json()).interaction.node_id).toBe("welcome");
  expect(executions).toHaveLength(1);
  await panel.getByLabel("Choice number", { exact: true }).fill("1");
  await panel
    .getByRole("button", { name: "Continue workflow", exact: true })
    .click();
  const invitation = panel.getByLabel("Workflow input", { exact: true });
  await expect(invitation).toHaveAttribute("type", "password");
  await invitation.fill("A".repeat(43));
  await panel
    .getByRole("button", { name: "Continue workflow", exact: true })
    .click();
  await expect(
    panel.getByRole("button", { name: "Confirm this operation", exact: true }),
  ).toBeVisible();
  await panel
    .getByRole("button", { name: "Cancel this operation", exact: true })
    .click();
  await expect(panel.getByText("My rentals", { exact: true })).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Confirm this operation", exact: true }),
  ).toHaveCount(0);
  expect(executions).toHaveLength(1);
  expect(
    (
      await new AxeBuilder({ page })
        .include('section[aria-label="Real API workflow test"]')
        .analyze()
    ).violations,
  ).toEqual([]);
  await page
    .getByRole("button", {
      name: "Français — Passer l’interface en français",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("region", {
      name: "Test réel du workflow API",
      exact: true,
    }),
  ).toBeVisible();
  expect(errors).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

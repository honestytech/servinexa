import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { PaymentFeeMode, PaymentView } from "@servinexa/contracts";
import { controlApiPathname, controlApiRoute } from "../e2e/control-paths";

const productionCapture =
  process.env.SERVINEXA_PAYMENT_PRODUCTION_CAPTURE === "1";
const app = {
  id: "synthetic-uat-app",
  tenant_id: "synthetic-workspace",
  name: "Synthetic UAT app",
  description: "",
  environment: "sandbox",
  status: "active",
  version: 1,
  created_at: 1700000000,
};
const document = {
  definition: JSON.stringify({
    schema_version: "1.1",
    id: "synthetic-uat-flow",
    name: "Synthetic test",
    entry: "end",
    default_locale: "en",
    messages: { end: "Synthetic only" },
    variables: {},
    capability_refs: {},
    nodes: { end: { type: "end", message: "end" } },
  }),
  capabilities: "[]",
  canvas: { positions: {}, names: {} },
};
const connection = {
  id: "c".repeat(32),
  name: "Synthetic Servinexa UAT account",
  environment: "uat",
  mode: "servinexa_makuta",
  operators: ["DRC_MPESA", "DRC_VISA_CNP"],
  currencies: [{ code: "USD", minor_unit_exponent: 2 }],
  expires_at: 4000000000,
};
const payment: PaymentView = {
  id: "a".repeat(32),
  connection_id: connection.id,
  mode: "servinexa_makuta",
  business_reference: "Synthetic-UAT-Order",
  provider_reference: "synthetic-reference",
  provider_transaction_id: null,
  operator: "DRC_MPESA",
  state: "unknown",
  checkout_url: "https://checkout.example.test/uat",
  created_at: 1700000000,
  checked_at: null,
  callback_received: false,
  amount_minor: "123",
  currency: "USD",
  minor_unit_exponent: 2,
};
const pageOf = (items: unknown[]) => ({
  items,
  total: items.length,
  limit: 50,
  offset: 0,
});

async function open(
  page: Page,
  role = "admin",
  environment = "sandbox",
  record: Partial<typeof payment> = {},
  expiresAt = connection.expires_at,
  options: {
    approvedAt?: number;
    holdFirstStatus?: boolean;
    feeMode?: PaymentFeeMode;
    singleConnection?: boolean;
  } = {},
) {
  const writes: string[] = [];
  const paymentReads: string[] = [];
  const application = { ...app, environment };
  let releaseStatus = () => {};
  const statusGate = options.holdFirstStatus
    ? new Promise<void>((resolve) => {
        releaseStatus = resolve;
      })
    : Promise.resolve();
  let statusReads = 0;
  await page.route("https://**", (route) => route.abort());
  await page.route("**/backend/admin/api/auth/config", (route) =>
    route.fulfill({ json: { configured: false, development: true } }),
  );
  await page.route(controlApiRoute(), async (route) => {
    const url = new URL(route.request().url());
    const path = controlApiPathname(url.pathname) ?? "";
    if (productionCapture && path === "/auth/config")
      return route.fulfill({
        json: {
          configured: true,
          development: false,
          provider: "google",
          session_restore: true,
          signup_enabled: true,
        },
      });
    if (productionCapture && path === "/auth/session")
      return route.fulfill({
        json: {
          token: "svx_session_" + "s".repeat(43),
          expires_at: 4000000000,
        },
      });
    if (route.request().method() !== "GET") writes.push(path);
    else if (path.startsWith("/payments/")) paymentReads.push(path);
    let response: unknown;
    if (path === "/auth/config")
      response = { configured: false, development: true };
    else if (path === "/platform/me")
      response = { role, actor_id: "synthetic-user", tenant_id: app.tenant_id };
    else if (path === "/platform/onboarding")
      response = {
        profile: { name: "Synthetic workspace", country: "CD" },
        revision: 1,
        status: "approved",
        production_configured: environment === "production",
        production_allowed: false,
        documents_configured: false,
        requirements: [],
        documents: [],
        members: [],
        review_due_at: null,
      };
    else if (path === "/studio/apps")
      response = pageOf(
        url.searchParams.get("environment") === environment
          ? [application]
          : [],
      );
    else if (path === `/studio/apps/${app.id}`) response = application;
    else if (path.endsWith("/versions"))
      response = pageOf([
        {
          ...document,
          id: "synthetic-publication",
          version: 1,
          published_at: 1700000000,
        },
      ]);
    else if (path.endsWith("/drafts") || path.endsWith("/audit"))
      response = pageOf([]);
    else if (path.endsWith("/usage")) response = { configured: false };
    else if (path.endsWith("/bindings") || path.endsWith("/providers"))
      response = { items: [] };
    else if (path.endsWith("/status") && path.startsWith("/payments/")) {
      if (++statusReads === 1) await statusGate;
      response = {
        enabled: true,
        connections: [
          {
            ...connection,
            expires_at: expiresAt,
            approved_at: options.approvedAt,
            fee_mode: options.feeMode,
          },
          {
            ...connection,
            expires_at: expiresAt,
            approved_at: options.approvedAt,
            fee_mode: options.feeMode,
            id: "d".repeat(32),
            name: "Synthetic merchant API",
            mode: "merchant_api",
            operators: ["Merchant_Authored_Route", "DRC_VISA_CNP"],
          },
        ].filter((_item, index) => !options.singleConnection || index === 0),
      };
    } else if (path.endsWith("/payments"))
      response = {
        items: [{ ...payment, ...record }],
        total: 5,
        next_cursor: null,
      };
    else
      return route.fulfill({
        status: 404,
        json: { error: "SYNTHETIC_NOT_CONFIGURED" },
      });
    await route.fulfill({ json: response });
  });
  await page.goto(productionCapture ? "/studio" : "/studio?local_auth=manual");
  if (!productionCapture) {
    await page
      .getByLabel("Customer-service bearer token")
      .fill("synthetic-browser-token");
    await page
      .getByRole("button", { name: "Connect workspace", exact: true })
      .click();
  }
  if (environment === "production")
    await page
      .getByRole("combobox", { name: "Environment", exact: true })
      .selectOption("production");
  await page
    .getByRole("button", { name: "Open workspace for Synthetic UAT app" })
    .click();
  await expect(page.locator("#page-title")).toBeVisible();
  expect(paymentReads).toEqual([]);
  const navigation = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  if ((page.viewportSize()?.width ?? 1440) < 900) await navigation.click();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Connections", exact: true })
    .click();
  expect(paymentReads).toEqual([]);
  if (environment === "sandbox")
    await page
      .getByRole("tab", { name: "Channels & testing", exact: true })
      .click();
  const panel = page.getByRole("region", {
    name: /^(Test a payment|Tester un paiement)$/,
  });
  if (environment === "sandbox" && !options.holdFirstStatus)
    await expect(
      panel.getByRole("article", { name: "UAT payment Synthetic-UAT-Order" }),
    ).toBeVisible();
  return { panel, writes, paymentReads, releaseStatus };
}

async function audit(page: Page, panel: Locator) {
  const label = await panel.getAttribute("aria-labelledby");
  const selector =
    (await panel.getAttribute("role")) === "dialog"
      ? '[role="dialog"]'
      : `section[aria-labelledby="${label}"]`;
  const result = await new AxeBuilder({ page })
    .include(selector)
    .exclude("i[data-tabster-dummy]")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    result.violations.map(({ id, nodes }) => ({
      id,
      nodes: nodes.map(({ target, failureSummary }) => ({
        target,
        failureSummary,
      })),
    })),
  ).toEqual([]);
}

async function guardedUnload(page: Page) {
  return page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
}

async function authorApiDraft(page: Page, value: string) {
  await page.getByRole("tab", { name: "API actions", exact: true }).click();
  await page.getByLabel("API action ID", { exact: true }).fill(value);
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        new URL(response.url()).pathname.endsWith("/payments"),
    ),
    page.getByRole("tab", { name: "Channels & testing", exact: true }).click(),
  ]);
}

test("read-only creation evidence exposes exact financial differences accessibly in English and French without provider execution", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async () => {
          throw new Error("synthetic clipboard denial");
        },
      },
      configurable: true,
    });
  });
  const { panel, writes } = await open(page, "viewer", "sandbox", {
    creation_evidence: {
      events: [
        {
          stage: "create",
          code: "HTTP_RESPONSE_RECEIVED",
          observed_at: 1700000001.125,
          http_status: 200,
        },
      ],
      validation_basis: "reconstructed",
      validation_issues: ["AMOUNT_MISMATCH", "FEE_TOTAL_MISMATCH"],
      comparison: {
        requested_amount: "1000.05",
        requested_currency: "CDF",
        requested_fee_mode: "DEDUCT",
        returned_amount: "1000.00",
        returned_currency: "CDF",
        returned_fee_mode: "DEDUCT",
        returned_fee: null,
        returned_debit: "1000.00",
        returned_credit: "995.00",
        returned_transaction_id: "synthetic-unvalidated-id",
        reference_matches: true,
        redacted_fields: ["returned_fee"],
      },
    },
  });
  await panel.getByText("Payment technical details", { exact: true }).click();
  const evidence = panel.getByRole("region", {
    name: "Creation response evidence",
  });
  await expect(evidence.getByText("1000.05", { exact: true })).toBeVisible();
  await expect(evidence.getByText("995.00", { exact: true })).toBeVisible();
  await expect(evidence).toContainText("not original server-log messages");
  await expect(
    evidence.getByRole("button", {
      name: "Copy creation evidence · Synthetic-UAT-Order",
    }),
  ).toBeEnabled();
  await evidence
    .getByRole("button", {
      name: "Copy creation evidence · Synthetic-UAT-Order",
    })
    .click();
  const fallback = evidence.getByRole("textbox", {
    name: "Creation evidence JSON · Synthetic-UAT-Order",
  });
  await expect(fallback).toBeFocused();
  await expect(fallback).toHaveAttribute("readonly", "");
  expect(
    JSON.parse(await fallback.inputValue()).creation_evidence.comparison
      .redacted_fields,
  ).toEqual(["returned_fee"]);
  await expect(
    evidence.getByText("Withheld (sensitive echo)", { exact: true }),
  ).toBeVisible();
  await audit(page, panel);
  expect(
    await page.evaluate(
      () => window.document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: "Français — Passer l’interface en français" })
    .click();
  const french = panel.getByRole("region", {
    name: "Preuves de la réponse de création",
  });
  await expect(french).toContainText(
    "Le montant renvoyé diffère du montant demandé.",
  );
  await expect(french.getByText("1000.05", { exact: true })).toBeVisible();
  await expect(
    french.getByRole("textbox", {
      name: "Preuves de création JSON · Synthetic-UAT-Order",
    }),
  ).toBeVisible();
  await expect(
    french.getByText("Masqué (donnée sensible répétée)", { exact: true }),
  ).toBeVisible();
  await audit(page, panel);
  expect(
    await page.evaluate(
      () => window.document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  expect(writes.filter((path) => path.startsWith("/payments/"))).toEqual([]);
});

test("native MAKUTA reasons reject special characters accessibly before confirmation", async ({
  page,
}) => {
  const { panel, writes } = await open(page);
  await panel
    .getByRole("button", { name: "Add UAT payment", exact: true })
    .click();
  for (const [label, value] of [
    ["Business reference", "Synthetic-Reason-Validation"],
    ["Amount (decimal, no grouping)", "1.23"],
    ["Test phone number (not a card number / PAN or PIN)", "+15555550123"],
    ["Payment reason", "Rent payment: 2026-12"],
  ])
    await panel.getByLabel(label!, { exact: true }).fill(value!);
  await panel
    .getByRole("button", { name: "Review UAT payment", exact: true })
    .click();
  const reason = panel.getByLabel("Payment reason", { exact: true });
  await expect(reason).toHaveAttribute("aria-invalid", "true");
  await expect(reason).toHaveValue("Rent payment: 2026-12");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(writes.filter((path) => path.startsWith("/payments/"))).toEqual([]);
  await audit(page, panel);
  await reason.fill("RentPayment202612");
  await panel
    .getByRole("button", { name: "Review UAT payment", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await audit(page, page.getByRole("dialog"));
  expect(writes.filter((path) => path.startsWith("/payments/"))).toEqual([]);
});

test("MAKUTA DEV test page initiates a chosen Visa case and displays callback then verified result", async ({
  page,
}) => {
  await page.clock.install();
  const { panel } = await open(
    page,
    "admin",
    "sandbox",
    {},
    connection.expires_at,
    { singleConnection: true },
  );
  let creates = 0;
  let recorded: PaymentView | undefined;
  await page.route(
    controlApiRoute("payments/apps/*/connections/*/payments*"),
    async (route) => {
      if (route.request().method() === "POST") {
        ++creates;
        const body = route.request().postDataJSON();
        expect(body).toMatchObject({
          operator: "DRC_VISA_CNP",
          account_number: "+15555550123",
          email: "manual@example.test",
          amount_minor: "1250",
          confirmProviderCalls: true,
        });
        recorded = {
          ...payment,
          request_id: body.request_id,
          business_reference: body.business_reference,
          provider_transaction_id: "synthetic-visa-transaction",
          operator: "DRC_VISA_CNP",
          amount_minor: "1250",
          state: "pending",
        };
        return route.fulfill({ json: recorded });
      }
      return route.fulfill({
        json: {
          items: recorded ? [recorded] : [],
          total: recorded ? 1 : 0,
          next_cursor: null,
        },
      });
    },
  );
  const simulator = panel;
  const capture = async (phase: string) => {
    const directory = process.env.SERVINEXA_PAYMENT_SCREENSHOTS;
    if (directory) {
      await panel
        .getByRole("heading", {
          name: "Test a payment",
          exact: true,
        })
        .click();
      await panel.screenshot({
        path: `${directory}/${test.info().project.name}-${phase}.png`,
        animations: "disabled",
      });
    }
  };
  const historyToggle = panel.getByText("History", { exact: true });
  const historyDisclosure = historyToggle.locator("..").locator("..");
  if (
    !(await historyDisclosure.evaluate(
      (element) => (element as HTMLDetailsElement).open,
    ))
  )
    await historyToggle.click();
  await panel
    .getByRole("button", { name: "Refresh history (no provider call)" })
    .click();
  await expect(panel.getByText("No recorded UAT payments.")).toBeAttached();
  await expect(historyDisclosure).not.toHaveAttribute("open", "");
  const cases = simulator.getByLabel("Test scenario");
  await cases.focus();
  for (const caseId of ["MPE-001", "MPE-002"]) {
    await cases.press("Space");
    await cases.press("ArrowDown");
    await cases.press("Enter");
    // Headless macOS Chromium does not commit native popup selections.
    if (process.platform === "darwin")
      await cases.evaluate((element, value) => {
        const select = element as HTMLSelectElement;
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }, caseId);
    await expect(cases).toHaveValue(caseId);
    await expect(cases).toBeFocused();
    await expect(cases).toBeEnabled();
  }
  await cases.selectOption("MPE-001");
  await expect(
    simulator.getByLabel("UAT payment connection", { exact: true }),
  ).not.toBeVisible();
  const optionalEmail = simulator.getByLabel(
    "Test email (required for card checkout)",
    { exact: true },
  );
  await expect(optionalEmail).not.toBeVisible();
  await simulator
    .getByLabel("Amount (decimal, no grouping)", { exact: true })
    .fill("1.00");
  await simulator
    .getByLabel("Test phone number (not a card number / PAN or PIN)", {
      exact: true,
    })
    .fill("+15555550123");
  await simulator.getByText("Details", { exact: true }).click();
  await optionalEmail.fill("invalid");
  await simulator.getByText("Details", { exact: true }).click();
  await simulator.getByRole("button", { name: "Review UAT payment" }).click();
  await expect(optionalEmail).toBeVisible();
  await expect(optionalEmail).toBeFocused();
  expect(creates).toBe(0);
  await optionalEmail.fill("");
  await simulator.getByText("Details", { exact: true }).click();
  await cases.selectOption("MPE-002");
  await cases.selectOption("MPE-001");
  await capture("mpesa-form");
  await simulator
    .getByRole("button", { name: "Cancel payment", exact: true })
    .click();
  await simulator.getByLabel("Test scenario").selectOption("VISA-2.1");
  await expect(page.locator(".phone")).toHaveCount(0);
  await expect(
    simulator.getByLabel("Test phone number (not a card number / PAN or PIN)", {
      exact: true,
    }),
  ).toHaveValue("");
  await expect(
    simulator.getByLabel("Test email (required for card checkout)", {
      exact: true,
    }),
  ).toHaveValue("");
  await simulator
    .getByLabel("Test phone number (not a card number / PAN or PIN)", {
      exact: true,
    })
    .fill("+15555550123");
  await simulator
    .getByLabel("Test email (required for card checkout)", { exact: true })
    .fill("manual@example.test");
  await simulator
    .getByLabel("Amount (decimal, no grouping)", { exact: true })
    .fill("12.50");
  const amountBounds = await simulator
    .getByLabel("Amount (decimal, no grouping)", { exact: true })
    .boundingBox();
  const currencyBounds = await simulator
    .getByLabel("Currency", { exact: true })
    .boundingBox();
  expect(amountBounds).not.toBeNull();
  expect(currencyBounds).not.toBeNull();
  expect(Math.abs(amountBounds!.y - currencyBounds!.y)).toBeLessThan(2);
  expect(currencyBounds!.x).toBeGreaterThanOrEqual(
    amountBounds!.x + amountBounds!.width,
  );
  const formBounds = await simulator.locator("form").boundingBox();
  expect(formBounds).not.toBeNull();
  expect(formBounds!.height).toBeLessThan(page.viewportSize()!.height);
  const panelBounds = await panel.boundingBox();
  expect(panelBounds).not.toBeNull();
  expect(panelBounds!.height).toBeLessThan(page.viewportSize()!.height);
  await expect(
    simulator.getByText("Workbook expectation:", { exact: false }),
  ).not.toBeVisible();
  await simulator.getByText("Details", { exact: true }).click();
  await expect(
    simulator.getByText("Workbook expectation:", { exact: false }),
  ).toBeVisible();
  await simulator.getByText("Details", { exact: true }).click();
  await capture("visa-form");
  await simulator.getByRole("button", { name: "Review UAT payment" }).click();
  expect(creates).toBe(0);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm UAT payment" })
    .click();
  await expect(simulator.getByText("Pending", { exact: true })).toBeVisible();
  await expect(
    simulator.getByRole("link", { name: /Open UAT checkout/ }),
  ).toHaveAttribute("target", "_blank");
  recorded = { ...recorded!, callback_received: true };
  await page.clock.fastForward(10_000);
  await expect(
    simulator.getByRole("status", { name: "MAKUTA callback status" }),
  ).toContainText("Unverified callback hint received");
  await expect(
    simulator.getByText("Paid (UAT only)", { exact: true }),
  ).toHaveCount(0);
  await capture("callback-pending");
  recorded = {
    ...recorded,
    state: "paid",
    checked_at: 1700000010,
    checkout_url: null,
  };
  await page.clock.fastForward(10_000);
  await expect(
    simulator.getByText("Paid (UAT only)", { exact: true }),
  ).toBeVisible();
  await expect(
    simulator.getByRole("link", { name: /Open UAT checkout/ }),
  ).toHaveCount(0);
  expect(creates).toBe(1);
  await capture("verified-result");
  expect(
    await simulator.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
  await audit(page, panel);
});

test("lost creation responses recover beyond the first history page by exact request ID without replacing history or authored API edits", async ({
  page,
}) => {
  await page.clock.install();
  const { panel } = await open(page);
  await authorApiDraft(page, "unrelated_authored_action");
  let requestId: string | undefined;
  let creates = 0;
  let reads = 0;
  let lookups = 0;
  await page.route(
    controlApiRoute("payments/apps/*/connections/*/payments*"),
    async (route) => {
      if (route.request().method() === "POST") {
        ++creates;
        requestId = (route.request().postDataJSON() as { request_id: string })
          .request_id;
        return route.fulfill({
          status: 503,
          json: { error: "SYNTHETIC_UNCERTAIN_WRITE" },
        });
      }
      const query = new URL(route.request().url()).searchParams;
      if (query.has("request_id")) {
        ++lookups;
        expect(query.get("request_id")).toBe(requestId);
        expect(query.has("cursor")).toBe(false);
        return route.fulfill({
          json: {
            items: [
              ...(lookups === 1
                ? []
                : [
                    {
                      ...payment,
                      request_id: requestId,
                      callback_received: true,
                      state: lookups >= 3 ? "paid" : "pending",
                    },
                  ]),
            ],
            total: lookups === 1 ? 0 : 1,
            next_cursor: null,
          },
        });
      }
      ++reads;
      await route.fulfill({
        json: {
          items:
            reads === 1
              ? []
              : Array.from({ length: 25 }, (_, index) => ({
                  ...payment,
                  id: index.toString(16).padStart(32, "e"),
                  business_reference: `Newer-order-${index}`,
                })),
          total: reads === 1 ? 0 : 100,
          next_cursor: reads === 1 ? null : "older-payments",
        },
      });
    },
  );
  await panel
    .getByRole("button", { name: "Add UAT payment", exact: true })
    .click();
  for (const [label, value] of [
    ["Business reference", payment.business_reference],
    ["Amount (decimal, no grouping)", "1.23"],
    ["Test phone number (not a card number / PAN or PIN)", "+15555550123"],
    ["Payment reason", "AuthorizedRecoveryTest"],
  ])
    await panel.getByLabel(label!, { exact: true }).fill(value!);
  await panel
    .getByRole("button", { name: "Review UAT payment", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm UAT payment", exact: true })
    .click();
  await panel.getByText("History", { exact: true }).click();
  await expect(
    panel.getByText("No recorded UAT payments.", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", {
      name: "Refresh original request (no provider call)",
      exact: true,
    }),
  ).toBeEnabled();
  await page.clock.fastForward(10_000);
  await expect(
    panel.getByLabel("Business reference", { exact: true }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: "Add UAT payment", exact: true }),
  ).toBeEnabled();
  await expect(
    panel.getByText("Total recorded payments: 100", { exact: true }),
  ).toBeVisible();
  const history = panel.getByRole("region", {
    name: "UAT payment history",
    exact: true,
  });
  const tracked = panel.getByRole("region", {
    name: "Tracked UAT payment",
    exact: true,
  });
  await expect(history.getByRole("article")).toHaveCount(25);
  await expect(history.getByRole("article").first()).toHaveAccessibleName(
    "UAT payment Newer-order-0",
  );
  await expect(
    tracked.getByRole("article", {
      name: `UAT payment ${payment.business_reference}`,
      exact: true,
    }),
  ).toBeVisible();
  await expect(panel.getByText("Paid (UAT only)", { exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByLabel("API action ID", { exact: true })).toHaveValue(
    "unrelated_authored_action",
  );
  expect(await guardedUnload(page)).toBe(true);
  expect(creates).toBe(1);
  expect(reads).toBe(2);
  expect(lookups).toBe(2);
  await audit(page, panel);
  await page.clock.fastForward(10_000);
  await expect(
    tracked.getByText("Paid (UAT only)", { exact: true }),
  ).toBeVisible();
  expect(lookups).toBe(3);
  await page.clock.fastForward(10_000);
  expect(lookups).toBe(3);
  expect(creates).toBe(1);
  await audit(page, tracked);
  await page.getByRole("tab", { name: "API actions", exact: true }).click();
  await page
    .getByRole("button", { name: "Discard request edits", exact: true })
    .click();
  await expect.poll(() => guardedUnload(page)).toBe(false);
});

for (const recovery of ["empty", "offline"] as const) {
  test(`confirmed local stop after ${recovery} recovery preserves unrelated authored edits and unknown outcome`, async ({
    page,
  }) => {
    const { panel } = await open(page);
    await authorApiDraft(page, "unrelated_authored_action");
    const apiInput = page.locator('input[value="unrelated_authored_action"]');
    let creates = 0;
    await page.route(
      controlApiRoute("payments/apps/*/connections/*/payments*"),
      async (route) => {
        if (route.request().method() === "POST") {
          ++creates;
          return route.fulfill({
            status: 503,
            json: { error: "SYNTHETIC_UNCERTAIN_WRITE" },
          });
        }
        if (recovery === "offline") return route.abort("internetdisconnected");
        return route.fulfill({
          json: { items: [], total: 0, next_cursor: null },
        });
      },
    );
    await panel
      .getByRole("button", { name: "Add UAT payment", exact: true })
      .click();
    for (const [label, value] of [
      ["Business reference", payment.business_reference],
      ["Amount (decimal, no grouping)", "1.23"],
      ["Test phone number (not a card number / PAN or PIN)", "+15555550123"],
      ["Payment reason", "SyntheticLocalDismissal"],
    ])
      await panel.getByLabel(label!, { exact: true }).fill(value!);
    await panel
      .getByRole("button", { name: "Review UAT payment", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm UAT payment", exact: true })
      .click();
    if (recovery === "offline")
      await expect(
        panel.getByText(/A tracked request could not be refreshed/),
      ).toBeVisible();
    await panel
      .getByRole("button", { name: "Stop tracking this request", exact: true })
      .click();
    await expect(
      page
        .getByRole("dialog")
        .getByText(
          /It does not cancel the payment: the outcome remains unknown and the payment may still process/,
        ),
    ).toBeVisible();
    await audit(page, page.getByRole("dialog"));
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Keep tracking", exact: true })
      .click();
    await expect(
      panel.getByLabel("Business reference", { exact: true }),
    ).toBeDisabled();
    await expect(apiInput).toHaveValue("unrelated_authored_action");
    expect(await guardedUnload(page)).toBe(true);
    await page
      .getByRole("button", {
        name: "Français — Passer l’interface en français",
        exact: true,
      })
      .click();
    await panel
      .getByRole("button", {
        name: "Arrêter le suivi de cette demande",
        exact: true,
      })
      .click();
    await expect(
      page
        .getByRole("dialog")
        .getByText(
          /Cela n’annule pas le paiement : son résultat reste inconnu et il peut encore être traité/,
        ),
    ).toBeVisible();
    await audit(page, page.getByRole("dialog"));
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Confirmer l’arrêt du suivi", exact: true })
      .click();
    await expect(
      panel.getByRole("button", {
        name: "Ajouter un paiement UAT",
        exact: true,
      }),
    ).toBeFocused();
    await panel.getByText("Détails", { exact: true }).click();
    await expect(
      panel.getByRole("combobox", {
        name: "Connexion de paiement UAT",
        exact: true,
      }),
    ).toBeEnabled();
    await expect(panel.getByText(/^Le suivi local est arrêté/)).toBeVisible();
    await expect(apiInput).toHaveValue("unrelated_authored_action");
    expect(await guardedUnload(page)).toBe(true);
    await audit(page, panel);
    await page
      .getByRole("button", {
        name: "English — Switch interface to English",
        exact: true,
      })
      .click();
    await page.getByRole("tab", { name: "API actions", exact: true }).click();
    await page
      .getByRole("button", { name: "Discard request edits", exact: true })
      .click();
    await expect.poll(() => guardedUnload(page)).toBe(false);
    expect(creates).toBe(1);
  });
}

test("stalled payment settings reach localized Reload and recover without a provider call", async ({
  page,
}) => {
  await page.clock.install();
  const { panel, writes, releaseStatus } = await open(
    page,
    "admin",
    "sandbox",
    {},
    connection.expires_at,
    { holdFirstStatus: true },
  );
  await expect(
    panel.getByText("Loading payment settings…", { exact: true }),
  ).toBeVisible();
  await page.clock.fastForward(8_000);
  await expect(
    panel.getByText("Payment settings unavailable.", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "Français — Passer l’interface en français",
      exact: true,
    })
    .click();
  await expect(
    panel.getByText("Configuration des paiements indisponible.", {
      exact: true,
    }),
  ).toBeVisible();
  await audit(page, panel);
  await panel
    .getByRole("button", {
      name: "Recharger la configuration des paiements",
      exact: true,
    })
    .click();
  await expect(panel.getByRole("article")).toHaveCount(1);
  releaseStatus();
  await audit(page, panel);
  expect(writes).toEqual([]);
});

test("future UAT approval shows localized guidance until the exact start boundary without initiating a payment", async ({
  page,
}) => {
  const start = new Date("2030-01-01T00:00:00Z");
  await page.clock.install({ time: start });
  const { panel, writes } = await open(
    page,
    "admin",
    "sandbox",
    {},
    connection.expires_at,
    { approvedAt: start.getTime() / 1000 + 60 },
  );
  await expect(panel.getByText(/UAT approval is not active yet/)).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Add UAT payment", exact: true }),
  ).toBeDisabled();
  await audit(page, panel);
  await page
    .getByRole("button", {
      name: "Français — Passer l’interface en français",
      exact: true,
    })
    .click();
  await expect(
    panel.getByText(/L’approbation UAT n’est pas encore active/),
  ).toBeVisible();
  await audit(page, panel);
  await page.clock.fastForward(60_000);
  await expect(
    panel.getByRole("button", { name: "Ajouter un paiement UAT", exact: true }),
  ).toBeEnabled();
  await expect(
    panel.getByText(/L’approbation UAT n’est pas encore active/),
  ).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("multiple off-page payments retain both routes and use bounded round-robin refresh until each becomes terminal", async ({
  page,
}) => {
  await page.clock.install();
  const { panel } = await open(page);
  const records = new Map<string, PaymentView>();
  const lookups: string[] = [];
  const attempts = new Map<string, number>();
  let creates = 0;
  await page.route(
    controlApiRoute("payments/apps/*/connections/*/payments*"),
    async (route) => {
      const url = new URL(route.request().url());
      const connectionId = url.pathname
        .split("/connections/")[1]!
        .split("/")[0]!;
      if (route.request().method() === "POST") {
        const command = route.request().postDataJSON() as {
          request_id: string;
          business_reference: string;
        };
        const record = {
          ...payment,
          id: ++creates === 1 ? "a".repeat(32) : "b".repeat(32),
          request_id: command.request_id,
          business_reference: command.business_reference,
          connection_id: connectionId,
          mode:
            creates === 1
              ? ("servinexa_makuta" as const)
              : ("merchant_api" as const),
          state: "pending" as const,
        };
        records.set(command.request_id, record);
        return route.fulfill({ json: record });
      }
      const requestId = url.searchParams.get("request_id");
      if (requestId) {
        expect(connectionId).toBe(records.get(requestId)!.connection_id);
        lookups.push(requestId);
        attempts.set(requestId, (attempts.get(requestId) ?? 0) + 1);
        return route.fulfill({
          json: {
            items: [
              {
                ...records.get(requestId)!,
                state: attempts.get(requestId)! >= 2 ? "paid" : "pending",
              },
            ],
            total: 1,
            next_cursor: null,
          },
        });
      }
      return route.fulfill({
        json: {
          items: Array.from({ length: 25 }, (_, index) => ({
            ...payment,
            id: index.toString(16).padStart(32, "e"),
            business_reference: `Newer-${index}`,
            connection_id: connectionId,
            state: "paid",
          })),
          total: 100,
          next_cursor: "older-payments",
        },
      });
    },
  );
  for (const reference of ["Synthetic-first-order", "Synthetic-second-order"]) {
    if (creates === 1)
      await panel
        .getByRole("combobox", { name: "UAT payment connection", exact: true })
        .selectOption("d".repeat(32));
    await panel
      .getByRole("button", { name: "Add UAT payment", exact: true })
      .click();
    for (const [label, value] of [
      ["Business reference", reference],
      ["Amount (decimal, no grouping)", "1.23"],
      ["Test phone number (not a card number / PAN or PIN)", "+15555550123"],
      ["Payment reason", "SyntheticConcurrentReceiptTracking"],
    ])
      await panel.getByLabel(label!, { exact: true }).fill(value!);
    await panel
      .getByRole("button", { name: "Review UAT payment", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm UAT payment", exact: true })
      .click();
    await expect(
      panel.getByRole("button", { name: "Add UAT payment", exact: true }),
    ).toBeEnabled();
  }
  const tracked = panel.getByRole("region", {
    name: "Tracked UAT payments",
    exact: true,
  });
  await expect(tracked.getByRole("article")).toHaveCount(2);
  await audit(page, tracked);
  const ids = [...records.keys()];
  for (let index = 0; index < 4; ++index) {
    await page.clock.fastForward(10_000);
    await expect.poll(() => lookups.length).toBe(index + 1);
    expect(lookups[index]).toBe(ids[index % 2]);
    await expect(
      panel.getByRole("button", {
        name: "Refresh history (no provider call)",
        exact: true,
      }),
    ).toBeEnabled();
  }
  await page.clock.fastForward(30_000);
  expect(lookups).toHaveLength(4);
  expect(creates).toBe(2);
  await expect(
    panel.getByText("Total recorded payments: 100", { exact: true }),
  ).toBeVisible();
  await expect(
    panel
      .getByRole("region", { name: "UAT payment history", exact: true })
      .getByRole("article"),
  ).toHaveCount(25);
  await audit(page, panel);
});

test("automatic history refresh pauses after twelve cycles with accessible manual recovery in English and French", async ({
  page,
}) => {
  await page.clock.install();
  const { panel, writes, paymentReads } = await open(page, "admin", "sandbox", {
    request_id: "synthetic-tracked-request",
  });
  const manual = panel.getByRole("button", {
    name: "Refresh history (no provider call)",
    exact: true,
  });
  await expect(manual).toBeEnabled();
  const initialReads = paymentReads.length;
  for (let index = 0; index < 12; ++index) {
    await page.clock.fastForward(10_000);
    await expect
      .poll(() => paymentReads.length)
      .toBe(initialReads + (index + 1) * 2);
    await expect(manual).toBeEnabled();
  }
  await expect(
    panel.getByText(
      "Automatic history refresh is paused. Use Refresh history to load the latest recorded status.",
    ),
  ).toBeVisible();
  await audit(page, panel);
  await page.clock.fastForward(600_000);
  expect(paymentReads).toHaveLength(initialReads + 24);
  await manual.click();
  await expect.poll(() => paymentReads.length).toBe(initialReads + 26);
  await expect(manual).toBeEnabled();
  await page.clock.fastForward(600_000);
  expect(paymentReads).toHaveLength(initialReads + 26);
  await page.route(
    controlApiRoute("payments/apps/*/connections/*/payments*"),
    async (route) => {
      const url = new URL(route.request().url());
      if (!url.searchParams.has("request_id")) return route.fallback();
      paymentReads.push(url.pathname);
      await route.fulfill({
        status: 503,
        json: { error: "SYNTHETIC_LOOKUP_UNAVAILABLE" },
      });
    },
  );
  await manual.click();
  await expect.poll(() => paymentReads.length).toBe(initialReads + 28);
  await expect(manual).toBeEnabled();
  await expect(
    panel.getByText(/A tracked request could not be refreshed/),
  ).toBeVisible();
  await audit(page, panel);
  await page
    .getByRole("button", {
      name: "Français — Passer l’interface en français",
      exact: true,
    })
    .click();
  await expect(
    panel.getByText(
      "L’actualisation automatique de l’historique est en pause. Utilisez Actualiser l’historique pour consulter le dernier statut enregistré.",
    ),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", {
      name: "Actualiser l’historique (sans appel au prestataire)",
      exact: true,
    }),
  ).toBeEnabled();
  await expect(
    panel.getByText(/Une demande suivie n’a pas pu être actualisée/),
  ).toBeVisible();
  await audit(page, panel);
  await page.clock.fastForward(600_000);
  expect(paymentReads).toHaveLength(initialReads + 28);
  expect(writes).toEqual([]);
});

test("automatic confirmation polls only the visible payment surface, retains drafts and stops at a confirmed terminal result", async ({
  page,
}) => {
  await page.clock.install();
  const { panel, writes } = await open(page);
  let reads = 0;
  let terminal = false;
  await page.route(
    controlApiRoute("payments/apps/*/connections/*/payments"),
    async (route) => {
      expect(route.request().method()).toBe("GET");
      ++reads;
      await route.fulfill({
        json: {
          items: [
            {
              ...payment,
              callback_received: true,
              state: terminal ? "paid" : "pending",
            },
          ],
          total: 1,
          next_cursor: null,
        },
      });
    },
  );
  await panel
    .getByRole("button", { name: "Add UAT payment", exact: true })
    .click();
  await panel
    .getByLabel("Business reference", { exact: true })
    .fill("Retained-draft");
  await page.clock.fastForward(10_000);
  await expect.poll(() => reads).toBe(1);
  await expect(panel.getByText("Pending", { exact: true })).toBeVisible();
  await expect(panel.getByText("Paid (UAT only)", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    panel.getByText(/a callback alone is not proof of payment/),
  ).toBeVisible();
  await audit(page, panel);
  await page.getByRole("tab", { name: "API actions", exact: true }).click();
  await expect(panel).toBeHidden();
  await page.clock.fastForward(30_000);
  expect(reads).toBe(1);
  await page
    .getByRole("tab", { name: "Channels & testing", exact: true })
    .click();
  await expect.poll(() => reads).toBe(2);
  await expect(
    panel.getByLabel("Business reference", { exact: true }),
  ).toHaveValue("Retained-draft");
  await expect(
    panel.getByRole("button", {
      name: "Refresh history (no provider call)",
      exact: true,
    }),
  ).toBeEnabled();
  terminal = true;
  await page.clock.fastForward(10_000);
  await expect(
    panel.getByText("Paid (UAT only)", { exact: true }),
  ).toBeVisible();
  expect(reads).toBe(3);
  await page.clock.fastForward(60_000);
  expect(reads).toBe(3);
  await panel
    .getByRole("button", { name: "Cancel payment", exact: true })
    .click();
  await expect.poll(() => guardedUnload(page)).toBe(false);
  await audit(page, panel);
  expect(writes).toEqual([]);
});

test("approval expiry closes an open confirmation with accessible recovery guidance and no provider call", async ({
  page,
}) => {
  await page.clock.install();
  const { panel, writes } = await open(
    page,
    "admin",
    "sandbox",
    {},
    Math.floor(Date.now() / 1000) + 60,
  );
  await panel
    .getByRole("button", { name: "Add UAT payment", exact: true })
    .click();
  for (const [label, value] of [
    ["Business reference", "Expiry-test"],
    ["Amount (decimal, no grouping)", "1.23"],
    ["Test phone number (not a card number / PAN or PIN)", "+15555550123"],
    ["Payment reason", "AuthorizedExpiryTest"],
  ])
    await panel.getByLabel(label!, { exact: true }).fill(value!);
  await panel
    .getByRole("button", { name: "Review UAT payment", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.clock.fastForward(61_000);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    panel.getByText(/Keep any unresolved request unchanged/),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Review UAT payment", exact: true }),
  ).toBeDisabled();
  await expect(
    panel.getByRole("button", { name: "Cancel payment", exact: true }),
  ).toBeEnabled();
  await audit(page, panel);
  expect(writes).toEqual([]);
});

test("retired not-sent history has no Retry and UAT limits distinguish temporary windows from permanent operator-managed caps in both languages", async ({
  page,
}) => {
  const { panel } = await open(page, "admin", "sandbox", {
    state: "not_sent",
    retry_eligible: false,
  });
  await expect(
    panel.getByRole("button", { name: /Retry not-sent payment/ }),
  ).toHaveCount(0);
  await expect(
    panel.getByText(/this record is not eligible for retry/),
  ).toBeVisible();
  let calls = 0;
  await page.route(
    controlApiRoute("payments/apps/*/connections/*/payments"),
    async (route) => {
      if (route.request().method() === "GET") return route.fallback();
      ++calls;
      await route.fulfill({
        status: 429,
        json: { error: "PAYMENT_TEST_LIMIT" },
      });
    },
  );
  await panel
    .getByRole("button", { name: "Add UAT payment", exact: true })
    .click();
  for (const [label, value] of [
    ["Business reference", "Limit-test"],
    ["Amount (decimal, no grouping)", "1.23"],
    ["Test phone number (not a card number / PAN or PIN)", "+15555550123"],
    ["Payment reason", "AuthorizedLimitTest"],
  ])
    await panel.getByLabel(label!, { exact: true }).fill(value!);
  await panel
    .getByRole("button", { name: "Review UAT payment", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm UAT payment", exact: true })
    .click();
  await expect(
    panel.getByText(/retained-payment cap does not reset/),
  ).toBeVisible();
  await audit(page, panel);
  await page
    .getByRole("button", { name: "Français — Passer l’interface en français" })
    .first()
    .click();
  await expect(
    panel.getByText(/le plafond de paiements conservés ne se réinitialise pas/),
  ).toBeVisible();
  await expect(
    panel.getByText(
      /Contactez l’opérateur de l’espace pour ce plafond permanent/,
    ),
  ).toBeVisible();
  await audit(page, panel);
  expect(calls).toBe(1);
});

test("Studio file actions and authored API buffers retain their independent guards alongside payment drafts", async ({
  page,
}) => {
  const { panel, writes } = await open(page);
  const navigate = async (name: string) => {
    if ((page.viewportSize()?.width ?? 1440) < 900)
      await page
        .getByRole("button", { name: "Open navigation", exact: true })
        .click();
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name, exact: true })
      .click();
  };
  const files = async () => {
    const menu = page.locator(".studio-draft-menu");
    if ((await menu.getAttribute("open")) === null)
      await menu.locator(":scope > summary").click();
  };
  await panel
    .getByRole("button", { name: "Add UAT payment", exact: true })
    .click();
  await panel
    .getByLabel("Business reference", { exact: true })
    .fill("Payment-draft-kept");
  await navigate("Menu Studio");
  await files();
  await expect(
    page.getByRole("button", { name: "Export menu", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Import menu", exact: true }).click();
  let dialog = page.getByRole("dialog", { name: "Import menu", exact: true });
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await navigate("Connections");
  await expect(
    panel.getByLabel("Business reference", { exact: true }),
  ).toHaveValue("Payment-draft-kept");
  await page.getByRole("tab", { name: "API actions", exact: true }).click();
  await page
    .getByLabel("API action ID", { exact: true })
    .fill("unapplied_authored_api");
  await navigate("Menu Studio");
  await files();
  await expect(
    page.getByRole("button", { name: "Export menu", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Import menu", exact: true }).click();
  dialog = page.getByRole("dialog", { name: "Import menu", exact: true });
  await dialog.getByLabel("Studio file", { exact: true }).setInputFiles({
    name: "synthetic.studio.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(document)),
  });
  await expect(dialog.getByRole("checkbox")).toBeVisible();
  await expect(
    dialog.getByRole("button", {
      name: "Validate and save draft",
      exact: true,
    }),
  ).toBeDisabled();
  await audit(page, dialog);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await navigate("Connections");
  await expect(page.getByLabel("API action ID", { exact: true })).toHaveValue(
    "unapplied_authored_api",
  );
  await page
    .getByRole("tab", { name: "Channels & testing", exact: true })
    .click();
  await expect(
    panel.getByLabel("Business reference", { exact: true }),
  ).toHaveValue("Payment-draft-kept");
  await panel
    .getByRole("button", { name: "Cancel payment", exact: true })
    .click();
  expect(await guardedUnload(page)).toBe(true);
  await page.getByRole("tab", { name: "API actions", exact: true }).click();
  await page
    .getByRole("button", { name: "Discard request edits", exact: true })
    .click();
  await expect.poll(() => guardedUnload(page)).toBe(false);
  expect(writes).toEqual([]);
});

test("payment drafts, in-flight calls and uncertainty guard app exit; history and cancelled drafts do not", async ({
  page,
}) => {
  const { panel, writes } = await open(page, "admin", "sandbox", {
    provider_transaction_id: "recorded-transaction",
  });
  expect(await guardedUnload(page)).toBe(false);
  await panel.getByText("Payment technical details", { exact: true }).click();
  expect(await guardedUnload(page)).toBe(false);
  await expect(
    panel.getByRole("button", { name: /Verify status/ }),
  ).toHaveCount(0);
  await expect(
    panel.getByText("Manual transaction recovery", { exact: true }),
  ).toHaveCount(0);
  await audit(page, panel);
  expect(writes).toEqual([]);
  await panel
    .getByRole("button", { name: "Add UAT payment", exact: true })
    .click();
  await expect.poll(() => guardedUnload(page)).toBe(true);
  page.once("dialog", (dialog) => dialog.dismiss());
  await page
    .getByRole("combobox", { name: "Environment", exact: true })
    .selectOption("production");
  await expect(
    page.getByRole("combobox", { name: "Environment", exact: true }),
  ).toHaveValue("sandbox");
  await expect(
    panel.getByLabel("Business reference", { exact: true }),
  ).toBeVisible();
  await panel
    .getByRole("button", { name: "Cancel payment", exact: true })
    .click();
  await expect(
    panel.getByRole("button", { name: "Add UAT payment", exact: true }),
  ).toBeFocused();
  await expect.poll(() => guardedUnload(page)).toBe(false);
  await panel
    .getByRole("button", { name: "Add UAT payment", exact: true })
    .click();
  await panel
    .getByLabel("Business reference", { exact: true })
    .fill("Synthetic-In-Flight");
  await panel
    .getByLabel("Amount (decimal, no grouping)", { exact: true })
    .fill("1.23");
  await panel
    .getByLabel("Test phone number (not a card number / PAN or PIN)", {
      exact: true,
    })
    .fill("+15555550123");
  await panel
    .getByLabel("Payment reason", { exact: true })
    .fill("SyntheticGuardRegression");
  await page.clock.install();
  let creates = 0;
  let release!: () => void;
  const held = new Promise<void>((done) => {
    release = done;
  });
  await page.route(controlApiRoute("payments/**/payments"), async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    ++creates;
    await held;
    await route.fulfill({
      status: 503,
      json: { error: "SYNTHETIC_UNCERTAIN_WRITE" },
    });
  });
  await panel
    .getByRole("button", { name: "Review UAT payment", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm UAT payment", exact: true })
    .click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm UAT payment", exact: true }),
  ).toBeDisabled();
  expect(await guardedUnload(page)).toBe(true);
  await expect.poll(() => creates).toBe(1);
  await page.clock.fastForward(30_000);
  await expect(
    panel.getByText(/^The initiation response timed out/),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  release();
  await expect(
    panel.getByRole("button", {
      name: "Refresh original request (no provider call)",
      exact: true,
    }),
  ).toBeEnabled();
  expect(await guardedUnload(page)).toBe(true);
  await page.clock.fastForward(20_000);
  expect(creates).toBe(1);
  await audit(page, panel);
});

for (const source of ["create response", "exact recovery"] as const) {
  test(`proven-not-sent ${source} gives accessible truthful Retry guidance in both languages`, async ({
    page,
  }) => {
    const { panel } = await open(page);
    let requestId: string | undefined;
    let creates = 0;
    const notSent = () => ({
      ...payment,
      request_id: requestId,
      state: "not_sent",
      retry_eligible: true,
    });
    await page.route(
      controlApiRoute("payments/apps/*/connections/*/payments*"),
      async (route) => {
        if (route.request().method() === "POST") {
          ++creates;
          requestId = (route.request().postDataJSON() as { request_id: string })
            .request_id;
          return route.fulfill(
            source === "create response"
              ? { json: notSent() }
              : { status: 503, json: { error: "SYNTHETIC_UNCERTAIN_WRITE" } },
          );
        }
        const exact = new URL(route.request().url()).searchParams.get(
          "request_id",
        );
        if (exact) expect(exact).toBe(requestId);
        return route.fulfill({
          json: {
            items: exact ? [notSent()] : [],
            total: exact ? 1 : 0,
            next_cursor: null,
          },
        });
      },
    );
    await panel
      .getByRole("button", { name: "Add UAT payment", exact: true })
      .click();
    await panel
      .getByLabel("Business reference", { exact: true })
      .fill("Synthetic-UAT-Order");
    await panel
      .getByLabel("Amount (decimal, no grouping)", { exact: true })
      .fill("1.23");
    await panel
      .getByLabel("Test phone number (not a card number / PAN or PIN)", {
        exact: true,
      })
      .fill("+15555550123");
    await panel
      .getByLabel("Payment reason", { exact: true })
      .fill("SyntheticNotSentOutcome");
    await panel
      .getByRole("button", { name: "Review UAT payment", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm UAT payment", exact: true })
      .click();
    await expect(
      panel.getByText(/No payment confirmation is pending for this attempt/),
    ).toBeVisible();
    await expect(panel.getByText(/^Request recorded\./)).toHaveCount(0);
    await expect(
      panel.getByText(/Its recorded status updates automatically/),
    ).toHaveCount(0);
    await expect(
      panel.getByRole("button", {
        name: "Retry not-sent payment · Synthetic-UAT-Order",
        exact: true,
      }),
    ).toBeEnabled();
    expect(await guardedUnload(page)).toBe(false);
    await audit(page, panel);
    await page
      .getByRole("button", {
        name: "Français — Passer l’interface en français",
        exact: true,
      })
      .click();
    await expect(
      panel.getByText(
        /Aucune confirmation de paiement n’est attendue pour cette tentative/,
      ),
    ).toBeVisible();
    await audit(page, panel);
    await panel
      .getByRole("button", {
        name: "Réessayer le paiement non envoyé · Synthetic-UAT-Order",
        exact: true,
      })
      .click();
    await expect(
      panel.getByLabel("Motif du paiement", { exact: true }),
    ).toHaveValue("");
    expect(creates).toBe(1);
  });
}

test("proven-not-sent Retry preserves its reference and validates test phone/email before any new call", async ({
  page,
}) => {
  const { panel, writes } = await open(page, "admin", "sandbox", {
    state: "not_sent",
    retry_eligible: true,
  });
  await expect(
    panel.getByLabel("Candidate provider transaction ID", { exact: true }),
  ).toHaveCount(0);
  await panel
    .getByRole("button", {
      name: "Retry not-sent payment · Synthetic-UAT-Order",
      exact: true,
    })
    .click();
  await expect(
    panel.getByLabel("Business reference", { exact: true }),
  ).toHaveAttribute("readonly", "");
  await expect(
    panel.getByLabel("Business reference", { exact: true }),
  ).toHaveValue("Synthetic-UAT-Order");
  await expect(panel.getByLabel("Payment reason", { exact: true })).toHaveValue(
    "",
  );
  await expect(
    panel.getByLabel("Test phone number (not a card number / PAN or PIN)", {
      exact: true,
    }),
  ).toHaveValue("");
  await panel
    .getByLabel("Test phone number (not a card number / PAN or PIN)", {
      exact: true,
    })
    .fill("1000000000009");
  await panel
    .getByLabel("Payment reason", { exact: true })
    .fill("SyntheticApprovedRetry");
  await panel
    .getByRole("button", { name: "Review UAT payment", exact: true })
    .click();
  await expect(
    panel.getByText(/Enter a valid approved test phone number/),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await panel
    .getByLabel("Test phone number (not a card number / PAN or PIN)", {
      exact: true,
    })
    .fill("+15555550123");
  await panel
    .getByLabel("Test email (required for card checkout)", { exact: true })
    .fill("user@localhost");
  await panel
    .getByRole("button", { name: "Review UAT payment", exact: true })
    .click();
  await expect(
    panel.getByText(/Enter a valid test email with a dotted domain/),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await panel
    .getByLabel("Test email (required for card checkout)", { exact: true })
    .fill("synthetic@example.test");
  await page
    .getByRole("button", {
      name: "Français — Passer l’interface en français",
      exact: true,
    })
    .click();
  await audit(page, panel);
  await panel
    .getByRole("button", { name: "Examiner le paiement UAT", exact: true })
    .click();
  await audit(page, page.getByRole("dialog"));
  await page.keyboard.press("Escape");
  await panel
    .getByRole("button", { name: "Annuler le paiement", exact: true })
    .click();
  await expect(
    panel.getByRole("button", { name: "Ajouter un paiement UAT", exact: true }),
  ).toBeFocused();
  expect(writes).toEqual([]);
});

for (const removed of [false, true]) {
  test(`a stale fee policy that ${removed ? "removes choices" : "disables payments"} preserves accessible recovery`, async ({
    page,
  }) => {
    const { panel } = await open(page);
    let posts = 0;
    await page.route(`**/payments/apps/${app.id}/status`, (route) =>
      route.fulfill({
        json: removed
          ? {
              enabled: true,
              connections: [
                {
                  ...connection,
                  fee_mode: "ADD",
                  currencies: [{ code: "EUR", minor_unit_exponent: 2 }],
                  operators: ["NEW_OPERATOR"],
                },
              ],
            }
          : { enabled: false, connections: [] },
      }),
    );
    await page.route(
      `**/payments/apps/${app.id}/connections/${connection.id}/payments`,
      (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        posts++;
        return route.fulfill({
          status: 422,
          json: { error: "PAYMENT_FEE_POLICY_CHANGED" },
        });
      },
    );
    await panel
      .getByRole("button", { name: "Add UAT payment", exact: true })
      .click();
    await panel.getByLabel("Business reference").fill("Synthetic-Stale-Policy");
    await panel
      .getByLabel("Amount (decimal, no grouping)", { exact: true })
      .fill("100");
    await panel
      .getByLabel("Test phone number (not a card number / PAN or PIN)", {
        exact: true,
      })
      .fill("+15555550123");
    await panel.getByLabel("Payment reason").fill("SyntheticAuthorizedUAT");
    await panel
      .getByRole("button", { name: "Review UAT payment", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm UAT payment", exact: true })
      .click();
    if (removed) {
      await expect(panel.getByText(/The fee policy changed/)).toBeVisible();
      await panel
        .getByRole("button", { name: "Review UAT payment", exact: true })
        .click();
      await expect(
        panel.getByText(
          "Select an available currency and payment operator before reviewing.",
        ),
      ).toBeVisible();
      await expect(
        panel.getByText(/Enter a positive exact amount/),
      ).toHaveCount(0);
      await audit(page, panel);
      await page
        .getByRole("button", {
          name: "Français — Passer l’interface en français",
          exact: true,
        })
        .click();
      await expect(
        panel.getByText(
          "Sélectionnez une devise et un opérateur de paiement disponibles avant de vérifier.",
        ),
      ).toBeVisible();
      await panel.getByLabel("Devise", { exact: true }).selectOption("EUR");
      await panel
        .getByLabel("Opérateur de paiement", { exact: true })
        .selectOption("NEW_OPERATOR");
      await audit(page, panel);
      await panel
        .getByRole("button", { name: "Annuler le paiement", exact: true })
        .click();
      await expect(
        panel.getByRole("button", {
          name: "Ajouter un paiement UAT",
          exact: true,
        }),
      ).toBeFocused();
      expect(posts).toBe(0);
      return;
    }
    await expect(
      panel.getByText("Payments are disabled on this deployment."),
    ).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "Cancel payment", exact: true }),
    ).toBeFocused();
    await audit(page, panel);
    await page
      .getByRole("button", {
        name: "Français — Passer l’interface en français",
        exact: true,
      })
      .click();
    const cancel = panel.getByRole("button", {
      name: "Annuler le paiement",
      exact: true,
    });
    await expect(cancel).toBeVisible();
    await audit(page, panel);
    await cancel.click();
    await expect(cancel).toHaveCount(0);
    await expect(
      panel.getByRole("heading", { name: "Tester un paiement" }),
    ).toBeFocused();
    expect(posts).toBe(0);
  });
}

test("configured customer-paid fees are explicit and accessible before initiation in English and French", async ({
  page,
}) => {
  const { panel, writes } = await open(
    page,
    "admin",
    "sandbox",
    {},
    connection.expires_at,
    { feeMode: "ADD" },
  );
  await panel
    .getByRole("button", { name: "Add UAT payment", exact: true })
    .click();
  await expect(
    panel.getByText(/customer pays the entered amount plus provider fees/),
  ).toBeVisible();
  await panel.getByLabel("Business reference").fill("Synthetic-Fee-Policy");
  await panel
    .getByLabel("Amount (decimal, no grouping)", { exact: true })
    .fill("100");
  await panel
    .getByLabel("Test phone number (not a card number / PAN or PIN)", {
      exact: true,
    })
    .fill("+15555550123");
  await panel.getByLabel("Payment reason").fill("SyntheticAuthorizedUAT");
  await audit(page, panel);
  await panel
    .getByRole("button", { name: "Review UAT payment", exact: true })
    .click();
  await expect(
    page
      .getByRole("dialog")
      .getByText(/customer pays the entered amount plus provider fees/),
  ).toBeVisible();
  await audit(page, page.getByRole("dialog"));
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", {
      name: "Français — Passer l’interface en français",
      exact: true,
    })
    .click();
  await expect(
    panel.getByText(
      /client paie le montant saisi plus les frais du prestataire/,
    ),
  ).toBeVisible();
  await expect(panel.getByLabel("Référence métier")).toHaveValue(
    "Synthetic-Fee-Policy",
  );
  await panel
    .getByRole("button", { name: "Examiner le paiement UAT", exact: true })
    .click();
  await expect(
    page
      .getByRole("dialog")
      .getByText(/client paie le montant saisi plus les frais du prestataire/),
  ).toBeVisible();
  await audit(page, page.getByRole("dialog"));
  expect(writes).toEqual([]);
});

test("UAT payment form, confirmation and merchant labels are accessible in English and French", async ({
  page,
}) => {
  const { panel, writes } = await open(page);
  await expect(panel.getByText("Total recorded payments: 5")).toBeVisible();
  await expect(
    panel.getByRole("button", { name: /Verify status/ }),
  ).toHaveCount(0);
  await expect(
    panel.getByLabel("Candidate provider transaction ID", { exact: true }),
  ).toHaveCount(0);
  await expect(
    panel.getByText(/a callback alone is not proof of payment/),
  ).toBeVisible();
  await audit(page, panel);
  await panel
    .getByRole("button", { name: "Add UAT payment", exact: true })
    .click();
  await expect(panel.getByLabel("Business reference")).toBeFocused();
  await panel.getByLabel("Business reference").fill("Synthetic-Draft");
  await panel
    .getByLabel("Amount (decimal, no grouping)", { exact: true })
    .fill("1.23");
  await panel
    .getByLabel("Test phone number (not a card number / PAN or PIN)", {
      exact: true,
    })
    .fill("+15555550123");
  await panel.getByLabel("Payment reason").fill("SyntheticAuthorizedUAT");
  await expect(
    panel.getByRole("option", { name: "M-Pesa", exact: true }),
  ).toHaveAttribute("value", "DRC_MPESA");
  await expect(
    panel.getByRole("option", { name: "Visa (card not present)", exact: true }),
  ).toHaveAttribute("value", "DRC_VISA_CNP");
  await audit(page, panel);
  const review = panel.getByRole("button", {
    name: "Review UAT payment",
    exact: true,
  });
  await review.click();
  await expect(
    page.getByRole("dialog").getByText(/customer pays only the entered amount/),
  ).toBeVisible();
  await audit(page, page.getByRole("dialog"));
  await page.keyboard.press("Escape");
  await expect(review).toBeFocused();
  await page
    .getByRole("button", {
      name: "Français — Passer l’interface en français",
      exact: true,
    })
    .click();
  await expect(panel.getByLabel("Référence métier")).toHaveValue(
    "Synthetic-Draft",
  );
  await expect(
    panel.getByRole("option", {
      name: "Visa (paiement à distance)",
      exact: true,
    }),
  ).toHaveAttribute("value", "DRC_VISA_CNP");
  await audit(page, panel);
  await panel
    .getByRole("button", { name: "Examiner le paiement UAT", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", {
      name: "Confirmer le paiement UAT et les contrôles automatiques du statut",
    }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("dialog")
      .getByText(/client paie uniquement le montant saisi/),
  ).toBeVisible();
  await audit(page, page.getByRole("dialog"));
  await page.keyboard.press("Escape");
  await panel
    .getByRole("button", { name: "Annuler le paiement", exact: true })
    .click();
  await panel
    .getByLabel("Connexion de paiement UAT", { exact: true })
    .selectOption("d".repeat(32));
  await panel
    .getByRole("button", { name: "Ajouter un paiement UAT", exact: true })
    .click();
  await expect(
    panel.getByRole("option", { name: "Merchant_Authored_Route", exact: true }),
  ).toHaveAttribute("value", "Merchant_Authored_Route");
  await panel
    .getByLabel("Opérateur de paiement", { exact: true })
    .selectOption("DRC_VISA_CNP");
  await expect(
    panel.getByLabel("E-mail de test (facultatif)", { exact: true }),
  ).not.toHaveAttribute("required", "");
  await panel
    .getByLabel("Référence métier", { exact: true })
    .fill("Synthetic-Merchant-Card");
  await panel
    .getByLabel("Montant (décimal, sans séparateur de milliers)", {
      exact: true,
    })
    .fill("1,23");
  await panel
    .getByLabel("Téléphone de test (ni numéro de carte / PAN ni code PIN)", {
      exact: true,
    })
    .fill("+15555550123");
  await panel
    .getByLabel("Motif du paiement", { exact: true })
    .fill("Synthetic merchant test");
  await panel
    .getByRole("button", { name: "Examiner le paiement UAT", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await audit(page, page.getByRole("dialog"));
  await page.keyboard.press("Escape");
  const targets = await panel
    .locator("button:visible, select:visible, input:visible, summary:visible")
    .evaluateAll((elements) =>
      elements.map((element) => ({
        name: element.getAttribute("aria-label") || element.textContent,
        height: element.getBoundingClientRect().height,
      })),
    );
  expect(targets.filter(({ height }) => height < 44)).toEqual([]);
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  const reflow = await panel.evaluate((element) => ({
    width: element.clientWidth,
    scroll: element.scrollWidth,
    overflowing: Array.from(element.querySelectorAll("*"))
      .filter(
        (child) =>
          child.getBoundingClientRect().right >
          element.getBoundingClientRect().right + 1,
      )
      .map((child) => ({
        tag: child.tagName,
        text: child.textContent?.slice(0, 60),
        width: child.getBoundingClientRect().width,
        className: child.className,
      }))
      .slice(0, 15),
  }));
  expect(reflow.scroll, JSON.stringify(reflow)).toBeLessThanOrEqual(
    reflow.width + 1,
  );
  await page.emulateMedia({ forcedColors: "active" });
  await audit(page, panel);
  expect(writes).toEqual([]);
});

test("Production never mounts or loads the Sandbox-only UAT payments panel", async ({
  page,
}) => {
  const { panel, writes, paymentReads } = await open(
    page,
    "admin",
    "production",
  );
  await expect(panel).toHaveCount(0);
  expect(paymentReads).toEqual([]);
  expect(writes).toEqual([]);
});

test("read-only UAT history retains keyboard-accessible technical IDs and provider restrictions", async ({
  page,
}) => {
  const { panel, writes } = await open(page, "viewer");
  await expect(
    panel.getByRole("button", { name: "Add UAT payment", exact: true }),
  ).toBeDisabled();
  await expect(
    panel.getByRole("button", { name: /Verify status/ }),
  ).toHaveCount(0);
  const technical = panel.getByText("Payment technical details", {
    exact: true,
  });
  await technical.focus();
  await page.keyboard.press("Enter");
  await expect(
    panel.getByRole("button", {
      name: "Copy ID · Payment ID · Synthetic-UAT-Order",
      exact: true,
    }),
  ).toBeEnabled();
  await expect(panel.getByText(payment.id, { exact: true })).toBeVisible();
  await expect(
    panel.getByLabel("Candidate provider transaction ID", { exact: true }),
  ).toHaveCount(0);
  await audit(page, panel);
  await page
    .getByRole("button", {
      name: "Français — Passer l’interface en français",
      exact: true,
    })
    .click();
  await audit(page, panel);
  expect(writes).toEqual([]);
});

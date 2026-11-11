import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type {
  ApplicationPromotion,
  ChannelBinding,
  ProductionStatus,
  StudioApplication,
  StudioDraft,
  StudioVersion,
} from "@servinexa/contracts";
import { apiRequest, login } from "./approval-support";

async function accessible(page: Page, selector: string) {
  const result = await new AxeBuilder({ page })
    .include(selector)
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(result.violations).toEqual([]);
}
test("operator-only external approval preserves Sandbox freedom, exact release boundaries, CAS, expiry and revocation", async ({
  page,
  context,
  request,
}, info) => {
  const french = info.project.name === "mobile";
  const now = Math.floor(Date.now() / 1000);
  const readStatus = async () => {
    const response = await apiRequest(
      info,
      request,
      "/platform/tenants/default/production",
      { actor: "operator" },
    );
    expect(response.ok(), await response.text()).toBe(true);
    return response.json() as Promise<ProductionStatus>;
  };
  const original = await readStatus();
  // Every project owns its own API/schema. Establish only this case's precondition.
  if (original.workspace_approval?.state === "approved") {
    const revoke = await apiRequest(
      info,
      request,
      "/platform/tenants/default/workspace-approval",
      {
        actor: "operator",
        data: {
          revision: original.workspace_approval.revision,
          state: "revoked",
          reason: "Owned browser reset",
        },
      },
    );
    expect(revoke.ok(), await revoke.text()).toBe(true);
  }
  const initial = await readStatus();
  expect(initial.workspace_approval_current).toBe(false);
  const sandboxResponse = await apiRequest(info, request, "/studio/apps", {
    data: {
      name: "Approval Sandbox " + info.project.name,
      description: "Owned fixture",
      environment: "sandbox",
    },
  });
  expect(sandboxResponse.status()).toBe(201);
  const sandbox = (await sandboxResponse.json()) as StudioApplication;
  const workflowDocument = {
    definition: JSON.stringify({
      schema_version: "1.1",
      id: "synthetic.approval",
      name: "Owned approval workflow",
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
  const saved = await apiRequest(
    info,
    request,
    `/studio/apps/${sandbox.id}/drafts`,
    {
      data: { ...workflowDocument, title: "Owned Sandbox", base_version: 0 },
    },
  );
  expect(saved.status(), await saved.text()).toBe(201);
  const draft = (await saved.json()) as StudioDraft;
  const published = await apiRequest(
    info,
    request,
    `/studio/apps/${sandbox.id}/drafts/${draft.id}/publish`,
    {
      data: { revision: draft.revision },
    },
  );
  expect(published.ok(), await published.text()).toBe(true);
  const version = (await published.json()) as StudioVersion;
  const preview = await apiRequest(
    info,
    request,
    `/studio/apps/${sandbox.id}/simulations`,
    { data: workflowDocument },
  );
  expect(preview.status()).toBe(201);
  expect((await preview.json()).mode).toBe("mock");
  for (const actor of ["customer", "editor", "viewer", "outsider"] as const) {
    expect(
      (
        await apiRequest(
          info,
          request,
          "/platform/tenants/default/workspace-approval",
          {
            actor,
            data: {
              revision: initial.workspace_approval?.revision ?? 0,
              state: "approved",
              reference: "cannot-self-approve",
              reason: "Must remain operator only",
              expires_at: now + 3600,
            },
          },
        )
      ).status(),
    ).toBe(403);
    expect(
      (
        await apiRequest(
          info,
          request,
          "/platform/tenants/default/production",
          {
            actor,
            data: {
              revision: initial.revision,
              state: "active",
              reason: "Cannot self-release",
            },
          },
        )
      ).status(),
    ).toBe(403);
  }
  expect(
    (
      await apiRequest(info, request, "/platform/tenants/default/production", {
        actor: "outsider",
      })
    ).status(),
  ).toBe(403);
  await login(page, info);
  await expect(page.getByText(sandbox.name, { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create app", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("combobox", { name: "Environment", exact: true })
    .selectOption("production");
  await page
    .getByRole("button", { name: "Production access", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Production access", level: 1 }),
  ).toBeVisible();
  await expect(page.getByLabel("Business name")).toHaveCount(0);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Approve workspace" }),
  ).toHaveCount(0);
  await accessible(page, "#main-content");
  if (french)
    await page
      .getByRole("button", {
        name: "Français — Passer l’interface en français",
      })
      .click();
  const operator = await context.newPage();
  operator.on("dialog", async (dialog) => dialog.accept());
  await login(operator, info, "operator");
  await operator
    .getByRole("button", {
      name: /Review Approval browser|Examiner Approval browser/,
    })
    .click();
  const labels = () => ({
    reference: french
      ? "Référence de vérification externe"
      : "External verification reference",
    reason: french ? "Motif de la décision" : "Decision reason",
    expiry: french ? "Expiration de l’approbation" : "Approval expiry",
    approve: french ? "Approuver l’espace" : "Approve workspace",
    refresh: french ? "Actualiser l’approbation" : "Refresh approval",
    region: french
      ? "Approbation Production de l’espace"
      : "Workspace Production approval",
  });
  const reference = "external-case-" + info.project.name;
  const reason = "Owned external decision; not provider verification";
  const expiry = new Date(Date.now() + 3600000);
  const localExpiry = new Date(
    expiry.getTime() - expiry.getTimezoneOffset() * 60000,
  )
    .toISOString()
    .slice(0, 16);
  await operator
    .getByLabel(labels().reference, { exact: true })
    .fill(reference);
  await operator
    .getByRole("textbox", { name: labels().reason, exact: true })
    .fill(reason);
  await operator.getByLabel(labels().expiry, { exact: true }).fill(localExpiry);
  // Shared language changes must not rewrite a pending decision.
  const alternate = french
    ? "English — Switch interface to English"
    : "Français — Passer l’interface en français";
  const originalLanguage = french
    ? "Français — Passer l’interface en français"
    : "English — Switch interface to English";
  await operator.getByRole("button", { name: alternate }).click();
  await operator.getByRole("button", { name: originalLanguage }).click();
  await expect(
    operator.getByLabel(labels().reference, { exact: true }),
  ).toHaveValue(reference);
  await expect(
    operator.getByRole("textbox", { name: labels().reason, exact: true }),
  ).toHaveValue(reason);
  const competing = await apiRequest(
    info,
    request,
    "/platform/tenants/default/workspace-approval",
    {
      actor: "operator",
      data: {
        revision: initial.workspace_approval?.revision ?? 0,
        state: "approved",
        reference: "parallel-external-case",
        reason: "Owned competing operator decision",
        expires_at: now + 3600,
      },
    },
  );
  expect(competing.ok(), await competing.text()).toBe(true);
  await operator
    .getByRole("button", { name: labels().approve, exact: true })
    .click();
  await expect(
    operator.getByRole("alert").filter({
      hasText: french
        ? "L’approbation de l’espace a changé."
        : "Workspace approval changed.",
    }),
  ).toContainText(
    french
      ? "L’approbation de l’espace a changé."
      : "Workspace approval changed.",
  );
  await operator
    .getByRole("button", { name: labels().refresh, exact: true })
    .click();
  await expect(
    operator.getByText("parallel-external-case", { exact: true }),
  ).toBeVisible();
  await expect(
    operator.getByLabel(labels().reference, { exact: true }),
  ).toHaveValue(reference);
  await operator
    .getByRole("button", { name: labels().approve, exact: true })
    .click();
  await expect(
    operator.getByText(reference, { exact: true }).first(),
  ).toBeVisible();
  const approved = await readStatus();
  const identity = await apiRequest(info, request, "/platform/me", {
    actor: "operator",
  });
  expect(approved.workspace_approval).toMatchObject({
    reference,
    approved_by: (await identity.json()).actor_id,
    state: "approved",
  });
  expect(approved.workspace_approval!.approved_at).toBeGreaterThanOrEqual(now);
  expect(approved.workspace_approval_current).toBe(true);
  expect(approved.production_allowed).toBe(false);
  expect(approved.grants).toEqual([]);
  await page
    .getByRole("button", {
      name: french ? "Actualiser l’approbation" : "Refresh approval",
    })
    .click();
  await expect(
    page.getByText(french ? "Espace approuvé" : "Workspace approved", {
      exact: true,
    }),
  ).toBeVisible();
  const promoted = await apiRequest(
    info,
    request,
    `/studio/apps/${sandbox.id}/promotions`,
    {
      data: {
        version_id: version.id,
        reason: "Owned preparation, not a live release",
      },
    },
  );
  expect(promoted.ok(), await promoted.text()).toBe(true);
  const promotion = (await promoted.json()) as ApplicationPromotion;
  const release = await apiRequest(
    info,
    request,
    `/studio/apps/${promotion.application.id}/drafts/${promotion.draft.id}/publish`,
    {
      data: { revision: promotion.draft.revision },
    },
  );
  expect(release.ok(), await release.text()).toBe(true);
  const productionVersion = (await release.json()) as StudioVersion;
  const bound = await apiRequest(
    info,
    request,
    `/connect/apps/${promotion.application.id}/channel-bindings`,
    {
      data: {
        channel: "web_chat",
        version_id: productionVersion.id,
        name: "Owned exact release",
      },
    },
  );
  expect(bound.ok(), await bound.text()).toBe(true);
  const binding = (await bound.json()) as ChannelBinding;
  expect(
    (
      await apiRequest(info, request, "/channels/web-chat/conversations", {
        data: {
          binding_id: binding.id,
          client_id: "not-an-operator-release",
          locale: "en",
        },
      })
    ).status(),
  ).toBe(403);
  await operator
    .getByRole("button", {
      name: french
        ? "Actualiser l’état de production"
        : "Refresh production status",
    })
    .click();
  await expect(
    operator.getByRole("combobox", {
      name: french
        ? "Publication Web Chat de production"
        : "Published production Web Chat",
    }),
  ).toContainText("Owned exact release");
  const expiring = await apiRequest(
    info,
    request,
    "/platform/tenants/default/workspace-approval",
    {
      actor: "operator",
      data: {
        revision: approved.workspace_approval!.revision,
        state: "approved",
        reference: "short-lived-external-case",
        reason: "Owned expiry proof",
        expires_at: Date.now() / 1000 + 1,
      },
    },
  );
  expect(expiring.ok(), await expiring.text()).toBe(true);
  await page.waitForTimeout(1200);
  await page
    .getByRole("button", {
      name: french ? "Actualiser l’approbation" : "Refresh approval",
    })
    .click();
  await expect(
    page.getByText(
      french ? "Approbation de l’espace expirée" : "Workspace approval expired",
      { exact: true },
    ),
  ).toBeVisible();
  await operator
    .getByRole("button", { name: labels().refresh, exact: true })
    .click();
  await operator
    .getByRole("textbox", { name: labels().reason, exact: true })
    .fill("External approval withdrawn");
  await operator
    .getByRole("button", {
      name: french
        ? "Révoquer l’approbation de l’espace"
        : "Revoke workspace approval",
    })
    .click();
  await expect(
    operator.getByText(
      french
        ? "Approbation de l’espace révoquée"
        : "Workspace approval revoked",
      { exact: true },
    ),
  ).toBeVisible();
  const revoked = await readStatus();
  expect(revoked.workspace_approval_current).toBe(false);
  expect(revoked.workspace_approval!.reference).toBe(
    "short-lived-external-case",
  );
  expect(
    revoked.workspace_approval_events?.some(
      (event) =>
        event.approval.state === "revoked" &&
        event.reason === "External approval withdrawn",
    ),
  ).toBe(true);
  const region = operator.getByRole("region", {
    name: labels().region,
    exact: true,
  });
  await page
    .getByRole("button", {
      name: french ? "Actualiser l’approbation" : "Refresh approval",
    })
    .click();
  await expect(
    page.getByText(
      french
        ? "Approbation de l’espace révoquée"
        : "Workspace approval revoked",
      { exact: true },
    ),
  ).toBeVisible();
  await accessible(
    operator,
    french
      ? '[aria-label="Approbation Production de l’espace"]'
      : '[aria-label="Workspace Production approval"]',
  );
  await expect(region).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await page
    .getByRole("heading", {
      name: french ? "Accès à la production" : "Production access",
      level: 1,
    })
    .click();
  await region.getByRole("heading", { level: 2 }).click();
  expect(
    await operator.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath("developer-external-approval.png"),
    fullPage: true,
  });
  await region.screenshot({
    path: info.outputPath("operator-external-approval.png"),
  });
});

import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type {
  BillingStatus,
  CommercialActivation,
  CommercialOffer,
  CommercialOfferRequest,
  CommercialOnboardingStatus,
  CommercialProfile,
  ProductionStatus,
} from "@servinexa/contracts";
import { apiRequest, fixtureFor, login } from "./approval-support";

test("persisted operator offer → scoped Developer acceptance → commercial activation/suspension, without technical release", async ({
  page,
  browser,
  request,
}, info) => {
  const fixture = fixtureFor(info);
  const french = info.project.name === "mobile";
  const l = (en: string, fr: string) => (french ? fr : en);
  const root = `/commercial/tenants/${fixture.tenant}`;
  const contextOptions = { viewport: page.viewportSize() };
  const developerContext = await browser.newContext(contextOptions);
  const viewerContext = await browser.newContext(contextOptions);
  const developer = await developerContext.newPage();
  const viewer = await viewerContext.newPage();
  const language = async (target: Page) => {
    if (french)
      await target
        .getByRole("button", {
          name: "Français — Passer l’interface en français",
          exact: true,
        })
        .click();
  };
  const openOffers = async (target: Page) => {
    const summary = target
      .locator("summary")
      .filter({ hasText: l("Billing & usage", "Facturation et consommation") });
    if (await summary.count()) await summary.click();
    else {
      const navigation = target.getByRole("button", {
        name: l("Open navigation", "Ouvrir la navigation"),
        exact: true,
      });
      if (await navigation.isVisible()) await navigation.click();
      await target
        .getByRole("button", {
          name: l("Billing & usage", "Facturation et consommation"),
          exact: true,
        })
        .click();
    }
    return target.getByRole("region", {
      name: l("Workspace commercial offers", "Offres commerciales de l’espace"),
      exact: true,
    });
  };
  page.on("dialog", (dialog) => void dialog.accept());
  try {
    await login(page, info, "operator");
    await language(page);
    await page
      .getByRole("article")
      .filter({
        has: page
          .locator("code")
          .filter({ hasText: new RegExp(`^${fixture.tenant}$`) }),
      })
      .getByRole("button")
      .click();
    const commercial = page.getByRole("region", {
      name: l("Commercial onboarding", "Configuration commerciale"),
      exact: true,
    });
    await expect(
      commercial.getByRole("button", {
        name: l(
          "Refresh commercial setup",
          "Actualiser la configuration commerciale",
        ),
      }),
    ).toBeVisible();
    await commercial
      .locator("summary")
      .filter({
        hasText: l(
          "Workspace billing identity and terms",
          "Identité de facturation et conditions de l’espace",
        ),
      })
      .click();
    for (const [label, value] of [
      [
        l("Legal billing name", "Raison sociale de facturation"),
        `Synthetic commercial ${info.project.name}`,
      ],
      [
        l("Billing address", "Adresse de facturation"),
        "Synthetic owned fixture address",
      ],
      [
        l("Billing jurisdiction", "Juridiction de facturation"),
        "Synthetic configurable jurisdiction",
      ],
      [l("ISO currency code", "Code devise ISO"), "JPY"],
      [
        l(
          "Agreed tax treatment (no automatic tax calculation)",
          "Traitement fiscal convenu (aucun calcul automatique)",
        ),
        "Synthetic explicit treatment; not an actual tax assessment",
      ],
      [
        l(
          "Agreed invoice payment terms",
          "Conditions de paiement des factures convenues",
        ),
        "Synthetic negotiated invoice-first terms",
      ],
      [
        l(
          "Contract references, comma-separated (no URLs)",
          "Références contractuelles séparées par des virgules (sans URL)",
        ),
        "synthetic-commercial-agreement-v1",
      ],
      [
        l(
          "Private source reference (no URLs)",
          "Référence de source privée (sans URL)",
        ),
        "synthetic-server-only-source",
      ],
      [
        l(
          "Private business note (never credentials)",
          "Note commerciale privée (jamais d’identifiants)",
        ),
        "Synthetic server-only commercial business metadata",
      ],
    ])
      await commercial
        .getByRole("textbox", { name: label!, exact: true })
        .fill(value!);
    await commercial
      .getByLabel(l("Runtime placement", "Emplacement Runtime"), {
        exact: true,
      })
      .selectOption("managed_gcp");
    const savedResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(root + "/profile") &&
        response.request().method() === "POST",
    );
    await commercial
      .getByRole("button", {
        name: l(
          "Save new configuration revision",
          "Enregistrer une nouvelle révision",
        ),
        exact: true,
      })
      .click();
    const saved = await savedResponse;
    expect(saved.status()).toBe(200);
    const profile = (await saved.json()) as CommercialProfile;
    expect(profile.currency).toBe("JPY");
    expect(profile.minor_unit_exponent).toBe(0);
    expect(JSON.stringify(profile)).not.toContain("server-only");
    await expect(
      commercial.getByText(
        "Synthetic server-only commercial business metadata",
        { exact: true },
      ),
    ).toHaveCount(0);
    await commercial
      .locator("summary")
      .filter({
        hasText: l(
          "Prepare a new immutable offer",
          "Préparer une nouvelle offre immuable",
        ),
      })
      .click();
    for (const [label, value] of [
      [
        l(
          "Subscription per period (minor units)",
          "Abonnement par période (unités mineures)",
        ),
        "9007199254740993",
      ],
      [l("Included conversations", "Conversations incluses"), "10"],
      [
        l(
          "Usage rate numerator (minor units)",
          "Numérateur du tarif d’utilisation (unités mineures)",
        ),
        "1",
      ],
      [
        l(
          "Rate denominator (conversations)",
          "Dénominateur du tarif (conversations)",
        ),
        "1000",
      ],
      [
        l(
          "Overage cap per period (minor units)",
          "Plafond de dépassement par période (unités mineures)",
        ),
        "0",
      ],
      [
        l("Commercial terms", "Conditions commerciales"),
        `Synthetic immutable offer terms ${info.project.name}; not an actual tariff`,
      ],
    ])
      await commercial
        .getByRole("textbox", { name: label!, exact: true })
        .fill(value!);
    await commercial
      .getByLabel(l("Overage permission", "Autorisation de dépassement"), {
        exact: true,
      })
      .selectOption("disabled");
    await commercial
      .getByLabel(l("Subscription payer", "Payeur de l’abonnement"), {
        exact: true,
      })
      .selectOption("customer");
    await commercial
      .getByLabel(l("Usage payer", "Payeur de l’utilisation"), { exact: true })
      .selectOption("customer");
    await commercial
      .getByLabel(
        l("Provider fee ownership", "Prise en charge des frais fournisseur"),
        { exact: true },
      )
      .selectOption("customer_direct");
    const offerResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(root + "/offers") &&
        response.request().method() === "POST",
    );
    await commercial
      .getByRole("button", {
        name: l(
          "Publish offer for customer review",
          "Publier l’offre pour examen client",
        ),
        exact: true,
      })
      .click();
    const published = await offerResponse;
    expect(published.status()).toBe(200);
    const offer = (await published.json()) as CommercialOffer;
    const original = published
      .request()
      .postDataJSON() as CommercialOfferRequest;
    expect(offer.plan.subscription_minor).toBe("9007199254740993");
    expect(offer.profile.revision).toBe(profile.revision);
    const status = await apiRequest(
      info,
      request,
      `/platform/tenants/${fixture.tenant}/production`,
      { actor: "operator" },
    );
    expect(status.status()).toBe(200);
    const current = (await status.json()) as ProductionStatus;
    const now = Math.floor(Date.now() / 1000);
    const approval = await apiRequest(
      info,
      request,
      `/platform/tenants/${fixture.tenant}/workspace-approval`,
      {
        actor: "operator",
        data: {
          revision: current.workspace_approval?.revision ?? 0,
          state: "approved",
          reference: "synthetic-commercial-workspace-approval",
          reason:
            "Synthetic external approval solely for owned commercial qualification",
          expires_at: now + 86400,
        },
      },
    );
    expect(approval.status()).toBe(200);
    const unaccepted = await apiRequest(info, request, root + "/activations", {
      actor: "operator",
      data: {
        id: "synthetic-before-acceptance",
        revision: 2,
        offer_id: offer.id,
        state: "active",
        starts_at: now - 60,
        ends_at: now + 3600,
        reason: "Synthetic rejected attempt",
      },
    });
    expect(unaccepted.status()).toBe(409);
    expect(await unaccepted.json()).toEqual({
      error: "COMMERCIAL_ACCEPTANCE_REQUIRED",
    });
    for (const actor of ["operator", "viewer", "editor", "outsider"] as const) {
      expect(
        (
          await apiRequest(info, request, root + "/acceptances", {
            actor,
            data: { revision: 2, offer_id: offer.id },
          })
        ).status(),
      ).toBe(403);
    }
    expect(
      (
        await apiRequest(info, request, root + "/profile", { data: original })
      ).status(),
    ).toBe(403);
    expect(
      (await apiRequest(info, request, root, { actor: "outsider" })).status(),
    ).toBe(403);
    await login(viewer, info, "viewer");
    await language(viewer);
    const readonly = await openOffers(viewer);
    await expect(
      readonly.getByRole("button", {
        name: l(
          "Accept this exact offer version",
          "Accepter cette version exacte de l’offre",
        ),
        exact: true,
      }),
    ).toBeDisabled();
    await login(developer, info, "customer");
    await language(developer);
    let review = await openOffers(developer);
    await expect(
      review.getByText(offer.plan.terms, { exact: true }),
    ).toBeVisible();
    await expect(review).toContainText(/9.007.199.254.740.993 JPY/);
    await review
      .locator("summary")
      .filter({
        hasText: l(
          "Exact version and contract references",
          "Version exacte et références contractuelles",
        ),
      })
      .click();
    await expect(review.getByText(offer.id, { exact: true })).toBeVisible();
    await expect(
      review.getByText("synthetic-commercial-agreement-v1", { exact: true }),
    ).toBeVisible();
    const acceptedResponse = developer.waitForResponse(
      (response) =>
        response.url().endsWith(root + "/acceptances") &&
        response.request().method() === "POST",
    );
    await review
      .getByRole("button", {
        name: l(
          "Accept this exact offer version",
          "Accepter cette version exacte de l’offre",
        ),
        exact: true,
      })
      .click();
    expect((await acceptedResponse).status()).toBe(200);
    await expect(
      review.getByRole("status").filter({ hasText: /^(Accepted|Acceptée) —/ }),
    ).toBeVisible();
    await developer.reload();
    await login(developer, info, "customer");
    await language(developer);
    review = await openOffers(developer);
    await expect(
      review.getByRole("status").filter({ hasText: /^(Accepted|Acceptée) —/ }),
    ).toBeVisible();
    const persistedResponse = await apiRequest(info, request, root);
    expect(persistedResponse.status()).toBe(200);
    const persisted =
      (await persistedResponse.json()) as CommercialOnboardingStatus;
    expect(persisted.offers[0]?.offer.id).toBe(offer.id);
    expect(persisted.offers[0]?.acceptance?.offer_id).toBe(offer.id);
    expect(JSON.stringify(persisted)).not.toContain("server-only");
    const acceptedAgain = await apiRequest(
      info,
      request,
      root + "/acceptances",
      {
        data: { revision: 2, offer_id: offer.id },
      },
    );
    expect(acceptedAgain.status()).toBe(200);
    expect(await acceptedAgain.json()).toEqual(persisted.offers[0]!.acceptance);
    const mutated = await apiRequest(info, request, root + "/offers", {
      actor: "operator",
      data: {
        ...original,
        plan: { ...original.plan, subscription_minor: "1" },
      },
    });
    expect(mutated.status()).toBe(409);
    expect(await mutated.json()).toEqual({
      error: "COMMERCIAL_OFFER_IMMUTABLE",
    });
    await commercial
      .getByRole("button", {
        name: l(
          "Refresh commercial setup",
          "Actualiser la configuration commerciale",
        ),
        exact: true,
      })
      .click();
    await expect(
      commercial.getByRole("button", {
        name: l(
          "Activate accepted commercial offer",
          "Activer l’offre commerciale acceptée",
        ),
        exact: true,
      }),
    ).toBeVisible();
    const dates = await page.evaluate(() => {
      const format = (milliseconds: number) => {
        const date = new Date(milliseconds);
        return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
          .toISOString()
          .slice(0, 16);
      };
      return {
        starts: format(Date.now() - 60000),
        ends: format(Date.now() + 3600000),
      };
    });
    await commercial
      .getByLabel(l("Period start", "Début de période"), { exact: true })
      .fill(dates.starts);
    await commercial
      .getByLabel(l("Period end", "Fin de période"), { exact: true })
      .fill(dates.ends);
    await commercial
      .getByRole("textbox", {
        name: l(
          "Activation / suspension reason",
          "Motif d’activation / suspension",
        ),
        exact: true,
      })
      .fill("Synthetic operator commercial activation");
    const activeResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(root + "/activations") &&
        response.request().method() === "POST",
    );
    await commercial
      .getByRole("button", {
        name: l(
          "Activate accepted commercial offer",
          "Activer l’offre commerciale acceptée",
        ),
        exact: true,
      })
      .click();
    const active = await activeResponse;
    expect(active.status()).toBe(200);
    const activation = (await active.json()) as CommercialActivation;
    expect(activation.phase).toBe("completed");
    expect(activation.state).toBe("active");
    const billing = await apiRequest(
      info,
      request,
      `/billing/tenants/${fixture.tenant}`,
    );
    expect(((await billing.json()) as BillingStatus).production_allowed).toBe(
      true,
    );
    const technical = await apiRequest(
      info,
      request,
      `/platform/tenants/${fixture.tenant}/production`,
      { actor: "operator" },
    );
    expect(
      ((await technical.json()) as ProductionStatus).production_allowed,
    ).toBe(false);
    await commercial
      .getByRole("textbox", {
        name: l(
          "Activation / suspension reason",
          "Motif d’activation / suspension",
        ),
        exact: true,
      })
      .fill("Synthetic operator commercial suspension");
    const suspendedResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(root + "/activations") &&
        response.request().method() === "POST",
    );
    await commercial
      .getByRole("button", {
        name: l(
          "Suspend commercial entitlement",
          "Suspendre le droit commercial",
        ),
        exact: true,
      })
      .click();
    const suspended = await suspendedResponse;
    expect(suspended.status()).toBe(200);
    const suspension = (await suspended.json()) as CommercialActivation;
    expect(suspension.state).toBe("suspended");
    expect(suspension.period.id).toBe(activation.period.id);
    const repeated = await apiRequest(info, request, root + "/activations", {
      actor: "operator",
      data: active.request().postDataJSON() as object,
    });
    expect(repeated.status()).toBe(200);
    expect(await repeated.json()).toEqual(activation);
    const suspendedBilling = await apiRequest(
      info,
      request,
      `/billing/tenants/${fixture.tenant}`,
    );
    expect(await suspendedBilling.json()).toMatchObject({
      production_allowed: false,
      blocker: "BILLING_SUSPENDED",
    });
    await expect(commercial).toContainText(l("Suspended", "Suspendu"));
    for (const [target, name] of [
      [page, l("Commercial onboarding", "Configuration commerciale")],
      [
        developer,
        l("Workspace commercial offers", "Offres commerciales de l’espace"),
      ],
    ] as const) {
      const region = target.getByRole("region", { name, exact: true });
      expect(
        await region.evaluate(
          (element) => element.scrollWidth <= element.clientWidth + 1,
        ),
      ).toBe(true);
      const accessibility = await new AxeBuilder({ page: target })
        .include(`section[aria-label="${name}"]`)
        .analyze();
      expect(accessibility.violations).toEqual([]);
      await region.screenshot({
        path: info.outputPath(
          target === page
            ? "commercial-operator.png"
            : "commercial-developer.png",
        ),
      });
    }
  } finally {
    await viewerContext.close();
    await developerContext.close();
  }
});

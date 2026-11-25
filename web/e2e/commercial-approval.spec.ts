import { expect, test, type Page, type Locator } from "@playwright/test";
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
import { commercialBrowserInvoiceBasis } from "../../tests/http/billing-invoice-fixture";

test("persisted operator offer → scoped Developer acceptance → commercial activation/suspension, without technical release", async ({
  page,
  browser,
  request,
}, info) => {
  test.setTimeout(180000);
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
  const prepareFinancial = async () => {
    const root = `/billing/tenants/${fixture.tenant}`;
    for (const [path, data] of [
      [
        "/plans",
        {
          id: "synthetic-financial-plan",
          version: "1",
          currency: "JPY",
          minor_unit_exponent: 0,
          subscription_minor: "2",
          usage_unit_minor: "0",
          usage_metric: "conversation",
          included_usage_quantity: "10",
          overage_enabled: false,
          overage_spend_cap_minor: "0",
          unit_divisor: "1",
          subscription_owner: "customer",
          usage_owner: "customer",
          provider_fee_policy: "included_in_subscription",
          terms: "Synthetic owned financial plan, not a commercial rate",
          tax_terms: "Synthetic zero assessed tax",
        },
      ],
      [
        "/entitlements",
        {
          id: "synthetic-financial-grant",
          revision: 0,
          period: {
            id: "synthetic-financial-period",
            plan_id: "synthetic-financial-plan",
            starts_at: 100,
            ends_at: 200,
          },
          state: "suspended",
          reason:
            "Synthetic historical financial fixture, not a production entitlement",
        },
      ],
    ] as const) {
      const response = await apiRequest(info, request, root + path, {
        actor: "operator",
        data,
      });
      expect(response.status(), await response.text()).toBe(200);
    }
  };
  const financialJourney = async () => {
    const fixture = fixtureFor(info);
    const french = info.project.name === "mobile";
    const l = (en: string, fr: string) => (french ? fr : en);
    const root = `/billing/tenants/${fixture.tenant}`;
    const write = async (path: string, data: object) => {
      const response = await apiRequest(info, request, path, {
        actor: "operator",
        data,
      });
      expect(response.status(), await response.text()).toBe(200);
      return response.json();
    };
    await write(root + "/invoices", {
      id: "synthetic-financial-invoice",
      period_id: "synthetic-financial-period",
      payer: "customer",
      include_subscription: true,
      usage_ids: [],
      reason: "Synthetic owned financial draft",
    });
    await write(root + "/invoice-bases", commercialBrowserInvoiceBasis());
    await write(root + "/invoice-snapshots", {
      id: "synthetic-financial-snapshot",
      invoice_id: "synthetic-financial-invoice",
      basis_id: "synthetic-financial-basis",
    });
    await login(page, info, "operator");
    if (french)
      await page
        .getByRole("button", {
          name: "Français — Passer l’interface en français",
          exact: true,
        })
        .click();
    await page
      .getByRole("article")
      .filter({
        has: page
          .locator("code")
          .filter({ hasText: new RegExp(`^${fixture.tenant}$`) }),
      })
      .getByRole("button")
      .click();
    const settlement = page.getByRole("region", {
      name: l("Customer invoice settlement", "Règlement des factures client"),
      exact: true,
    });
    const record = async (
      region: Locator,
      base: string,
      operation: number,
      path: string,
      fields: [string, string][],
    ) => {
      await region
        .getByLabel(l("Financial operation", "Opération financière"), {
          exact: true,
        })
        .selectOption(String(operation));
      for (const [label, value] of fields)
        await region.getByLabel(label, { exact: true }).fill(value);
      const response = page.waitForResponse(
        (result) =>
          result.url().endsWith(base + "/" + path) &&
          result.request().method() === "POST",
      );
      await region
        .getByRole("button", {
          name: l(
            "Record approved evidence",
            "Enregistrer la preuve approuvée",
          ),
          exact: true,
        })
        .click();
      const result = await response;
      expect(result.status(), await result.text()).toBe(200);
      const saved = await result.json();
      await expect(
        region.getByRole("status").filter({ hasText: saved.id }),
      ).toBeVisible();
      return saved;
    };
    const approved: [string, string] = [
      l("Approval reference", "Référence d’approbation"),
      "synthetic-browser-finance-approval",
    ];
    const evidence: [string, string] = [
      l(
        "Evidence reference (not a URL or credential)",
        "Référence de preuve (pas d’URL ni d’identifiant secret)",
      ),
      "synthetic-browser-finance-evidence",
    ];
    const amount: [string, string] = [
      l("Amount (minor units)", "Montant (unités mineures)"),
      "1",
    ];
    const account: [string, string] = [
      l(
        "Approved ledger account reference (not bank details)",
        "Référence du compte comptable approuvé (pas de coordonnées bancaires)",
      ),
      "synthetic-browser-account",
    ];
    const reference = l(
      "External transaction / statement reference",
      "Référence externe de transaction / relevé",
    );
    const legal = l(
      "Externally approved legal document number",
      "Numéro légal du document approuvé à l’extérieur",
    );
    const issue = await record(settlement, root, 0, "invoice-issues", [
      [
        l(
          "Assessed draft snapshot record ID",
          "ID du projet de facture évalué",
        ),
        "synthetic-financial-snapshot",
      ],
      [
        l("Approved issuer reference", "Référence approuvée de l’émetteur"),
        "synthetic-browser-issuer",
      ],
      [legal, `SYNTHETIC-${info.project.name}-INVOICE`],
      [
        l("Issue date (local time)", "Date d’émission (heure locale)"),
        "2020-01-01T12:00",
      ],
      [
        l("Due date (local time)", "Échéance (heure locale)"),
        "2020-01-02T12:00",
      ],
      approved,
    ]);
    const incoming = await record(settlement, root, 1, "payments", [
      account,
      [reference, `SYNTHETIC-${info.project.name}-PAYMENT`],
      [l("Currency (ISO code)", "Devise (code ISO)"), "JPY"],
      [amount[0], "2"],
      [
        l("Received date (local time)", "Date de réception (heure locale)"),
        "2020-01-01T12:00",
      ],
      evidence,
    ]);
    const invoiceRef: [string, string] = [
      l("Issued invoice record ID", "ID de la facture émise"),
      issue.id,
    ];
    const paymentRef: [string, string] = [
      l("Incoming payment record ID", "ID du paiement reçu"),
      incoming.id,
    ];
    await record(settlement, root, 2, "payment-allocations", [
      paymentRef,
      invoiceRef,
      amount,
      approved,
    ]);
    expect(
      (
        await record(settlement, root, 6, "reconciliations", [
          invoiceRef,
          evidence,
          approved,
        ])
      ).data.status,
    ).toBe("open");
    const rest = await record(settlement, root, 2, "payment-allocations", [
      paymentRef,
      invoiceRef,
      amount,
      approved,
    ]);
    expect(
      (
        await record(settlement, root, 6, "reconciliations", [
          invoiceRef,
          evidence,
          [approved[0], "synthetic-browser-second-review"],
        ])
      ).data.status,
    ).toBe("matched");
    await record(settlement, root, 4, "credit-notes", [
      invoiceRef,
      [legal, `SYNTHETIC-${info.project.name}-CREDIT`],
      amount,
      [l("Reason", "Motif"), "Synthetic approved credit"],
      approved,
      [
        l("Issue date (local time)", "Date d’émission (heure locale)"),
        "2020-01-01T12:00",
      ],
    ]);
    await record(settlement, root, 3, "allocation-reversals", [
      [l("Allocation record ID", "ID de l’affectation"), rest.id],
      [l("Reason", "Motif"), "Synthetic release for external refund"],
      approved,
    ]);
    await record(settlement, root, 5, "payment-refunds", [
      paymentRef,
      account,
      [reference, `SYNTHETIC-${info.project.name}-REFUND`],
      amount,
      [
        l("Refund date (local time)", "Date du remboursement (heure locale)"),
        "2020-01-01T12:00",
      ],
      evidence,
    ]);
    expect(
      (
        await record(settlement, root, 6, "reconciliations", [
          invoiceRef,
          evidence,
          [approved[0], "synthetic-browser-final-review"],
        ])
      ).data.status,
    ).toBe("matched");
    const creation = await apiRequest(info, request, "/studio/apps", {
      data: {
        name: "Synthetic operator receipt attribution",
        description: "",
        environment: "sandbox",
      },
    });
    expect(creation.status()).toBe(201);
    const application = await creation.json();
    const carrier = `synthetic-finance-${info.project.name}`;
    await page
      .getByLabel(
        l(
          "Provider operator identifier",
          "Identifiant de l’opérateur fournisseur",
        ),
        { exact: true },
      )
      .fill(carrier);
    await page
      .getByRole("button", {
        name: l("Open operator ledger", "Ouvrir le registre opérateur"),
        exact: true,
      })
      .click();
    const costs = page.getByRole("region", {
      name: l("Operator expense ledger", "Registre des dépenses opérateur"),
      exact: true,
    });
    const costRoot = `/billing/operators/${carrier}`;
    const tariff = await record(costs, costRoot, 0, "tariffs", [
      [
        l("Operator agreement reference", "Référence de l’accord opérateur"),
        "synthetic-browser-wholesale",
      ],
      [l("Currency (ISO code)", "Devise (code ISO)"), "USD"],
      [
        l("Effective date (local time)", "Date d’effet (heure locale)"),
        "1970-01-01T00:00",
      ],
      [
        l("Expiry date (local time)", "Date d’expiration (heure locale)"),
        "1970-01-01T00:10",
      ],
      [
        l(
          "Fixed fee per operator period (minor units)",
          "Frais fixes par période opérateur (unités mineures)",
        ),
        "25",
      ],
      [l("Included operator units", "Unités opérateur incluses"), "0"],
      [
        l(
          "Rate denominator (operator units)",
          "Dénominateur du tarif (unités opérateur)",
        ),
        "1",
      ],
      [
        l(
          "Rate numerator (minor units)",
          "Numérateur du tarif (unités mineures)",
        ) + " 1",
        "7",
      ],
      approved,
      [
        l("Approved agreement terms", "Conditions approuvées de l’accord"),
        "Synthetic independent operator rate, not a customer price",
      ],
    ]);
    const period = await record(costs, costRoot, 1, "periods", [
      [l("Wholesale tariff record ID", "ID du tarif de gros"), tariff.id],
      [
        l("Period start (local time)", "Début de période (heure locale)"),
        "1970-01-01T00:01",
      ],
      [
        l("Period end (local time)", "Fin de période (heure locale)"),
        "1970-01-01T00:03",
      ],
      approved,
    ]);
    const periodRef: [string, string] = [
      l(
        "Operator cost period record ID",
        "ID de la période de coûts opérateur",
      ),
      period.id,
    ];
    await costs
      .getByLabel(l("Financial operation", "Opération financière"), {
        exact: true,
      })
      .selectOption("2");
    await costs
      .getByLabel(l("Financial service tier", "Niveau de service financier"), {
        exact: true,
      })
      .selectOption("trial");
    await record(costs, costRoot, 2, "usage", [
      periodRef,
      [
        l(
          "Unique provider receipt reference",
          "Référence unique du reçu fournisseur",
        ),
        "synthetic-browser-provider-receipt",
      ],
      [l("Attributed workspace ID", "ID de l’espace attribué"), fixture.tenant],
      [
        l("Attributed application ID", "ID de l’application attribuée"),
        application.id,
      ],
      [l("Operator units", "Unités opérateur"), "2"],
      [
        l("Usage date (local time)", "Date de l’usage (heure locale)"),
        "1970-01-01T00:02",
      ],
      evidence,
    ]);
    const closed = await record(costs, costRoot, 3, "cost-snapshots", [
      periodRef,
    ]);
    expect(closed.data).toMatchObject({
      subtotal_minor: "39",
      trial_quantity: "2",
      liability: "servinexa",
    });
    const statement = await record(costs, costRoot, 4, "statements", [
      periodRef,
      [reference, "SYNTHETIC-PROVIDER-STATEMENT"],
      [l("Currency (ISO code)", "Devise (code ISO)"), "USD"],
      [l("Statement operator units", "Unités du relevé opérateur"), "2"],
      [
        l(
          "Statement subtotal (minor units)",
          "Sous-total du relevé (unités mineures)",
        ),
        "41",
      ],
      [
        l("Operator tax (minor units)", "Taxe opérateur (unités mineures)"),
        "3",
      ],
      [
        l("Statement total (minor units)", "Total du relevé (unités mineures)"),
        "44",
      ],
      [
        l(
          "Statement issue date (local time)",
          "Date d’émission du relevé (heure locale)",
        ),
        "2020-01-01T12:00",
      ],
      evidence,
    ]);
    expect(
      (
        await record(costs, costRoot, 5, "reconciliations", [
          [
            l(
              "Closed cost snapshot record ID",
              "ID du relevé de coûts clôturé",
            ),
            closed.id,
          ],
          [
            l("Operator statement record ID", "ID du relevé opérateur"),
            statement.id,
          ],
          evidence,
          approved,
          [
            l(
              "Exact signed approved variance (optional; minor units)",
              "Écart signé exact approuvé (facultatif ; unités mineures)",
            ),
            "2",
          ],
          [
            l(
              "Variance approval reason (required for approval)",
              "Motif d’approbation de l’écart (requis pour l’approbation)",
            ),
            "Synthetic approved provider variance",
          ],
        ])
      ).data.status,
    ).toBe("variance_approved");
    await record(costs, costRoot, 6, "payments", [
      [
        l("Operator statement record ID", "ID du relevé opérateur"),
        statement.id,
      ],
      account,
      [reference, "SYNTHETIC-PROVIDER-PAYMENT"],
      [amount[0], "44"],
      [
        l("Payment date (local time)", "Date de paiement (heure locale)"),
        "2020-01-01T12:00",
      ],
      evidence,
    ]);
    const operatorBalance = await apiRequest(
      info,
      request,
      costRoot + `/statements/${statement.id}/balance`,
      { actor: "operator" },
    );
    expect(await operatorBalance.json()).toMatchObject({
      outstanding_minor: "0",
      paid_minor: "44",
      currency: "USD",
    });
    const customerBalance = await apiRequest(
      info,
      request,
      root + `/invoice-issues/${issue.id}/balance`,
    );
    expect(await customerBalance.json()).toMatchObject({
      outstanding_minor: "0",
      invoice_minor: "2",
      credits_minor: "1",
      allocated_minor: "1",
    });
    expect(
      (
        await apiRequest(
          info,
          request,
          costRoot + "/records/tariff?offset=0&limit=10",
        )
      ).status(),
    ).toBe(403);
    await login(page, info, "customer");
    if (french)
      await page
        .getByRole("button", {
          name: "Français — Passer l’interface en français",
          exact: true,
        })
        .click();
    const summary = page
      .locator("summary")
      .filter({ hasText: l("Billing & usage", "Facturation et consommation") });
    if (await summary.count()) await summary.click();
    else {
      const menu = page.getByRole("button", {
        name: l("Open navigation", "Ouvrir la navigation"),
        exact: true,
      });
      if (await menu.isVisible()) await menu.click();
      await page
        .getByRole("button", {
          name: l("Billing & usage", "Facturation et consommation"),
          exact: true,
        })
        .click();
    }
    const customer = page.getByRole("region", {
      name: l("Billing & usage", "Facturation et consommation"),
      exact: true,
    });
    await customer
      .getByLabel(l("Commercial record type", "Type de registre commercial"), {
        exact: true,
      })
      .selectOption("invoice_issue");
    await expect(
      customer.getByText(
        l("Current outstanding balance", "Solde restant actuel"),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(customer).toContainText(
      `SYNTHETIC-${info.project.name}-INVOICE`,
    );
    expect(
      await customer.evaluate(
        (element) => element.scrollWidth <= element.clientWidth + 1,
      ),
    ).toBe(true);
    expect(
      (
        await new AxeBuilder({ page })
          .include(
            `section[aria-label="${l("Billing & usage", "Facturation et consommation")}"]`,
          )
          .analyze()
      ).violations,
    ).toEqual([]);
  };
  page.on("dialog", (dialog) => void dialog.accept());
  try {
    await prepareFinancial();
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
    await financialJourney();
  } finally {
    await viewerContext.close();
    await developerContext.close();
  }
});

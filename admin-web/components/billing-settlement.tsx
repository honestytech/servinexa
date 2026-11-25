"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  BillingApi,
  OperatorBillingApi,
  type JsonApi,
} from "@servinexa/api-client";
import {
  billingCurrencyExponent,
  type BillingKind,
  type BillingRecord,
  type StudioRole,
  type InvoiceBalance,
  type PaymentBalance,
  type OperatorBillingKind,
  type OperatorBillingRecord,
  type OperatorStatementBalance,
} from "@servinexa/contracts";
import { useLocale } from "../../web/lib/i18n";
import { commercialAmount } from "../../web/lib/commercial-format";
import {
  Button,
  Input,
  Label,
  Select,
  Textarea,
} from "../../web/components/ui";
import SettlementDetails from "../../web/components/settlement-details";
import styles from "../../web/components/commercial-onboarding.module.css";

type Choice = [string, string, string];
type Field = {
  key: string;
  en: string;
  fr: string;
  type?:
    | "date"
    | "amount"
    | "quantity"
    | "signed"
    | "currency"
    | "text"
    | "bands"
    | "boolean";
  optional?: boolean;
  choices?: Choice[];
};
type Operation = {
  path: string;
  kind: BillingKind | OperatorBillingKind;
  en: string;
  fr: string;
  fields: Field[];
};
const field = (
  key: string,
  en: string,
  fr: string,
  type?: Field["type"],
  optional = false,
): Field => ({ key, en, fr, type, optional });
const approval = field(
  "approval_ref",
  "Approval reference",
  "Référence d’approbation",
);
const evidence = field(
  "evidence_ref",
  "Evidence reference (not a URL or credential)",
  "Référence de preuve (pas d’URL ni d’identifiant secret)",
);
const amount = field(
  "amount_minor",
  "Amount (minor units)",
  "Montant (unités mineures)",
  "amount",
);
const issue = field(
  "issue_id",
  "Issued invoice record ID",
  "ID de la facture émise",
);
const payment = field(
  "payment_id",
  "Incoming payment record ID",
  "ID du paiement reçu",
);
const account = field(
  "account_ref",
  "Approved ledger account reference (not bank details)",
  "Référence du compte comptable approuvé (pas de coordonnées bancaires)",
);
const reference = field(
  "reference",
  "External transaction / statement reference",
  "Référence externe de transaction / relevé",
  "text",
);
const legal = field(
  "legal_number",
  "Externally approved legal document number",
  "Numéro légal du document approuvé à l’extérieur",
  "text",
);
const reason = field("reason", "Reason", "Motif", "text");
const currency = field(
  "currency",
  "Currency (ISO code)",
  "Devise (code ISO)",
  "currency",
);
const period = field(
  "period_id",
  "Operator cost period record ID",
  "ID de la période de coûts opérateur",
);
const snapshot = field(
  "snapshot_id",
  "Closed cost snapshot record ID",
  "ID du relevé de coûts clôturé",
);
const statement = field(
  "statement_id",
  "Operator statement record ID",
  "ID du relevé opérateur",
);
const tier: Field = {
  key: "service_tier",
  en: "Financial service tier",
  fr: "Niveau de service financier",
  choices: [
    ["live", "Live", "En service"],
    ["trial", "Customer-free Trial", "Essai gratuit pour le client"],
  ],
};
const customerOperations: Operation[] = [
  {
    path: "invoice-issues",
    kind: "invoice_issue",
    en: "Issue an assessed invoice",
    fr: "Émettre une facture évaluée",
    fields: [
      field(
        "snapshot_id",
        "Assessed draft snapshot record ID",
        "ID du projet de facture évalué",
      ),
      field(
        "issuer_ref",
        "Approved issuer reference",
        "Référence approuvée de l’émetteur",
      ),
      legal,
      field(
        "issued_at",
        "Issue date (local time)",
        "Date d’émission (heure locale)",
        "date",
      ),
      field(
        "due_at",
        "Due date (local time)",
        "Échéance (heure locale)",
        "date",
      ),
      approval,
    ],
  },
  {
    path: "payments",
    kind: "payment",
    en: "Record an incoming payment",
    fr: "Enregistrer un paiement reçu",
    fields: [
      {
        key: "payer",
        en: "Payer",
        fr: "Payeur",
        choices: [
          ["customer", "Customer", "Client"],
          ["sponsor", "Sponsor", "Sponsor"],
        ],
      },
      account,
      reference,
      currency,
      amount,
      field(
        "received_at",
        "Received date (local time)",
        "Date de réception (heure locale)",
        "date",
      ),
      evidence,
    ],
  },
  {
    path: "payment-allocations",
    kind: "payment_allocation",
    en: "Allocate a payment",
    fr: "Affecter un paiement",
    fields: [payment, issue, amount, approval],
  },
  {
    path: "allocation-reversals",
    kind: "allocation_reversal",
    en: "Reverse a whole allocation",
    fr: "Annuler une affectation entière",
    fields: [
      field("allocation_id", "Allocation record ID", "ID de l’affectation"),
      reason,
      approval,
    ],
  },
  {
    path: "credit-notes",
    kind: "credit_note",
    en: "Record an approved credit note",
    fr: "Enregistrer un avoir approuvé",
    fields: [
      issue,
      legal,
      amount,
      reason,
      approval,
      field(
        "issued_at",
        "Issue date (local time)",
        "Date d’émission (heure locale)",
        "date",
      ),
    ],
  },
  {
    path: "payment-refunds",
    kind: "payment_refund",
    en: "Record an external refund",
    fr: "Enregistrer un remboursement externe",
    fields: [
      payment,
      account,
      reference,
      amount,
      field(
        "refunded_at",
        "Refund date (local time)",
        "Date du remboursement (heure locale)",
        "date",
      ),
      evidence,
    ],
  },
  {
    path: "reconciliations",
    kind: "billing_reconciliation",
    en: "Reconcile an issued invoice",
    fr: "Rapprocher une facture émise",
    fields: [issue, evidence, approval],
  },
];
const operatorOperations: Operation[] = [
  {
    path: "tariffs",
    kind: "tariff",
    en: "Record a wholesale tariff",
    fr: "Enregistrer un tarif de gros",
    fields: [
      field(
        "agreement_ref",
        "Operator agreement reference",
        "Référence de l’accord opérateur",
      ),
      currency,
      field(
        "effective_at",
        "Effective date (local time)",
        "Date d’effet (heure locale)",
        "date",
      ),
      field(
        "expires_at",
        "Expiry date (local time)",
        "Date d’expiration (heure locale)",
        "date",
      ),
      field(
        "fixed_fee_minor",
        "Fixed fee per operator period (minor units)",
        "Frais fixes par période opérateur (unités mineures)",
        "amount",
      ),
      field(
        "included_quantity",
        "Included operator units",
        "Unités opérateur incluses",
        "quantity",
      ),
      field(
        "unit_divisor",
        "Rate denominator (operator units)",
        "Dénominateur du tarif (unités opérateur)",
        "quantity",
      ),
      {
        key: "tier_method",
        en: "Wholesale pricing method",
        fr: "Méthode de tarification de gros",
        choices: [
          ["flat", "Flat", "Uniforme"],
          ["graduated", "Graduated bands", "Tranches progressives"],
          ["volume", "All-volume band", "Tranche appliquée au volume total"],
        ],
      },
      field("bands", "Wholesale bands", "Tranches de gros", "bands"),
      approval,
      field(
        "terms",
        "Approved agreement terms",
        "Conditions approuvées de l’accord",
        "text",
      ),
    ],
  },
  {
    path: "periods",
    kind: "period",
    en: "Open an operator cost period",
    fr: "Ouvrir une période de coûts opérateur",
    fields: [
      field("tariff_id", "Wholesale tariff record ID", "ID du tarif de gros"),
      field(
        "starts_at",
        "Period start (local time)",
        "Début de période (heure locale)",
        "date",
      ),
      field(
        "ends_at",
        "Period end (local time)",
        "Fin de période (heure locale)",
        "date",
      ),
      approval,
    ],
  },
  {
    path: "usage",
    kind: "usage",
    en: "Record provider receipt usage",
    fr: "Enregistrer l’usage d’un reçu fournisseur",
    fields: [
      period,
      field(
        "receipt_ref",
        "Unique provider receipt reference",
        "Référence unique du reçu fournisseur",
        "text",
      ),
      field("tenant_id", "Attributed workspace ID", "ID de l’espace attribué"),
      field(
        "application_id",
        "Attributed application ID",
        "ID de l’application attribuée",
      ),
      field("quantity", "Operator units", "Unités opérateur", "quantity"),
      field(
        "occurred_at",
        "Usage date (local time)",
        "Date de l’usage (heure locale)",
        "date",
      ),
      tier,
      evidence,
      field(
        "customer_usage_id",
        "Linked managed usage record ID (optional)",
        "ID d’usage géré lié (facultatif)",
        undefined,
        true,
      ),
    ],
  },
  {
    path: "cost-snapshots",
    kind: "cost_snapshot",
    en: "Close an ended cost period",
    fr: "Clôturer une période de coûts terminée",
    fields: [period],
  },
  {
    path: "statements",
    kind: "statement",
    en: "Record an operator statement",
    fr: "Enregistrer un relevé opérateur",
    fields: [
      period,
      reference,
      currency,
      field(
        "quantity",
        "Statement operator units",
        "Unités du relevé opérateur",
        "quantity",
      ),
      field(
        "subtotal_minor",
        "Statement subtotal (minor units)",
        "Sous-total du relevé (unités mineures)",
        "amount",
      ),
      field(
        "tax_minor",
        "Operator tax (minor units)",
        "Taxe opérateur (unités mineures)",
        "amount",
      ),
      field(
        "total_minor",
        "Statement total (minor units)",
        "Total du relevé (unités mineures)",
        "amount",
      ),
      field(
        "issued_at",
        "Statement issue date (local time)",
        "Date d’émission du relevé (heure locale)",
        "date",
      ),
      evidence,
    ],
  },
  {
    path: "reconciliations",
    kind: "reconciliation",
    en: "Reconcile an operator statement",
    fr: "Rapprocher un relevé opérateur",
    fields: [
      snapshot,
      statement,
      evidence,
      approval,
      field(
        "approved_difference_minor",
        "Exact signed approved variance (optional; minor units)",
        "Écart signé exact approuvé (facultatif ; unités mineures)",
        "signed",
        true,
      ),
      field(
        "accept_quantity_difference",
        "Explicitly approve a quantity discrepancy",
        "Approuver explicitement un écart de quantité",
        "boolean",
      ),
      field(
        "reason",
        "Variance approval reason (required for approval)",
        "Motif d’approbation de l’écart (requis pour l’approbation)",
        "text",
        true,
      ),
    ],
  },
  {
    path: "payments",
    kind: "payment",
    en: "Record an outgoing operator payment",
    fr: "Enregistrer un paiement sortant à l’opérateur",
    fields: [
      statement,
      account,
      reference,
      amount,
      field(
        "paid_at",
        "Payment date (local time)",
        "Date de paiement (heure locale)",
        "date",
      ),
      evidence,
    ],
  },
];

function Bands() {
  const { language } = useLocale();
  const l = (en: string, fr: string) => (language === "fr" ? fr : en);
  const prefix = useId();
  const [rows, setRows] = useState(["first"]);
  return (
    <fieldset className={styles.form}>
      <legend>{l("Wholesale bands", "Tranches de gros")}</legend>
      <p>
        {l(
          "Limits apply after the included allowance. Use increasing limits; leave the last limit blank. Flat pricing uses one unbounded band. Rates are minor-unit numerators over the shared denominator.",
          "Les limites s’appliquent après la franchise. Utilisez des limites croissantes ; laissez la dernière vide. Le tarif uniforme utilise une tranche sans limite. Les tarifs sont des numérateurs en unités mineures sur le dénominateur commun.",
        )}
      </p>
      {rows.map((row, index) => (
        <div className={styles.form} key={row}>
          <Label htmlFor={`${prefix}-${row}-limit`}>
            {l("Upper quantity limit", "Limite supérieure de quantité")}{" "}
            {index + 1}
          </Label>
          <Input
            id={`${prefix}-${row}-limit`}
            name="band_limit"
            pattern="(0|[1-9][0-9]{0,11})"
          />
          <Label htmlFor={`${prefix}-${row}-rate`}>
            {l(
              "Rate numerator (minor units)",
              "Numérateur du tarif (unités mineures)",
            )}{" "}
            {index + 1}
          </Label>
          <Input
            id={`${prefix}-${row}-rate`}
            name="band_rate"
            required
            pattern="(0|[1-9][0-9]{0,17})"
          />
          <Button
            type="button"
            disabled={rows.length === 1}
            onClick={() =>
              setRows((current) => current.filter((value) => value !== row))
            }
          >
            {l("Remove band", "Supprimer la tranche")} {index + 1}
          </Button>
        </div>
      ))}
      <Button
        type="button"
        disabled={rows.length === 20}
        onClick={() => setRows((current) => [...current, crypto.randomUUID()])}
      >
        {l("Add band", "Ajouter une tranche")}
      </Button>
    </fieldset>
  );
}

function RecordField({ spec }: { spec: Field }) {
  const id = useId();
  const { language } = useLocale();
  if (spec.type === "bands") return <Bands />;
  const choices =
    spec.type === "boolean"
      ? [
          ["false", "No", "Non"],
          [
            "true",
            "Yes, with explicit variance approval",
            "Oui, avec approbation explicite de l’écart",
          ],
        ]
      : spec.choices;
  const pattern =
    spec.type === "amount"
      ? "(0|[1-9][0-9]{0,17})"
      : spec.type === "quantity"
        ? "(0|[1-9][0-9]{0,11})"
        : spec.type === "signed"
          ? "(0|-?[1-9][0-9]{0,17})"
          : spec.type === "currency"
            ? "[A-Z]{3}"
            : !spec.type
              ? "[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}"
              : undefined;
  return (
    <div className={styles.field}>
      <Label htmlFor={id}>{language === "fr" ? spec.fr : spec.en}</Label>
      {choices ? (
        <Select id={id} name={spec.key} required defaultValue={choices[0][0]}>
          {choices.map(([value, en, fr]) => (
            <option key={value} value={value}>
              {language === "fr" ? fr : en}
            </option>
          ))}
        </Select>
      ) : spec.type === "text" ? (
        <Textarea
          id={id}
          name={spec.key}
          required={!spec.optional}
          maxLength={2000}
        />
      ) : (
        <Input
          id={id}
          name={spec.key}
          type={spec.type === "date" ? "datetime-local" : "text"}
          required={!spec.optional}
          pattern={pattern}
          maxLength={128}
        />
      )}
    </div>
  );
}

export default function BillingSettlementSetup({
  api,
  tenant,
  role,
}: {
  api: JsonApi;
  tenant: string;
  role?: StudioRole;
}) {
  return role === "operator" ? (
    <FinancialSetup key={tenant} api={api} tenant={tenant} />
  ) : null;
}
function FinancialSetup({ api, tenant }: { api: JsonApi; tenant: string }) {
  const [state, setState] = useState<{
    api: JsonApi;
    settlement: boolean;
    costs: boolean;
  }>();
  useEffect(() => {
    let active = true;
    void new BillingApi(api)
      .configuration()
      .then((config) => {
        if (active)
          setState({
            api,
            settlement:
              config?.configured === true &&
              config.collection_enabled === false &&
              config.manual_settlement_enabled === true,
            costs:
              config?.configured === true &&
              config.collection_enabled === false &&
              config.operator_costs_configured === true,
          });
      })
      .catch(() => {
        if (active) setState({ api, settlement: false, costs: false });
      });
    return () => {
      active = false;
    };
  }, [api]);
  if (state?.api !== api) return null;
  return (
    <>
      {state.settlement && <Ledger api={api} owner={tenant} internal={false} />}
      {state.costs && <OperatorCosts api={api} />}
    </>
  );
}
function OperatorCosts({ api }: { api: JsonApi }) {
  const { language } = useLocale();
  const id = useId();
  const [operator, setOperator] = useState("");
  const [selected, select] = useState("");
  return (
    <section
      aria-label={
        language === "fr"
          ? "Coûts opérateur internes"
          : "Internal operator costs"
      }
    >
      <h3>
        {language === "fr"
          ? "Coûts opérateur internes"
          : "Internal operator costs"}
      </h3>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          select(operator.trim());
        }}
      >
        <Label htmlFor={id}>
          {language === "fr"
            ? "Identifiant de l’opérateur fournisseur"
            : "Provider operator identifier"}
        </Label>
        <Input
          id={id}
          value={operator}
          onChange={(event) => setOperator(event.target.value)}
          required
          pattern="[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}"
        />
        <Button type="submit">
          {language === "fr"
            ? "Ouvrir le registre opérateur"
            : "Open operator ledger"}
        </Button>
      </form>
      {selected && (
        <Ledger key={selected} api={api} owner={selected} internal />
      )}
    </section>
  );
}

type LedgerRecord = BillingRecord | OperatorBillingRecord;
type Balance = InvoiceBalance | PaymentBalance | OperatorStatementBalance;
function Ledger({
  api,
  owner,
  internal,
}: {
  api: JsonApi;
  owner: string;
  internal: boolean;
}) {
  const { language, date } = useLocale();
  const l = (en: string, fr: string) => (language === "fr" ? fr : en);
  const prefix = useId();
  const operations = internal ? operatorOperations : customerOperations;
  const [operationIndex, selectOperation] = useState(0);
  const operation = operations[operationIndex];
  const [kind, selectKind] = useState<BillingKind | OperatorBillingKind>(
    operation.kind,
  );
  const [offset, setOffset] = useState(0);
  const [revision, refresh] = useState(0);
  const scope = useMemo(
    () => ({ api, owner, internal }),
    [api, owner, internal],
  );
  const [busyScope, setBusy] = useState<typeof scope>();
  const [errorScope, setWriteError] = useState<typeof scope>();
  const [savedState, setSaved] = useState<{
    scope: typeof scope;
    record: LedgerRecord;
  }>();
  const busy = busyScope === scope;
  const writeError = errorScope === scope;
  const saved = savedState?.scope === scope ? savedState.record : undefined;
  const active = useRef(scope);
  active.current = scope;
  const attempt = useRef<{ signature: string; id: string } | null>(null);
  const [state, setState] = useState<{
    scope: typeof scope;
    key: string;
    enabled: boolean;
    records: LedgerRecord[];
    balances: Record<string, Balance>;
    error?: boolean;
  }>();
  const key = `${kind}:${offset}:${revision}`;
  const current =
    state?.scope === scope && state.key === key ? state : undefined;
  const root = `/billing/${internal ? "operators" : "tenants"}/${encodeURIComponent(owner)}`;
  useEffect(() => {
    let pending = true;
    void (async () => {
      try {
        const billing = new BillingApi(api);
        const costs = new OperatorBillingApi(api);
        const config = await billing.configuration();
        const enabled =
          config.configured &&
          (internal
            ? config.operator_costs_configured === true
            : config.manual_settlement_enabled === true);
        let records: LedgerRecord[] = [];
        let balances: Record<string, Balance> = {};
        if (enabled) {
          const page = internal
            ? await costs.list(owner, kind as OperatorBillingKind, offset, 10)
            : await billing.list(owner, kind as BillingKind, offset, 10);
          records = page.items;
          if (
            internal
              ? kind === "statement"
              : kind === "invoice_issue" || kind === "payment"
          ) {
            balances = Object.fromEntries(
              await Promise.all(
                records.map(
                  async (record) =>
                    [
                      record.id,
                      internal
                        ? await costs.balance(owner, record.id)
                        : kind === "invoice_issue"
                          ? await billing.balance(owner, record.id)
                          : await billing.paymentBalance(owner, record.id),
                    ] as const,
                ),
              ),
            );
          }
        }
        if (pending) setState({ scope, key, enabled, records, balances });
      } catch {
        if (pending)
          setState({
            scope,
            key,
            enabled: false,
            records: [],
            balances: {},
            error: true,
          });
      }
    })();
    return () => {
      pending = false;
    };
  }, [api, owner, internal, kind, offset, scope, key]);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!current?.enabled || busy) return;
    const data = new FormData(event.currentTarget);
    const source: Record<string, unknown> = {};
    for (const spec of operation.fields) {
      if (spec.type === "bands") {
        const rates = data.getAll("band_rate");
        source.bands = data.getAll("band_limit").map((value, index) => ({
          up_to_quantity: String(value).trim() || null,
          unit_minor: String(rates[index]).trim(),
        }));
        continue;
      }
      const value = String(data.get(spec.key) ?? "").trim();
      if (spec.optional && !value) continue;
      source[spec.key] =
        spec.type === "date"
          ? Date.parse(value) / 1000
          : spec.type === "boolean"
            ? value === "true"
            : value;
      if (spec.type === "currency")
        source.minor_unit_exponent = billingCurrencyExponent(value) ?? -1;
    }
    const signature = `${root}/${operation.path}:${JSON.stringify(source)}`;
    if (attempt.current?.signature !== signature)
      attempt.current = { signature, id: crypto.randomUUID() };
    source.id = attempt.current.id;
    setBusy(scope);
    setWriteError(undefined);
    setSaved(undefined);
    try {
      const record = await api.request<LedgerRecord>(
        `${root}/${operation.path}`,
        source,
      );
      if (active.current === scope) {
        setSaved({ scope, record });
        refresh((value) => value + 1);
      }
    } catch {
      if (active.current === scope) setWriteError(scope);
    } finally {
      if (active.current === scope) setBusy(undefined);
    }
  };
  const recordKinds = internal
    ? operatorOperations
    : [
        {
          kind: "invoice_snapshot",
          en: "Assessed draft snapshots",
          fr: "Projets de facture évalués",
        },
        ...customerOperations,
      ];
  return (
    <section
      aria-label={
        internal
          ? l("Operator expense ledger", "Registre des dépenses opérateur")
          : l("Customer invoice settlement", "Règlement des factures client")
      }
    >
      <h3>
        {internal
          ? l("Operator expense ledger", "Registre des dépenses opérateur")
          : l("Customer invoice settlement", "Règlement des factures client")}
      </h3>
      <p>
        {internal
          ? l(
              "Company expenses only: independent wholesale prices, currency and operator-wide periods. Customer-free Trial can still incur operator costs. Receipt ingestion is manual; no carrier import, customer pass-through or money transfer occurs.",
              "Dépenses de l’entreprise uniquement : tarifs de gros, devise et périodes globales propres à l’opérateur. L’essai gratuit pour le client peut engendrer des coûts opérateur. Les reçus sont saisis manuellement ; aucun import opérateur, refacturation au client ni transfert d’argent.",
            )
          : l(
              "Issue only externally approved document numbers from current assessed snapshots. Payments and refunds record external evidence; they do not move money. Credits do not restore Runtime budgets. Never enter credentials or bank details.",
              "Émettez uniquement des numéros de documents approuvés à l’extérieur à partir de projets évalués actuels. Les paiements et remboursements enregistrent des preuves externes, sans transfert d’argent. Les avoirs ne rétablissent pas les budgets Runtime. Ne saisissez jamais de secrets ni de coordonnées bancaires.",
            )}
      </p>
      <Button onClick={() => refresh((value) => value + 1)}>
        {l("Refresh ledger", "Actualiser le registre")}
      </Button>
      {!current && (
        <p role="status">
          {l("Loading financial ledger…", "Chargement du registre financier…")}
        </p>
      )}
      {current?.error && (
        <p role="alert">
          {l(
            "Ledger unavailable. Refresh to retry.",
            "Registre indisponible. Actualisez pour réessayer.",
          )}
        </p>
      )}
      {current && !current.enabled && !current.error && (
        <p role="status">
          {l(
            "This financial ledger is not configured for this installation.",
            "Ce registre financier n’est pas configuré pour cette installation.",
          )}
        </p>
      )}
      {current?.enabled && (
        <>
          <Label htmlFor={`${prefix}-operation`}>
            {l("Financial operation", "Opération financière")}
          </Label>
          <Select
            id={`${prefix}-operation`}
            value={operationIndex}
            disabled={busy}
            onChange={(event) => {
              const index = Number(event.target.value);
              selectOperation(index);
              selectKind(operations[index].kind);
              setOffset(0);
              setWriteError(undefined);
              setSaved(undefined);
            }}
          >
            {operations.map((value, index) => (
              <option key={value.path} value={index}>
                {l(value.en, value.fr)}
              </option>
            ))}
          </Select>
          <form key={operation.path} onSubmit={submit}>
            <fieldset className={styles.form} disabled={busy}>
              <legend>{l(operation.en, operation.fr)}</legend>
              {operation.fields.map((spec) => (
                <RecordField key={spec.key} spec={spec} />
              ))}
              <Button type="submit">
                {busy
                  ? l("Recording…", "Enregistrement…")
                  : l(
                      "Record approved evidence",
                      "Enregistrer la preuve approuvée",
                    )}
              </Button>
            </fieldset>
          </form>
          {writeError && (
            <p role="alert">
              {l(
                "Recording failed or conflicted. Review source IDs, currency, balances and approvals. Retry unchanged input to reuse the same request ID; refresh before making a correction.",
                "L’enregistrement a échoué ou présente un conflit. Vérifiez les ID sources, la devise, les soldes et les approbations. Réessayez sans modifier les données pour réutiliser le même ID ; actualisez avant toute correction.",
              )}
            </p>
          )}
          {saved && (
            <p role="status">
              {l("Recorded ID", "ID enregistré")}: <code>{saved.id}</code>
            </p>
          )}
          <Label htmlFor={`${prefix}-kind`}>
            {l("Ledger record type", "Type de dossier du registre")}
          </Label>
          <Select
            id={`${prefix}-kind`}
            value={kind}
            onChange={(event) => {
              selectKind(event.target.value as typeof kind);
              setOffset(0);
            }}
          >
            {recordKinds.map((value) => (
              <option key={value.kind} value={value.kind}>
                {l(value.en, value.fr)}
              </option>
            ))}
          </Select>
          <p>
            {l(
              "Use record IDs from this ledger as source references. Pages are bounded; browse older records as needed.",
              "Utilisez les ID du registre comme références sources. Les pages sont limitées ; consultez les dossiers plus anciens si nécessaire.",
            )}
          </p>
          {!current.records.length && (
            <p>
              {l("No records on this page.", "Aucun dossier sur cette page.")}
            </p>
          )}
          {current.records.map((record) => (
            <article key={record.id}>
              <p>
                {l("Record ID", "ID du dossier")}: <code>{record.id}</code> ·{" "}
                {date(record.created_at)}
              </p>
              {!internal ? (
                <SettlementDetails
                  record={record as BillingRecord}
                  balance={
                    current.balances[record.id] as
                      InvoiceBalance | PaymentBalance | undefined
                  }
                />
              ) : (
                <OperatorRecordDetails
                  record={record as OperatorBillingRecord}
                  balance={
                    current.balances[record.id] as
                      OperatorStatementBalance | undefined
                  }
                />
              )}
              <details>
                <summary>{l("Audit details", "Détails d’audit")}</summary>
                <pre>{JSON.stringify(record.data, null, 2)}</pre>
              </details>
            </article>
          ))}
          <div className="button-row">
            <Button
              disabled={offset === 0}
              onClick={() => setOffset((value) => Math.max(0, value - 10))}
            >
              {l("Previous page", "Page précédente")}
            </Button>
            <Button
              disabled={current.records.length < 10}
              onClick={() => setOffset((value) => value + 10)}
            >
              {l("Next page", "Page suivante")}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

function OperatorRecordDetails({
  record,
  balance,
}: {
  record: OperatorBillingRecord;
  balance?: OperatorStatementBalance;
}) {
  const { language } = useLocale();
  const l = (en: string, fr: string) => (language === "fr" ? fr : en);
  const data = record.data as Record<string, unknown>;
  const money = (
    value: unknown,
    currency = data.currency,
    exponent = data.minor_unit_exponent,
  ) =>
    commercialAmount(
      String(value),
      String(currency),
      Number(exponent),
      language,
    );
  return (
    <>
      {record.kind === "tariff" && (
        <p>
          {l("Agreement", "Accord")}: {String(data.agreement_ref)} ·{" "}
          {String(data.tier_method)} · {l("Fixed fee", "Frais fixes")}:{" "}
          {money(data.fixed_fee_minor)}
        </p>
      )}
      {record.kind === "period" && (
        <p>
          {l("Tariff record", "Dossier du tarif")}: {String(data.tariff_id)}
        </p>
      )}
      {record.kind === "usage" && (
        <p>
          {l("Provider receipt", "Reçu fournisseur")}:{" "}
          {String(data.receipt_ref)} · {String(data.quantity)} ·{" "}
          {String(data.service_tier)}
        </p>
      )}
      {record.kind === "cost_snapshot" && (
        <p>
          {l("Closed operator subtotal", "Sous-total opérateur clôturé")}:{" "}
          {money(
            data.subtotal_minor,
            (data.tariff as Record<string, unknown>).currency,
            (data.tariff as Record<string, unknown>).minor_unit_exponent,
          )}{" "}
          · {l("Trial units", "Unités d’essai")}: {String(data.trial_quantity)}
        </p>
      )}
      {record.kind === "statement" && (
        <p>
          {l("Operator statement", "Relevé opérateur")}:{" "}
          {String(data.reference)} · {money(data.total_minor)}
        </p>
      )}
      {record.kind === "reconciliation" && (
        <p>
          {l("Historical reconciliation", "Rapprochement historique")}:{" "}
          {data.status === "matched"
            ? l("Matched", "Rapproché")
            : data.status === "variance_approved"
              ? l(
                  "Approved variance (not a match)",
                  "Écart approuvé (non rapproché)",
                )
              : l("Open discrepancy", "Écart ouvert")}{" "}
          ·{" "}
          {l(
            "Signed difference (minor units)",
            "Écart signé (unités mineures)",
          )}
          : {String(data.difference_minor)}
        </p>
      )}
      {record.kind === "payment" && (
        <p>
          {l("Outgoing payment evidence", "Preuve de paiement sortant")}:{" "}
          {String(data.reference)} · {l("Minor units", "Unités mineures")}:{" "}
          {String(data.amount_minor)}
        </p>
      )}
      {balance && (
        <p>
          {l(
            "Current outstanding operator balance",
            "Solde opérateur restant actuel",
          )}
          :{" "}
          {money(
            balance.outstanding_minor,
            balance.currency,
            balance.minor_unit_exponent,
          )}
        </p>
      )}
    </>
  );
}

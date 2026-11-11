"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { BillingApi, type JsonApi } from "@servinexa/api-client";
import type {
  BillingRecord,
  InvoiceBasis,
  InvoiceIdentity,
  InvoiceSnapshot,
  StudioRole,
  WorkspaceInvoice,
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
import InvoiceSnapshotDetails, {
  InvoiceBasisDetails,
} from "../../web/components/invoice-snapshot-details";
import TechnicalDetails from "../../web/components/technical-details";
import styles from "../../web/components/commercial-onboarding.module.css";

function Field({
  name,
  label,
  pattern,
  multiline = false,
  required = true,
  type = "text",
}: {
  name: string;
  label: string;
  pattern?: string;
  multiline?: boolean;
  required?: boolean;
  type?: "text" | "datetime-local";
}) {
  const { t } = useLocale();
  const id = useId();
  return (
    <div className={styles.field}>
      <Label htmlFor={id}>{t(label)}</Label>
      {multiline ? (
        <Textarea id={id} name={name} required={required} maxLength={2000} />
      ) : (
        <Input
          id={id}
          name={name}
          type={type}
          required={required}
          maxLength={pattern ? 128 : 2000}
          {...(pattern ? { pattern } : {})}
        />
      )}
    </div>
  );
}
const identifier = "[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}";
const positive = "[1-9][0-9]{0,17}";
const nonnegative = "(0|[1-9][0-9]{0,17})";

function IdentityFields({ side }: { side: "seller" | "buyer" }) {
  const { t } = useLocale();
  const seller = side === "seller";
  return (
    <fieldset className={styles.form}>
      <legend>
        {t(
          seller
            ? "Approved seller identity"
            : "Approved buyer / payer identity",
        )}
      </legend>
      <Field
        name={`${side}_version`}
        label={
          seller
            ? "Seller identity version reference"
            : "Buyer identity version reference"
        }
        pattern={identifier}
      />
      <Field
        name={`${side}_name`}
        label={seller ? "Seller legal name" : "Buyer legal name"}
      />
      <Field
        name={`${side}_address`}
        label={seller ? "Seller billing address" : "Buyer billing address"}
        multiline
      />
      <Field
        name={`${side}_jurisdiction`}
        label={seller ? "Seller jurisdiction" : "Buyer jurisdiction"}
      />
      <Field
        name={`${side}_tax_scheme`}
        label={
          seller
            ? "Seller supplied tax identifier scheme"
            : "Buyer supplied tax identifier scheme"
        }
        required={false}
      />
      <Field
        name={`${side}_tax_value`}
        label={
          seller
            ? "Seller supplied tax identifier"
            : "Buyer supplied tax identifier"
        }
        required={false}
      />
    </fieldset>
  );
}

export default function InvoiceSnapshotSetup(props: {
  api: JsonApi;
  tenant: string;
  role?: StudioRole;
}) {
  return props.role === "operator" ? (
    <ScopedSetup key={props.tenant} api={props.api} tenant={props.tenant} />
  ) : null;
}

function ScopedSetup({ api, tenant }: { api: JsonApi; tenant: string }) {
  const { t, date, language } = useLocale();
  const billing = useMemo(() => new BillingApi(api), [api]);
  const scope = useMemo(() => ({ api, tenant }), [api, tenant]);
  const activeScope = useRef(scope);
  activeScope.current = scope;
  const [draftOffset, setDraftOffset] = useState(0);
  const [basisOffset, setBasisOffset] = useState(0);
  const [revision, refresh] = useState(0);
  const [state, setState] = useState<{
    scope: typeof scope;
    configured: boolean;
    drafts: BillingRecord<WorkspaceInvoice>[];
    bases: BillingRecord<InvoiceBasis>[];
  }>();
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<typeof scope>();
  const [configurationError, setConfigurationError] = useState<typeof scope>();
  const [busy, setBusy] = useState<typeof scope>();
  const [draftId, setDraftId] = useState("");
  const [basisId, setBasisId] = useState("");
  const [assessed, setAssessed] = useState(false);
  const [savedBasis, setSavedBasis] = useState<{
    scope: typeof scope;
    record: BillingRecord<InvoiceBasis>;
  }>();
  const [snapshot, setSnapshot] = useState<{
    scope: typeof scope;
    record: BillingRecord<InvoiceSnapshot>;
  }>();
  const attempt = useRef<{ content: string; request: InvoiceBasis } | null>(
    null,
  );
  const snapshotAttempt = useRef<{
    invoice: string;
    basis: string;
    id: string;
  } | null>(null);
  const draftSelect = useId(),
    basisSelect = useId(),
    assessmentId = useId();
  const current = state?.scope === scope ? state : undefined;
  const draft = current?.drafts.find((record) => record.id === draftId);
  const saved = savedBasis?.scope === scope ? savedBasis.record : undefined;
  const bases = [
    ...(saved ? [saved] : []),
    ...(current?.bases ?? []).filter((record) => record.id !== saved?.id),
  ];
  const matching = bases.filter(
    (record) =>
      record.data.period_id === draft?.data.period.id &&
      record.data.payer === draft?.data.payer,
  );
  const basis = matching.find((record) => record.id === basisId);
  const disabled =
    !enabled || loading || busy === scope || configurationError === scope;

  useEffect(() => {
    setDraftId("");
    setBasisId("");
    setAssessed(false);
    setDraftOffset(0);
    setBasisOffset(0);
    attempt.current = null;
    snapshotAttempt.current = null;
  }, [scope]);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setLoading(true);
    void (async () => {
      try {
        const config = await billing.configuration();
        if (
          !config ||
          typeof config !== "object" ||
          typeof config.configured !== "boolean" ||
          config.collection_enabled !== false ||
          Object.keys(config).some(
            (key) =>
              ![
                "configured",
                "collection_enabled",
                "metering_enabled",
              ].includes(key),
          )
        )
          throw new Error("INVALID_BILLING_CONFIGURATION");
        const [drafts, bases] = config.configured
          ? await Promise.all([
              billing.list(tenant, "invoice", draftOffset, 10),
              billing.list(tenant, "invoice_basis", basisOffset, 10),
            ])
          : [{ items: [] }, { items: [] }];
        if (!Array.isArray(drafts.items) || !Array.isArray(bases.items))
          throw new Error("INVALID_BILLING_PAGE");
        if (active) {
          setState({
            scope,
            configured: config.configured,
            drafts: drafts.items as BillingRecord<WorkspaceInvoice>[],
            bases: bases.items as BillingRecord<InvoiceBasis>[],
          });
          setError(undefined);
          setConfigurationError(undefined);
        }
      } catch {
        if (active) {
          setError(scope);
          setConfigurationError(scope);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [billing, tenant, scope, draftOffset, basisOffset, revision, enabled]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft || disabled || !assessed || !current?.configured) return;
    const data = new FormData(event.currentTarget);
    const get = (name: string) => String(data.get(name) ?? "").trim();
    const identity = (side: string): InvoiceIdentity => {
      const scheme = get(`${side}_tax_scheme`),
        value = get(`${side}_tax_value`);
      if (!!scheme !== !!value)
        throw new Error("Incomplete supplied identifier");
      return {
        version_ref: get(`${side}_version`),
        legal_name: get(`${side}_name`),
        billing_address: get(`${side}_address`),
        jurisdiction: get(`${side}_jurisdiction`),
        tax_identifiers: scheme ? [{ scheme, value }] : [],
      };
    };
    setBusy(scope);
    setError(undefined);
    setSnapshot(undefined);
    try {
      const fields: Omit<InvoiceBasis, "id"> = {
        period_id: draft.data.period.id,
        payer: draft.data.payer,
        seller: identity("seller"),
        buyer: identity("buyer"),
        approval_ref: get("approval_ref"),
        payment_terms: get("payment_terms"),
        currency: get("currency"),
        minor_unit_exponent: Number(get("exponent")),
        fx: {
          numerator: get("fx_numerator"),
          denominator: get("fx_denominator"),
          source_ref: get("fx_source"),
          effective_at: Date.parse(get("fx_time") + "Z") / 1000,
        },
        tax: {
          status: "assessed",
          treatment: get("tax_treatment"),
          decision_ref: get("tax_decision"),
          assessed_at: Date.parse(get("tax_time") + "Z") / 1000,
          numerator: get("tax_numerator"),
          denominator: get("tax_denominator"),
        },
        rounding_policy: "invoice_subtotal_then_tax_half_up",
      };
      const content = JSON.stringify(fields);
      if (attempt.current?.content !== content)
        attempt.current = {
          content,
          request: { id: crypto.randomUUID(), ...fields },
        };
      const record = await billing.invoiceBasis(
        tenant,
        attempt.current.request,
      );
      if (activeScope.current !== scope) return;
      setSavedBasis({ scope, record });
      setBasisId(record.id);
    } catch {
      if (activeScope.current === scope) setError(scope);
    } finally {
      if (activeScope.current === scope) setBusy(undefined);
    }
  };
  const capture = async () => {
    if (!draft || !basis || disabled || !current?.configured) return;
    const invoice = draft.id,
      basisKey = basis.id;
    if (
      snapshotAttempt.current?.invoice !== invoice ||
      snapshotAttempt.current?.basis !== basisKey
    )
      snapshotAttempt.current = {
        invoice,
        basis: basisKey,
        id: crypto.randomUUID(),
      };
    setBusy(scope);
    setError(undefined);
    setSnapshot(undefined);
    try {
      const record = await billing.invoiceSnapshot(tenant, {
        id: snapshotAttempt.current.id,
        invoice_id: invoice,
        basis_id: basisKey,
      });
      if (activeScope.current === scope) {
        setSnapshot({ scope, record });
        snapshotAttempt.current = null;
      }
    } catch {
      if (activeScope.current === scope) setError(scope);
    } finally {
      if (activeScope.current === scope) setBusy(undefined);
    }
  };
  return (
    <section
      className={styles.panel}
      aria-label={t("Invoice identity and assessed drafts")}
    >
      <details onToggle={(event) => setEnabled(event.currentTarget.open)}>
        <summary>{t("Invoice identity and assessed drafts")}</summary>
        <p>
          {t(
            "Record externally approved identity, tax and FX decisions only. Nothing here issues a statutory invoice, approves legal treatment, collects payment or changes accepted commercial terms.",
          )}
        </p>
        <Button
          disabled={busy === scope || loading}
          onClick={() => refresh((value) => value + 1)}
        >
          {t("Refresh invoice configuration")}
        </Button>
        {loading && <p role="status">{t("Loading invoice configuration…")}</p>}
        {error === scope && (
          <p role="alert">
            {t(
              "Invoice configuration failed or conflicted. Review references and supplied assessment; retrying unchanged input reuses the same request ID.",
            )}
          </p>
        )}
        {current && !current.configured && (
          <p>
            {t(
              "Commercial billing is not configured for this installation. No subscription price or usage balance is available.",
            )}
          </p>
        )}
        {current?.configured && (
          <>
            <Label htmlFor={draftSelect}>{t("Source unassessed draft")}</Label>
            <Select
              id={draftSelect}
              value={draftId}
              disabled={disabled}
              onChange={(event) => {
                setDraftId(event.target.value);
                setBasisId("");
                setSnapshot(undefined);
              }}
            >
              <option value="">{t("Choose an existing draft")}</option>
              {current.drafts.map((record) => (
                <option key={record.id} value={record.id}>
                  {date(record.created_at)} ·{" "}
                  {commercialAmount(
                    record.data.total_minor,
                    record.data.plan.currency,
                    record.data.plan.minor_unit_exponent,
                    language,
                  )}{" "}
                  · {record.id.slice(0, 8)}
                </option>
              ))}
            </Select>
            <div className={styles.actions}>
              <Button
                disabled={disabled || draftOffset === 0}
                onClick={() =>
                  setDraftOffset((value) => Math.max(0, value - 10))
                }
              >
                {t("Newer source drafts")}
              </Button>
              <Button
                disabled={disabled || current.drafts.length < 10}
                onClick={() => setDraftOffset((value) => value + 10)}
              >
                {t("Older source drafts")}
              </Button>
            </div>
            {draft && (
              <>
                <p>
                  {t("Source currency / minor-unit exponent")}:{" "}
                  {draft.data.plan.currency} /{" "}
                  {draft.data.plan.minor_unit_exponent}
                </p>
                <p>
                  {t("Invoice payer")}:{" "}
                  {t(
                    draft.data.payer === "sponsor"
                      ? "Contracted sponsor"
                      : "Customer",
                  )}
                </p>
                <TechnicalDetails
                  id={draft.id}
                  label={t("Source draft ID")}
                  name={t("Source unassessed draft")}
                />
                <TechnicalDetails
                  id={draft.data.period.id}
                  label={t("Period ID")}
                  name={t("Source unassessed draft")}
                />
              </>
            )}
            <details>
              <summary>{t("Record a new externally approved basis")}</summary>
              <p>
                {t(
                  "All decision fields are explicit. Ratios are exact integers, not decimal prices. Same-currency FX must be 1 / 1. Zero tax still requires an external assessment. This form supports one optional supplied tax identifier per party.",
                )}
              </p>
              <form onSubmit={(event) => void save(event)}>
                <fieldset className={styles.form} disabled={disabled || !draft}>
                  <legend>{t("Versioned invoice basis")}</legend>
                  <IdentityFields side="seller" />
                  <IdentityFields side="buyer" />
                  <Field
                    name="approval_ref"
                    label="Finance approval reference"
                  />
                  <Field name="payment_terms" label="Payment terms" multiline />
                  <Field
                    name="currency"
                    label="Invoice currency (ISO code)"
                    pattern="[A-Z]{3}"
                  />
                  <Field
                    name="exponent"
                    label="Invoice minor-unit exponent"
                    pattern="[0-6]"
                  />
                  <p>
                    {t("FX ratio (invoice major units per source major unit)")}
                  </p>
                  <Field
                    name="fx_numerator"
                    label="FX numerator"
                    pattern={positive}
                  />
                  <Field
                    name="fx_denominator"
                    label="FX denominator"
                    pattern={positive}
                  />
                  <Field name="fx_source" label="FX source reference" />
                  <Field
                    name="fx_time"
                    label="FX effective time (UTC)"
                    type="datetime-local"
                  />
                  <p>
                    {t(
                      "Only a single tax-exclusive, invoice-wide externally assessed ratio is supported. Mixed, inclusive, withholding or compound taxes need separate qualification.",
                    )}
                  </p>
                  <Field
                    name="tax_treatment"
                    label="Recorded tax treatment"
                    multiline
                  />
                  <Field name="tax_decision" label="Tax assessment reference" />
                  <Field
                    name="tax_time"
                    label="Tax assessment time (UTC)"
                    type="datetime-local"
                  />
                  <Field
                    name="tax_numerator"
                    label="Tax numerator"
                    pattern={nonnegative}
                  />
                  <Field
                    name="tax_denominator"
                    label="Tax denominator"
                    pattern={positive}
                  />
                  <p>
                    {t(
                      "Round the converted subtotal half up to invoice minor units, then calculate and round the assessed tax half up. Source usage lines remain in source currency.",
                    )}
                  </p>
                  <Input
                    id={assessmentId}
                    type="checkbox"
                    checked={assessed}
                    required
                    onChange={(event) => setAssessed(event.target.checked)}
                  />
                  <Label htmlFor={assessmentId}>
                    {t(
                      "I am recording an externally reviewed tax assessment, including any explicit zero rate; this action does not approve it.",
                    )}
                  </Label>
                  <Button type="submit" disabled={!assessed}>
                    {t("Record externally approved basis")}
                  </Button>
                </fieldset>
              </form>
            </details>
            {saved && (
              <p role="status">
                {t("External approval basis recorded. No invoice issued.")}
              </p>
            )}
            <Label htmlFor={basisSelect}>
              {t("Approved basis for this period and payer")}
            </Label>
            <Select
              id={basisSelect}
              value={basisId}
              disabled={disabled || !draft}
              onChange={(event) => {
                setBasisId(event.target.value);
                setSnapshot(undefined);
              }}
            >
              <option value="">{t("Choose an existing approved basis")}</option>
              {matching.map((record) => (
                <option key={record.id} value={record.id}>
                  {record.data.seller.legal_name} /{" "}
                  {record.data.buyer.legal_name} · {record.data.currency} ·{" "}
                  {record.id.slice(0, 8)}
                </option>
              ))}
            </Select>
            <p>
              {t(
                "Only bases matching the selected draft's period and payer are selectable. Records are paginated.",
              )}
            </p>
            <div className={styles.actions}>
              <Button
                disabled={disabled || basisOffset === 0}
                onClick={() =>
                  setBasisOffset((value) => Math.max(0, value - 10))
                }
              >
                {t("Newer invoice bases")}
              </Button>
              <Button
                disabled={disabled || current.bases.length < 10}
                onClick={() => setBasisOffset((value) => value + 10)}
              >
                {t("Older invoice bases")}
              </Button>
            </div>
            {basis && (
              <details>
                <summary>{t("Review exact approved basis")}</summary>
                <InvoiceBasisDetails record={basis} />
              </details>
            )}
            <Button
              disabled={disabled || !basis || !draft}
              onClick={() => void capture()}
            >
              {t("Create assessed draft snapshot")}
            </Button>
            {snapshot?.scope === scope && (
              <InvoiceSnapshotDetails
                snapshot={snapshot.record.data}
                recordedBy={snapshot.record.actor_id}
                recordedAt={snapshot.record.created_at}
              />
            )}
          </>
        )}
      </details>
    </section>
  );
}

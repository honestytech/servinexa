"use client";

import { useLocale } from "../../web/lib/i18n";
import {
  StatusBadge,
  Button,
  Card,
  Input,
  Label,
  MessageBar,
  LogIn,
  RefreshCw,
  LogOut,
  UserPlus,
  Copy,
  X,
  ClipboardCheck,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  useNotification,
} from "../../web/components/ui";

import { useEffect, useRef, useState } from "react";
import CreditManagement from "./credit-management";
import WhatsAppReviewScreen from "./whatsapp-review";
import LanguageSwitcher from "../../web/components/language-switcher";
import CustomerReview from "./customer-review";
import { Api, errorMessage, type DocumentApi } from "@servinexa/api-client";
import { beginSso, completeSso, ssoConfiguration } from "@servinexa/api-client";
import { OperatorApi, type OperatorCase } from "../lib/operator-api";
import {
  beginOperatorSso,
  completeOperatorSso,
  operatorSsoConfiguration,
} from "../lib/operator-auth";
import {
  emptyProfile,
  profileFields,
  type BusinessProfile,
  type VerificationStatus,
} from "../../web/lib/onboarding";

interface CustomerRow {
  customer_id: string;
  name: string;
  country: string | null;
  status: VerificationStatus | null;
  onboarding_missing?: boolean;
  legacy?: boolean;
}
interface Invite {
  email: string;
  role: string;
  token: string | null;
}

export default function OperatorPortal() {
  const canonical = process.env.NEXT_PUBLIC_SERVINEXA_SINGLE_HOST === "true";
  const { t: ui, language: interfaceLanguage, date: uiDate } = useLocale();
  const [api, setApi] = useState<DocumentApi | null>(null),
    [token, setToken] = useState("");
  const [sso, setSso] = useState(false),
    [development, setDevelopment] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [whatsAppReviewOpen, setWhatsAppReviewOpen] = useState(false);
  const [ssoProvider, setSsoProvider] = useState("");
  const [sessionExpires, setSessionExpires] = useState<number>();
  const generation = useRef(0);
  const [customers, setCustomers] = useState<CustomerRow[]>([]),
    [selected, setSelected] = useState<OperatorCase | null>(null);
  const [profile, setProfile] = useState<BusinessProfile>(emptyProfile),
    [creating, setCreating] = useState(false);
  const [offset, setOffset] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const setNotice = useNotification();

  const [invite, setInvite] = useState<Invite | null>(null);
  const dirty =
    creating && Object.values(profile).some((value) => value.trim());
  function confirmLeave() {
    return (
      !dirty ||
      window.confirm(ui("Discard unsaved customer registration details?"))
    );
  }
  async function run(operation: () => Promise<void>) {
    if (busy) return;
    const attempt = generation.current;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await operation();
    } catch (err) {
      if (attempt === generation.current) setError(errorMessage(err));
    } finally {
      if (attempt === generation.current) setBusy(false);
    }
  }
  async function connect(credential: string) {
    const attempt = generation.current;
    const client = canonical
      ? new OperatorApi(credential)
      : new Api(credential);
    const identity = await client.request<{ session_expires_at?: number }>(
      "/operator/me",
    );
    const response = await client.request<{ items: CustomerRow[] }>(
      "/customers?limit=50&offset=0",
    );
    if (attempt !== generation.current) {
      if (client instanceof OperatorApi) client.invalidate();
      return;
    }
    setApi(client);
    setSessionExpires(identity.session_expires_at);
    setCustomers(response.items);
    setToken("");
    setOffset(0);
  }
  useEffect(() => {
    const configuration = (
      canonical ? operatorSsoConfiguration() : ssoConfiguration()
    )
      .then((config) => {
        setSso(config.configured);
        setSsoProvider(config.provider ?? "");
        setDevelopment(config.development);
        return config;
      })
      .catch((err) => setError(errorMessage(err)));
    void configuration
      .then((config) =>
        canonical
          ? completeOperatorSso(config ?? undefined)
          : completeSso(config ?? undefined),
      )
      .then((credential) => {
        if (credential) return run(async () => connect(credential));
      })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setAuthReady(true));
  }, []);
  function clearSession() {
    generation.current++;
    if (api instanceof OperatorApi) api.invalidate();
    setBusy(false);
    setApi(null);
    setWhatsAppReviewOpen(false);
    setSessionExpires(undefined);
    setCustomers([]);
    setSelected(null);
    setCreating(false);
    setProfile(emptyProfile);
    setInvite(null);
    setToken("");
    setError("");
    setNotice("");
  }
  useEffect(() => {
    if (sessionExpires === undefined) return;
    const timer = setTimeout(
      () => {
        clearSession();
        setError("Your session expired. Sign in again.");
      },
      Math.max(0, sessionExpires * 1000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [sessionExpires]);
  useEffect(() => {
    document.getElementById("page-title")?.focus();
  }, [selected?.customer_id, api, creating, whatsAppReviewOpen]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function adopt(record: OperatorCase) {
    setSelected(record);
    setCreating(false);
    setInvite(null);
  }
  async function refresh(page = offset) {
    if (!api) return;
    const response = await api.request<{ items: CustomerRow[] }>(
      `/customers?limit=50&offset=${page}`,
    );
    setCustomers(response.items);
    setOffset(page);
  }

  if (api && whatsAppReviewOpen)
    return (
      <main id="main-content">
        <LanguageSwitcher />
        <Button onClick={() => setWhatsAppReviewOpen(false)}>
          {interfaceLanguage === "fr"
            ? "Retour à l’administration"
            : "Back to administration"}
        </Button>
        <WhatsAppReviewScreen api={api} />
      </main>
    );

  if (!api)
    return (
      <main id="main-content" className="catalogue-page">
        <section className="login-form onboarding-login">
          <LanguageSwitcher />
          <span className="eyebrow">{ui("SERVINEXA · OPERATOR")}</span>
          <h1 id="page-title" tabIndex={-1}>
            {ui("Customer administration")}
          </h1>
          <p>
            {ui(
              "Restricted operator deployment. Customer credentials cannot grant operator access.",
            )}
          </p>
          {!authReady && !busy && (
            <p role="status">{ui("Checking your session...")}</p>
          )}
          {busy && (
            <p role="status">{ui("Connecting to the operator portal...")}</p>
          )}
          {error && (
            <MessageBar className="alert error" role="alert">
              {ui(error)}
            </MessageBar>
          )}
          {authReady && sso && (
            <Button
              icon={<LogIn />}
              className="primary full"
              disabled={busy}
              onClick={() => void run(canonical ? beginOperatorSso : beginSso)}
            >
              {ssoProvider === "google"
                ? ui("Sign in with Google")
                : ui("Sign in with operator SSO")}
            </Button>
          )}
          {authReady && canonical && !sso && !development && !busy && (
            <p>
              {ui(
                "Operator sign-in is unavailable. Configure a canonical identity provider before continuing.",
              )}
            </p>
          )}
          {authReady && development && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => connect(token));
              }}
            >
              <Label>
                {ui("Development operator token")}
                <Input
                  type="password"
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  autoComplete="off"
                  required
                />
              </Label>
              <Button
                icon={<LogIn />}
                className="primary full"
                disabled={busy || !token.trim()}
              >
                {ui("Connect operator portal")}
              </Button>
            </form>
          )}
        </section>
      </main>
    );
  return (
    <main id="main-content" className="catalogue-page">
      <header className="catalogue-topbar">
        <strong>{ui("Servinexa · Administration")}</strong>
        <div className="button-row">
          <LanguageSwitcher />
          <Button
            icon={<RefreshCw />}
            className="secondary"
            disabled={busy}
            onClick={() => void run(async () => refresh())}
          >
            {ui("Refresh customers")}
          </Button>
          <Button
            icon={<LogOut />}
            className="secondary"
            disabled={busy}
            onClick={() => {
              if (!confirmLeave()) return;
              if (sessionExpires === undefined) {
                clearSession();
                return;
              }
              void run(async () => {
                const attempt = generation.current;
                if (api instanceof OperatorApi) {
                  try {
                    await api.signOut();
                  } catch {
                    throw new Error(
                      "Sign out could not be confirmed. Retry before closing this page.",
                    );
                  }
                }
                if (attempt === generation.current) clearSession();
              });
            }}
          >
            {ui("Sign out")}
          </Button>
        </div>
      </header>
      <div className="catalogue-content">
        {canonical && api instanceof OperatorApi && (
          <Button
            onClick={() => {
              if (confirmLeave()) setWhatsAppReviewOpen(true);
            }}
          >
            {interfaceLanguage === "fr"
              ? "Test WhatsApp pour l’examen Meta"
              : "WhatsApp App Review test"}
          </Button>
        )}
        <div className="section-heading">
          <h1 id="page-title" tabIndex={-1}>
            {selected
              ? selected.profile.name
              : creating
                ? ui("Register customer")
                : ui("Customer onboarding")}
          </h1>
          <Button
            icon={<UserPlus />}
            className="primary"
            disabled={busy || creating}
            onClick={() => {
              setSelected(null);
              setCreating(true);
              setProfile(emptyProfile);
              setInvite(null);
            }}
          >
            {ui("Onboard new customer")}
          </Button>
        </div>
        <p>
          {ui(
            canonical
              ? "This portal records external workspace approval, configures commercial terms and controls scoped Production releases when configured. Sandbox signup is self-service."
              : "This portal reviews customer verification and manages individual AI credits. USSD apps and menu editing live in the separate customer deployment.",
          )}
        </p>
        {busy && <p role="status">{ui("Processing operator request...")}</p>}
        {error && (
          <MessageBar className="alert error" role="alert">
            {ui(error)}
          </MessageBar>
        )}
        {invite && (
          <Card as="section" className="card">
            <h2>{ui("Invitation recorded")}</h2>
            <p>
              {invite.email} · {ui(invite.role)}
              {ui(
                canonical
                  ? ". Membership was recorded. Invitation delivery and customer credential issuance are unavailable; production access remains blocked."
                  : ". The user can sign in to the customer portal with their verified SSO email. No email has been sent automatically.",
              )}
            </p>
            {invite.token && (
              <>
                <p className="muted">
                  {ui(
                    "Development-only credential, shown once. Copy it before leaving this screen.",
                  )}
                </p>
                <Label>
                  {ui("Development customer token")}
                  <Input
                    type="password"
                    readOnly
                    value={invite.token}
                    autoComplete="off"
                  />
                </Label>
                <Button
                  icon={<Copy />}
                  className="secondary"
                  onClick={() =>
                    void run(async () => {
                      await navigator.clipboard.writeText(invite.token!);
                      setNotice("Development credential copied.");
                    })
                  }
                >
                  {ui("Copy development credential")}
                </Button>
              </>
            )}
          </Card>
        )}
        {creating && (
          <Card as="section" className="card">
            <div className="card-heading">
              <h2>{ui("Register business")}</h2>
              <Button
                icon={<X />}
                className="secondary"
                disabled={busy}
                onClick={() => {
                  if (confirmLeave()) {
                    setCreating(false);
                    setProfile(emptyProfile);
                  }
                }}
              >
                {ui("Cancel onboarding")}
              </Button>
            </div>
            {canonical && (
              <p>
                {ui(
                  "Only the tenant name is created here. Developer access and Production approval are separate. No invitation or customer credential is issued.",
                )}
              </p>
            )}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  const result = await api.request<{
                    customer: OperatorCase;
                    invitation: Invite | null;
                  }>(
                    "/customers",
                    canonical ? { name: profile.name } : profile,
                  );
                  adopt(result.customer);
                  setInvite(result.invitation);
                  await refresh(0);
                  setNotice(
                    canonical
                      ? "Tenant created without Developer credentials. Production requires separate operator approval."
                      : "Customer created with a generated UID. Production access is blocked until approval.",
                  );
                });
              }}
            >
              <fieldset disabled={busy}>
                {profileFields
                  .filter((field) => !canonical || field.key === "name")
                  .map((field) => (
                    <Label key={field.key}>
                      {ui(field.label)}
                      <Input
                        type={
                          field.key === "representative_email"
                            ? "email"
                            : "text"
                        }
                        required
                        maxLength={field.max}
                        value={profile[field.key]}
                        onChange={(event) =>
                          setProfile({
                            ...profile,
                            [field.key]:
                              field.key === "country"
                                ? event.target.value.toUpperCase()
                                : event.target.value,
                          })
                        }
                      />
                    </Label>
                  ))}
                <Button icon={<UserPlus />} className="primary">
                  {ui(
                    canonical
                      ? "Create tenant"
                      : "Create customer and onboarding invitation",
                  )}
                </Button>
              </fieldset>
            </form>
          </Card>
        )}
        {!selected && !creating && (
          <>
            {!customers.length && (
              <p className="empty-state" role="status">
                {ui("No customers on this page.")}
              </p>
            )}
            <section
              className="app-card-grid"
              aria-label={ui("Customer verification queue")}
            >
              {customers.map((customer) => (
                <Card
                  as="article"
                  className="app-card"
                  key={customer.customer_id}
                >
                  {customer.status ? (
                    <StatusBadge status={customer.status} />
                  ) : (
                    <p>{ui("Onboarding record unavailable")}</p>
                  )}
                  <h2>{customer.name}</h2>
                  <p>
                    {customer.onboarding_missing
                      ? ui("Business profile metadata is unavailable.")
                      : customer.country ||
                        ui("Deployment-managed customer")}{" "}
                    {customer.legacy && ui("· Existing access preserved")}
                  </p>
                  <code className="integration-id">{customer.customer_id}</code>
                  <Button
                    icon={<ClipboardCheck />}
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void run(async () =>
                        adopt(
                          await api.request(
                            `/customers/${customer.customer_id}`,
                          ),
                        ),
                      )
                    }
                  >
                    {ui("Review ")}
                    {customer.name}
                  </Button>
                </Card>
              ))}
            </section>
            <div className="button-row">
              <Button
                icon={<ChevronLeft />}
                className="secondary"
                disabled={busy || offset === 0}
                onClick={() =>
                  void run(async () => refresh(Math.max(0, offset - 50)))
                }
              >
                {ui("Previous customers")}
              </Button>
              <Button
                icon={<ChevronRight />}
                className="secondary"
                disabled={busy || customers.length < 50}
                onClick={() => void run(async () => refresh(offset + 50))}
              >
                {ui("Next customers")}
              </Button>
            </div>
          </>
        )}
        {selected && (
          <>
            <div className="section-heading">
              <Button
                icon={<ArrowLeft />}
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setSelected(null);
                  setInvite(null);
                }}
              >
                {ui("Back to customers")}
              </Button>
              <Button
                icon={<RefreshCw />}
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () =>
                    adopt(
                      await api.request(`/customers/${selected.customer_id}`),
                    ),
                  )
                }
              >
                {ui("Refresh customer")}
              </Button>
            </div>
            <div className="catalogue-note" role="status">
              <div className="verification-summary">
                <StatusBadge status={selected.status} /> ·{" "}
                <StatusBadge
                  status={selected.production_allowed ? "approved" : "blocked"}
                >
                  {ui("Production ")}
                  {selected.production_allowed ? ui("allowed") : ui("blocked")}
                </StatusBadge>{" "}
                {ui(" · Next review ")}
                {uiDate(selected.review_due_at, true)} ·{" "}
                <code className="integration-id">{selected.customer_id}</code>
              </div>
            </div>
            <CustomerReview
              api={api}
              selected={selected}
              busy={busy}
              run={run}
              adopt={adopt}
              refresh={() => refresh()}
              setNotice={setNotice}
              setInvite={setInvite}
              canonical={canonical}
            />
            <CreditManagement
              api={api}
              record={selected}
              busy={busy}
              run={run}
              onNotice={setNotice}
              unavailable={canonical}
            />
            <Card as="section" className="card onboarding-history">
              <h2>{ui("Audited verification history")}</h2>
              {canonical && (
                <p>
                  {ui(
                    "Verification history is not exposed by the canonical operator API. Decisions are audited by the backend.",
                  )}
                </p>
              )}
              {!canonical && !selected.events?.length && (
                <p className="empty-state">
                  {ui("No verification activity recorded.")}
                </p>
              )}
              {selected.events?.map((event) => (
                <article key={event.id}>
                  <strong>{event.action}</strong>
                  <p>{event.reason || ui("Recorded activity.")}</p>
                  <small>
                    {event.actor} ·{" "}
                    {new Date(event.created_at * 1000).toLocaleString(
                      interfaceLanguage === "fr" ? "fr-CD" : "en-US",
                    )}
                  </small>
                </article>
              ))}
            </Card>
          </>
        )}
      </div>
    </main>
  );
}

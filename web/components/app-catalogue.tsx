"use client";

import { useLocale } from "../lib/i18n";
import {
  Badge,
  Button,
  Card,
  DialogButton,
  Input,
  Label,
  MessageBar,
  Modal,
  Select,
  StatusBadge,
  Textarea,
  useNotification,
} from "./ui";

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Copy,
  Layers,
  LoaderCircle,
  LogOut,
  Plus,
  RefreshCw,
  Smartphone,
  X,
  ShieldCheck,
} from "lucide-react";
import { errorMessage, type ApplicationApi } from "../lib/api";
import {
  DraftNotSavedError,
  RecoveryEndedError,
} from "../lib/control-workspace";
import {
  generateId,
  validateMenu,
  type Application,
  type Identity,
  type MenuConfig,
} from "../lib/menu";
import { ServinexaMark, ServinexaWordmark } from "./brand-mark";
import { TemplateText } from "./template-text";
import {
  parseExperience,
  parseJson,
  type ApplicationEnvironment,
  type StudioTemplateGuide,
} from "@servinexa/contracts";
import {
  appEnvironment,
  EnvironmentBadge,
  EnvironmentSelect,
  sandboxGuidance,
  sandboxScope,
  productionGuidance,
  providerGuidance,
} from "./application-environment";

/** Localized labels for the source-owned business choices a guided starter exposes. */
const guidedChoiceLabels: Record<string, { label: string; hint: string }> = {
  business_name: {
    label: "Business name shown to shoppers",
    hint: "For example, the name customers know you by.",
  },
  contact_details: {
    label: "Contact details shown to shoppers",
    hint: "Phone, email or opening hours customers can use to reach you.",
  },
};
export type PendingDraftApp = {
  id: string;
  name: string;
  description: string;
  reason: string;
  outcome: "rejected" | "unconfirmed";
  attempt?: string;
};
type ExperienceOption = {
  name: string;
  definition?: string;
  guide?: StudioTemplateGuide;
};
function guidedChoices(option: ExperienceOption | undefined) {
  if (!option?.guide || !option.definition) return [];
  try {
    const variables = parseExperience(parseJson(option.definition)).variables;
    return option.guide.choices.filter(
      (key) =>
        Object.hasOwn(guidedChoiceLabels, key) &&
        variables[key]?.type === "string",
    );
  } catch {
    return [];
  }
}

export function CreateAppDialog({
  api,
  identity,
  apps,
  onClose,
  onCreated,
  canonical = false,
  pending,
  onPending,
  onAbandoned,
}: {
  api: ApplicationApi;
  identity: Identity;
  apps: Application[];
  onClose: () => void;
  onCreated: (app: Application) => void;
  canonical?: boolean;
  /** An app created earlier whose first draft is not confirmed yet. */
  pending?: PendingDraftApp;
  onPending?: (pending: PendingDraftApp | undefined) => void;
  /** Recovery stopped: the created app stays, without a confirmed draft. */
  onAbandoned?: (app: Application | undefined, message?: string) => void;
}) {
  const { t: ui } = useLocale();
  const [name, setName] = useState(pending?.name ?? "");
  const [shortCode, setShortCode] = useState("");
  const [description, setDescription] = useState(pending?.description ?? "");
  const [mode, setMode] = useState<"clone" | "starter" | "experience">(
    canonical ? "experience" : apps.length ? "clone" : "starter",
  );
  const [experiences, setExperiences] = useState<ExperienceOption[]>([]);
  const [experienceIndex, setExperienceIndex] = useState("");
  const [choiceValues, setChoiceValues] = useState<Record<string, string>>({});
  const [recoveryReason, setRecoveryReason] = useState(pending?.reason ?? "");
  const retryApplication = pending?.id ?? "";
  // An unconfirmed save is only ever re-read, so its form stays locked.
  const reconcile = pending?.outcome === "unconfirmed";
  const selectedExperience =
    experienceIndex === "" ? undefined : experiences[Number(experienceIndex)];
  const choiceKeys = guidedChoices(selectedExperience);
  useEffect(() => {
    let active = true;
    if (canonical)
      void api
        .request<{ items: ExperienceOption[] }>("/templates")
        .then((result) => {
          if (active) {
            setExperiences(result.items);
            if (!result.items.length)
              setMode((current) =>
                current === "experience" ? "starter" : current,
              );
          }
        })
        .catch((error) => {
          if (active) setError(errorMessage(error));
        });
    return () => {
      active = false;
    };
  }, [api, canonical]);
  const [template, setTemplate] = useState("");
  const [welcome, setWelcome] = useState("");
  const [exitInput, setExitInput] = useState("");
  const [exitLabel, setExitLabel] = useState("");
  const [goodbye, setGoodbye] = useState("");
  const [closing, setClosing] = useState("");
  const [invalid, setInvalid] = useState("");
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [starterIds] = useState(() => {
    const welcome = generateId("node");
    return { welcome, goodbye: generateId("node", { [welcome]: true }) };
  });
  const starter: MenuConfig = {
    name,
    start: starterIds.welcome,
    invalid_choice_text: invalid,
    closing_text: closing,
    variables: {},
    nodes: {
      [starterIds.welcome]: {
        name: ui("Welcome step"),
        title: welcome,
        end_of_session: false,
        choices: [
          {
            input: exitInput,
            label: exitLabel,
            target: starterIds.goodbye,
            enabled: true,
          },
        ],
      },
      [starterIds.goodbye]: {
        name: ui("Goodbye step"),
        title: goodbye,
        end_of_session: true,
        choices: [],
      },
    },
  };
  const starterReady =
    !!welcome.trim() &&
    !!exitLabel.trim() &&
    !!goodbye.trim() &&
    !validateMenu(starter).length;
  const ready =
    identity.role === "admin" &&
    !!name.trim() &&
    (canonical || /^\d{1,16}$/.test(shortCode)) &&
    (mode === "clone"
      ? apps.some(
          (app) =>
            app.id === template && app.customer_id === identity.customer.id,
        )
      : mode === "experience"
        ? experienceIndex !== "" &&
          choiceKeys.every((key) => !!choiceValues[key]?.trim())
        : starterReady && approved);
  /** Ends recovery after exposing the existing app in the catalogue. */
  async function endRecovery(id: string, message?: string) {
    let app: Application | undefined;
    try {
      app = await api.request<Application>(`/apps/${id}`);
      if (app.customer_id !== identity.customer.id) app = undefined;
    } catch {
      app = undefined;
    }
    onPending?.(undefined);
    setRecoveryReason("");
    onAbandoned?.(app, message);
  }
  async function abandon() {
    if (!pending || busy) return;
    setBusy(true);
    try {
      await endRecovery(pending.id);
    } finally {
      setBusy(false);
    }
  }
  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (!(ready || reconcile) || busy) return;
    setBusy(true);
    setError("");
    try {
      const app = await api.request<Application>(
        "/apps",
        reconcile
          ? {
              retry_application_id: retryApplication,
              retry_mode: "reconcile",
              ...(pending?.attempt ? { retry_attempt: pending.attempt } : {}),
            }
          : {
              ...(retryApplication
                ? { retry_application_id: retryApplication, retry_mode: "save" }
                : {}),
              name,
              ...(!canonical ? { short_code: shortCode } : {}),
              description,
              ...(mode === "clone"
                ? { template_application_id: template }
                : mode === "experience"
                  ? {
                      template: Number(experienceIndex),
                      ...(choiceKeys.length
                        ? {
                            template_choices: Object.fromEntries(
                              choiceKeys.map((key) => [
                                key,
                                choiceValues[key]!.trim(),
                              ]),
                            ),
                          }
                        : {}),
                    }
                  : { menu: starter }),
            },
      );
      if (app.customer_id !== identity.customer.id)
        throw new Error(
          "Backend returned an app outside the current customer.",
        );
      onPending?.(undefined);
      setRecoveryReason("");
      onCreated(app);
    } catch (err) {
      if (err instanceof DraftNotSavedError) {
        // Kept by the parent so closing and reopening resumes this same app.
        const reason = errorMessage(err);
        onPending?.({
          id: err.application_id,
          name: retryApplication ? (pending?.name ?? name) : name,
          description: retryApplication
            ? (pending?.description ?? description)
            : description,
          reason,
          outcome: err.outcome,
          ...(err.attempt ? { attempt: err.attempt } : {}),
        });
        setRecoveryReason(reason);
      } else if (err instanceof RecoveryEndedError) {
        // Only the pending app's own terminal state ends recovery; the app is
        // shown in the catalogue first. Other failures keep recovery.
        await endRecovery(err.application_id, errorMessage(err));
      } else {
        setRecoveryReason("");
        setError(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  }
  const starterField = (value: string, setter: (text: string) => void) => ({
    value,
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => {
      setter(event.target.value);
      setApproved(false);
    },
  });
  return (
    <Modal
      busy={busy}
      onClose={onClose}
      className="publish-dialog create-app-dialog"
      aria-labelledby="create-app-title"
      aria-describedby="create-app-description"
    >
      <form onSubmit={create}>
        <div className="section-heading">
          <h2 id="create-app-title">{ui("Create a customer-owned app")}</h2>
          <Button
            type="button"
            className="icon-button"
            aria-label={ui("Close create app")}
            disabled={busy}
            onClick={onClose}
          >
            <X size={18} />
          </Button>
        </div>
        <p id="create-app-description">
          {ui("Creates an independent draft for ")}
          {identity.customer.name}
          {ui(
            ". It does not publish, activate, or provision a telco shortcode.",
          )}
        </p>
        {canonical && <EnvironmentBadge environment="sandbox" />}
        <fieldset disabled={busy || reconcile}>
          <Label>
            {ui("App name")}
            <Input
              value={name}
              maxLength={120}
              readOnly={!!retryApplication}
              onChange={(event) => {
                setName(event.target.value);
                setApproved(false);
              }}
              required
            />
          </Label>
          {!canonical && (
            <>
              <Label>
                {ui("Assigned shortcode")}
                <Input
                  inputMode="numeric"
                  aria-describedby="create-code-help"
                  pattern="[0-9]{1,16}"
                  maxLength={16}
                  value={shortCode}
                  onChange={(event) => setShortCode(event.target.value)}
                  required
                />
              </Label>
              <p id="create-code-help" className="muted small">
                {ui(
                  "1–16 digits, globally unique and immutable after creation. Only use a code assigned to your service.",
                )}
              </p>
            </>
          )}
          {canonical && (
            <p className="muted small">
              {ui(sandboxGuidance)}. {ui(sandboxScope)}
            </p>
          )}
          <Label>
            {ui("Description")}
            <Textarea
              rows={2}
              maxLength={1000}
              value={description}
              readOnly={!!retryApplication}
              onChange={(event) => setDescription(event.target.value)}
            />
          </Label>
          <Label>
            {ui("Menu source")}
            <Select
              value={mode}
              onChange={(event) => {
                setMode(
                  event.target.value as "clone" | "starter" | "experience",
                );
                setApproved(false);
              }}
            >
              <option value="clone" disabled={!apps.length}>
                {ui("Clone one of my apps")}
              </option>
              <option value="starter">
                {ui("Write and approve my starter")}
              </option>
              {canonical && (
                <option value="experience">{ui("Experience template")}</option>
              )}
            </Select>
          </Label>
          {mode === "clone" ? (
            <>
              <Label>
                {ui("Clone from my app")}
                <Select
                  value={template}
                  onChange={(event) => setTemplate(event.target.value)}
                  required
                >
                  <option value="">{ui("Choose your source app")}</option>
                  {apps.map((app) => (
                    <option key={app.id} value={app.id}>
                      {app.name} · {app.short_code}
                    </option>
                  ))}
                </Select>
              </Label>
              <p className="muted small">
                <Copy size={13} />{" "}
                {ui(
                  " The backend clones this app’s menu exactly. The source app remains unchanged.",
                )}
              </p>
            </>
          ) : mode === "experience" ? (
            <>
              <Label>
                {ui("Experience template")}
                <Select
                  aria-label={ui("Experience template")}
                  value={experienceIndex}
                  required
                  onChange={(event) => {
                    setExperienceIndex(event.target.value);
                    setChoiceValues({});
                  }}
                >
                  <option value="">
                    {ui("Choose an experience template")}
                  </option>
                  {experiences.map((item, index) => (
                    <option key={index} value={index}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </Label>
              {selectedExperience?.guide?.kind === "whatsapp_commerce" && (
                <div className="starter-fields">
                  <h3>{ui("Your business details")}</h3>
                  <p className="muted small">
                    {ui(
                      "This WhatsApp shop starter points shoppers to your existing Meta catalog and explains that a sent cart is a purchase request, not a confirmed order, stock reservation or payment. You can change all text later; advanced canvas editing is optional.",
                    )}
                  </p>
                  <p className="muted small">
                    {ui(
                      "Before shoppers use it, connect your catalog to your WhatsApp number in Meta and make sure the catalog is visible and the cart is enabled for that number.",
                    )}
                  </p>
                  {choiceKeys.map((key) => (
                    <Label key={key}>
                      {ui(guidedChoiceLabels[key]!.label)}
                      <Input
                        required
                        maxLength={256}
                        value={choiceValues[key] ?? ""}
                        placeholder={ui(guidedChoiceLabels[key]!.hint)}
                        onChange={(event) =>
                          setChoiceValues((current) => ({
                            ...current,
                            [key]: event.target.value,
                          }))
                        }
                      />
                    </Label>
                  ))}
                </div>
              )}
              <p className="muted small">
                {ui(
                  "Templates create independent editable drafts. Configure your content, prices and API integrations before use. No real request or payment is sent when creating an app.",
                )}
              </p>
            </>
          ) : (
            <>
              <div className="starter-fields">
                <h3>{ui("Your exact starter content")}</h3>
                <p className="muted small">
                  {ui(
                    "A minimal welcome → exit → goodbye graph. All customer-visible text is supplied and approved by you; no observed upstream menu is changed.",
                  )}
                </p>
                <Label>
                  {ui("Welcome menu text")}
                  <Textarea
                    rows={3}
                    {...starterField(welcome, setWelcome)}
                    required
                  />
                </Label>
                <div className="form-grid">
                  <Label>
                    {ui("Exit option input")}
                    <Input
                      {...starterField(exitInput, setExitInput)}
                      required
                    />
                  </Label>
                  <Label>
                    {ui("Exit option label")}
                    <Input
                      {...starterField(exitLabel, setExitLabel)}
                      required
                    />
                  </Label>
                </div>
                <Label>
                  {ui("Goodbye menu text")}
                  <Textarea
                    rows={2}
                    {...starterField(goodbye, setGoodbye)}
                    required
                  />
                </Label>
                {!canonical && (
                  <>
                    <Label>
                      {ui("Closing response")}
                      <Textarea
                        rows={2}
                        {...starterField(closing, setClosing)}
                        required
                      />
                    </Label>
                    <Label>
                      {ui("Invalid-choice response")}
                      <Textarea
                        rows={2}
                        {...starterField(invalid, setInvalid)}
                      />
                    </Label>
                  </>
                )}
                <div className="starter-preview">
                  <strong>{ui("Exact content review")}</strong>
                  <div>
                    <TemplateText text={welcome} variables={{}} />
                  </div>
                  <div className="exact-text">
                    {exitInput} {exitLabel}
                  </div>
                  <hr />
                  <div>
                    <TemplateText text={goodbye} variables={{}} />
                  </div>
                  <div>
                    <TemplateText text={closing} variables={{}} />
                  </div>
                  <div>
                    <TemplateText text={invalid} variables={{}} />
                  </div>
                </div>
                <Label className="checkbox-label">
                  <Input
                    type="checkbox"
                    checked={approved}
                    disabled={!starterReady}
                    onChange={(event) => setApproved(event.target.checked)}
                  />{" "}
                  {ui(" I approve this exact starter menu for my new app.")}
                </Label>
              </div>
            </>
          )}
        </fieldset>
        {recoveryReason && (
          <div className="inline-error" role="alert">
            {ui(
              reconcile
                ? "The app was created, but Studio could not confirm its draft: {0} Select Check saved draft to see whether it arrived, or stop recovery. Nothing will be sent again."
                : "The app was created, but its draft was not confirmed: {0} Correct the details if needed and select Create again to finish this same app. No other app will be created.",
              { 0: ui(recoveryReason) },
            )}
          </div>
        )}
        {error && (
          <div className="inline-error" role="alert">
            {ui(error)}
          </div>
        )}
        <div className="dialog-actions">
          <Button
            icon={<X />}
            type="button"
            className="secondary"
            disabled={busy}
            onClick={onClose}
          >
            {ui("Cancel")}
          </Button>
          {pending && (
            <Button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void abandon()}
            >
              {ui("Stop recovery")}
            </Button>
          )}
          <Button className="primary" disabled={!(ready || reconcile) || busy}>
            {busy ? (
              <LoaderCircle size={16} className="spin" />
            ) : (
              <Plus size={16} />
            )}{" "}
            {ui(reconcile ? "Check saved draft" : " Create draft app")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default function AppCatalogue({
  api,
  identity,
  apps,
  onApps,
  onSelect,
  onLogout,
  busy,
  error,
  languageControl,
  onOnboarding,
  canonical = false,
  environment = "sandbox",
  onEnvironment,
  commercial,
}: {
  api: ApplicationApi;
  identity: Identity;
  apps: Application[] | null;
  onApps: (apps: Application[]) => void;
  onSelect: (app: Application) => void;
  onLogout: () => void;
  busy: boolean;
  error: string;
  languageControl: React.ReactNode;
  onOnboarding?: () => void;
  canonical?: boolean;
  environment?: ApplicationEnvironment;
  onEnvironment?: (environment: ApplicationEnvironment) => void;
  commercial?: React.ReactNode;
}) {
  const { t: ui } = useLocale();
  const production = canonical && environment === "production";
  const visibleApps = apps?.filter(
    (app) =>
      app.customer_id === identity.customer.id &&
      (!canonical || appEnvironment(app) === environment),
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [pendingDraft, setPendingDraft] = useState<PendingDraftApp>();
  const setNotice = useNotification();
  const generation = useRef(0);
  const onAppsRef = useRef(onApps);
  onAppsRef.current = onApps;
  async function load(current: number) {
    setLoading(true);
    setLoadError("");
    try {
      const response = await api.request<{ items: Application[] }>(
        canonical ? `/apps?environment=${environment}` : "/apps",
      );
      if (current !== generation.current) return;
      onAppsRef.current(
        response.items.filter(
          (app) => app.customer_id === identity.customer.id,
        ),
      );
    } catch (err) {
      if (current === generation.current) setLoadError(errorMessage(err));
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }
  useEffect(() => {
    const current = ++generation.current;
    void load(current);
    return () => {
      generation.current++;
    };
    // The unscoped client and customer identify this catalogue request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, identity.customer.id, canonical, environment]);
  return (
    <main id="main-content" tabIndex={-1} className="catalogue-page">
      <header className="catalogue-topbar">
        <div className="brand">
          <span className="brand-icon">
            <ServinexaMark size={32} />
          </span>
          <span>
            <ServinexaWordmark />
            <small>{ui("Workflow orchestration")}</small>
          </span>
        </div>
        <div className="topbar-right">
          {languageControl}
          <Badge className="role-badge" color="brand">
            {ui(identity.role === "admin" ? "Developer" : identity.role)}
          </Badge>
          <Button
            className="icon-button"
            aria-label={ui("Sign out")}
            title={ui("Sign out")}
            disabled={busy}
            onClick={onLogout}
          >
            <LogOut size={18} />
          </Button>
        </div>
      </header>
      <div className="catalogue-content">
        <div className="catalogue-hero">
          <div>
            <span className="eyebrow">
              <Layers size={13} /> {identity.customer.name}
            </span>
            <h1 id="page-title" tabIndex={-1}>
              {ui("My apps")}
              <span className="heading-dot">.</span>
            </h1>
            <p>
              {ui(
                "Your applications, your menus, your workflows. Open an app to design and manage its own USSD experience.",
              )}
            </p>
          </div>
          <div className="catalogue-actions">
            {canonical && (
              <EnvironmentSelect
                value={environment}
                disabled={busy}
                onChange={(value) => onEnvironment?.(value)}
              />
            )}
            <Button
              className="secondary"
              disabled={loading || busy}
              onClick={() => void load(++generation.current)}
            >
              <RefreshCw size={15} className={loading ? "spin" : ""} />{" "}
              {ui(" Refresh apps")}
            </Button>
            <DialogButton
              className="primary"
              disabled={
                identity.role !== "admin" ||
                busy ||
                loading ||
                !!loadError ||
                production
              }
              onClick={() => setCreateOpen(true)}
            >
              <Plus size={16} /> {ui(" Create app")}
            </DialogButton>
          </div>
        </div>
        <div className="catalogue-note">
          <Smartphone size={18} />
          <p>
            {ui(
              production
                ? productionGuidance
                : canonical
                  ? sandboxGuidance
                  : "Shortcodes identify your apps. Creating or activating an app does not provision a telco code. Use only assigned codes; shortcode ownership cannot be reassigned here.",
            )}
          </p>
        </div>
        {canonical && (
          <p className="muted">
            {ui(
              production
                ? "Promote an immutable sandbox version from Versions / Audit to create a production draft."
                : sandboxScope,
            )}
          </p>
        )}
        {production && <p className="muted small">{ui(providerGuidance)}</p>}
        {onOnboarding && (!canonical || production) && (
          <div className="catalogue-note">
            <p>
              {ui(
                canonical ? "Production access: " : "Business verification: ",
              )}
              {canonical
                ? ui("Contact Servinexa when you are ready to go live.")
                : identity.production_allowed === false
                  ? ui(
                      canonical
                        ? "approval required before production activation"
                        : "approval required before production activation or publication",
                    )
                  : ui("production access enabled")}
              .
            </p>
            <Button
              icon={<ShieldCheck />}
              className="secondary"
              onClick={onOnboarding}
            >
              {ui(canonical ? "Production access" : "Business verification")}
            </Button>
          </div>
        )}
        {error && (
          <MessageBar className="alert error" role="alert">
            {ui(error)}
          </MessageBar>
        )}
        {commercial}
        {loadError && (
          <MessageBar className="alert error" role="alert">
            {ui("Apps could not load. ")}
            {ui(loadError)}
            {apps !== null &&
              ui(" Any visible cards are from the last successful response.")}
          </MessageBar>
        )}
        {loading && (
          <div className="empty-state" role="status">
            <LoaderCircle className="spin" size={22} />{" "}
            {ui(" Loading your apps…")}
          </div>
        )}
        {!loading && !loadError && visibleApps?.length === 0 && (
          <div className="catalogue-empty">
            <span className="empty-app-icon">
              <Layers size={38} />
            </span>
            <h2>{ui("No apps yet")}</h2>
            <p>
              {production
                ? ui(
                    "Promote an immutable sandbox version from Versions / Audit to create a production draft.",
                  )
                : identity.role === "admin"
                  ? ui(
                      "Create a draft app using your approved content or a menu cloned from one of your own apps.",
                    )
                  : ui(
                      "This workspace has no apps yet. Create the first app with its developer account.",
                    )}
            </p>
            <DialogButton
              className="primary"
              disabled={identity.role !== "admin" || production}
              onClick={() => setCreateOpen(true)}
            >
              <Plus size={16} /> {ui(" Create my first app")}
            </DialogButton>
          </div>
        )}
        <section className="app-card-grid" aria-label={ui("My app catalogue")}>
          {visibleApps?.map((app) => (
            <Card as="article" className="app-card" key={app.id}>
              <div className="app-card-top">
                <span className="app-icon">
                  <Smartphone size={24} />
                </span>
                <StatusBadge className="app-status" status={app.status} />
                {canonical && (
                  <EnvironmentBadge environment={appEnvironment(app)} />
                )}
              </div>
              <h2>{app.name}</h2>
              <p className="app-description">
                {app.description || ui("No description supplied.")}
              </p>
              <div className="app-code">
                <span>
                  {ui(
                    canonical && environment === "sandbox"
                      ? "Environment"
                      : production
                        ? "Supported production channel"
                        : canonical
                          ? "Local USSD code"
                          : "Assigned shortcode",
                  )}
                </span>
                <strong
                  className={
                    (canonical && environment === "sandbox") || production
                      ? "app-code-label"
                      : undefined
                  }
                >
                  {canonical && environment === "sandbox"
                    ? ui("Sandbox workspace")
                    : production
                      ? ui("Approved channels only")
                      : app.short_code || ui("Not bound")}
                </strong>
              </div>
              <div className="app-card-meta">
                <span>
                  {ui("Published ")}
                  <strong>v{app.published_version}</strong>
                </span>
                <span>
                  {production
                    ? ui(
                        "Only explicitly approved Web Chat publications can run in production.",
                      )
                    : canonical
                      ? ui("Build and test before going live")
                      : app.status === "active"
                        ? ui("Accepting new sessions")
                        : ui("New sessions disabled")}
                </span>
              </div>
              <Button
                className="app-open"
                disabled={busy}
                aria-label={ui("Open workspace for {0}", { 0: app.name })}
                onClick={() => onSelect(app)}
              >
                {ui("Open workspace ")}
                <ArrowRight size={16} />
              </Button>
            </Card>
          ))}
        </section>
        <footer className="catalogue-footer">
          {ui("Customer: ")}
          <strong>{identity.customer.name}</strong>{" "}
          <code>{identity.customer.id}</code>{" "}
          {ui(" · Only apps belonging to this customer are listed.")}
        </footer>
      </div>
      {createOpen && (
        <CreateAppDialog
          api={api}
          canonical={canonical}
          identity={identity}
          apps={(apps || []).filter(
            (app) =>
              app.customer_id === identity.customer.id &&
              (!canonical || appEnvironment(app) === "sandbox"),
          )}
          pending={pendingDraft}
          onPending={setPendingDraft}
          onAbandoned={(app, message) => {
            if (app)
              onApps([
                app,
                ...(apps || []).filter((item) => item.id !== app.id),
              ]);
            setCreateOpen(false);
            setNotice(
              message ??
                (app
                  ? `${app.name} was kept without a confirmed draft. Open it to check or add its experience.`
                  : "Recovery stopped. Reload the catalogue to see the current apps."),
            );
          }}
          onClose={() => setCreateOpen(false)}
          onCreated={(app) => {
            onApps([app, ...(apps || []).filter((item) => item.id !== app.id)]);
            setCreateOpen(false);
            setNotice(
              `${app.name} created as a draft. Nothing has been activated or published.`,
            );
          }}
        />
      )}
    </main>
  );
}

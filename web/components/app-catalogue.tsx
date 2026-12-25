"use client";

import { useLocale } from "../lib/i18n";
import {
  Button,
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
  Plus,
  RefreshCw,
  Search,
  Smartphone,
  TriangleAlert,
  X,
  ShieldCheck,
} from "lucide-react";
import { errorMessage, type ApplicationApi } from "../lib/api";
import {
  generateId,
  validateMenu,
  type Application,
  type Identity,
  type MenuConfig,
} from "../lib/menu";
import { ServinexaMark, ServinexaWordmark } from "./brand-mark";
import { TemplateText } from "./template-text";
import { AccountMenu } from "./account-menu";
import type { ApplicationEnvironment } from "@servinexa/contracts";
import {
  appEnvironment,
  EnvironmentBadge,
  EnvironmentSelect,
  sandboxGuidance,
  sandboxScope,
  productionGuidance,
  providerGuidance,
} from "./application-environment";

function CreateAppDialog({
  api,
  identity,
  apps,
  onClose,
  onCreated,
  canonical = false,
}: {
  api: ApplicationApi;
  identity: Identity;
  apps: Application[];
  onClose: () => void;
  onCreated: (app: Application) => void;
  canonical?: boolean;
}) {
  const { t: ui } = useLocale();
  const [name, setName] = useState("");
  const [shortCode, setShortCode] = useState("");
  const [description, setDescription] = useState("");
  const [mode, setMode] = useState<"clone" | "starter" | "experience">(
    canonical ? "experience" : apps.length ? "clone" : "starter",
  );
  const [experiences, setExperiences] = useState<{ name: string }[]>([]);
  const [experienceIndex, setExperienceIndex] = useState("");
  useEffect(() => {
    let active = true;
    if (canonical)
      void api
        .request<{ items: { name: string }[] }>("/templates")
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
        ? experienceIndex !== ""
        : starterReady && approved);
  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      const app = await api.request<Application>("/apps", {
        name,
        ...(!canonical ? { short_code: shortCode } : {}),
        description,
        ...(mode === "clone"
          ? { template_application_id: template }
          : mode === "experience"
            ? { template: Number(experienceIndex) }
            : { menu: starter }),
      });
      if (app.customer_id !== identity.customer.id)
        throw new Error(
          "Backend returned an app outside the current customer.",
        );
      onCreated(app);
    } catch (err) {
      setError(errorMessage(err));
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
        <fieldset disabled={busy}>
          <Label>
            {ui("App name")}
            <Input
              value={name}
              maxLength={120}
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
                  onChange={(event) => setExperienceIndex(event.target.value)}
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
          <Button className="primary" disabled={!ready || busy}>
            {busy ? (
              <LoaderCircle size={16} className="spin" />
            ) : (
              <Plus size={16} />
            )}{" "}
            {ui(" Create draft app")}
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
  accountControl,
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
  accountControl?: React.ReactNode;
  onOnboarding?: () => void;
  canonical?: boolean;
  environment?: ApplicationEnvironment;
  onEnvironment?: (environment: ApplicationEnvironment) => void;
  commercial?: React.ReactNode;
}) {
  const { t: ui, language } = useLocale();
  const production = canonical && environment === "production";
  const visibleApps = apps?.filter(
    (app) =>
      app.customer_id === identity.customer.id &&
      (!canonical || appEnvironment(app) === environment),
  );
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const listedApps = visibleApps?.filter((app) => {
    const text =
      `${app.name} ${app.short_code} ${app.description}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  // A retry started from the error panel keeps that panel (and its focused
  // button) mounted until the request settles.
  const [retrying, setRetrying] = useState(false);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const [createOpen, setCreateOpen] = useState(false);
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
    if (!retrying || loading) return;
    setRetrying(false);
    // Recovered: the panel is gone, so move focus to what replaced it. A
    // repeated failure keeps the same panel and button focused.
    // Only when focus went down with the removed button: if the user has
    // moved on (for example into Search apps), leave their focus alone.
    const active = window.document.activeElement;
    if (!loadError && (!active || active === window.document.body))
      resultHeading.current?.focus({ preventScroll: true });
  }, [retrying, loading, loadError]);
  useEffect(() => {
    const current = ++generation.current;
    void load(current);
    return () => {
      generation.current++;
    };
    // The unscoped client and customer identify this catalogue request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, identity.customer.id, canonical, environment]);
  const role = ui(identity.role === "admin" ? "Developer" : identity.role);
  const createDisabled =
    identity.role !== "admin" || busy || loading || !!loadError || production;
  const codeHeading = ui(
    canonical && environment === "sandbox"
      ? "Environment"
      : production
        ? "Supported production channel"
        : canonical
          ? "Local USSD code"
          : "Assigned shortcode",
  );
  const updated = new Intl.DateTimeFormat(language, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <div className="app-shell catalogue-shell">
      <CatalogueTopbar
        identity={identity}
        current={ui("My apps")}
        role={role}
        canonical={canonical}
        environment={environment}
        onEnvironment={onEnvironment}
        busy={busy}
        onLogout={onLogout}
        accountControl={accountControl}
      />
      <main id="main-content" tabIndex={-1} className="catalogue-page">
        <div className="catalogue-content">
          <div className="catalogue-hero">
            <div>
              <h1 id="page-title" tabIndex={-1}>
                {ui("My apps")}
              </h1>
              <p>{ui("Open an app to design and manage its USSD service.")}</p>
            </div>
            <div className="catalogue-actions">
              <label className="catalogue-search">
                <Search size={14} aria-hidden="true" />
                <input
                  type="search"
                  aria-label={ui("Search apps")}
                  placeholder={ui("Search apps")}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
              <Button
                iconOnly
                className="secondary"
                icon={<RefreshCw size={15} className={loading ? "spin" : ""} />}
                aria-label={ui("Refresh apps")}
                title={ui("Refresh apps")}
                disabled={loading || busy}
                onClick={() => void load(++generation.current)}
              />
              <DialogButton
                className="primary"
                disabled={createDisabled}
                onClick={() => setCreateOpen(true)}
              >
                <Plus size={16} /> {ui(" Create app")}
              </DialogButton>
            </div>
          </div>
          <div className="catalogue-guidance" role="note">
            <Smartphone size={15} aria-hidden="true" />
            <span>
              {ui(
                production
                  ? productionGuidance
                  : canonical
                    ? sandboxGuidance
                    : "Shortcodes identify your apps. Creating or activating an app does not provision a telco code. Use only assigned codes; shortcode ownership cannot be reassigned here.",
              )}
            </span>
            {canonical && (
              <details className="notice-details">
                <summary>{ui("Details")}</summary>
                <p>
                  {ui(
                    production
                      ? "Promote an immutable sandbox version from Versions / Audit to create a production draft."
                      : sandboxScope,
                  )}
                </p>
              </details>
            )}
            {production && (
              <p className="catalogue-guidance-extra">{ui(providerGuidance)}</p>
            )}
          </div>
          <section
            className="catalogue-metrics"
            aria-label={ui("Workspace summary")}
          >
            <div>
              <span>
                {ui(
                  production
                    ? "Production apps"
                    : canonical
                      ? "Sandbox apps"
                      : "Apps",
                )}
              </span>
              <strong>{visibleApps ? visibleApps.length : "—"}</strong>
            </div>
            <div>
              <span>{ui("AI credits")}</span>
              <strong>
                {identity.ai_credits === undefined ? "—" : identity.ai_credits}
              </strong>
            </div>
            <div>
              <span>{ui("Role")}</span>
              <em>{role}</em>
            </div>
            {onOnboarding && (!canonical || production) ? (
              <div className="catalogue-note">
                <span>
                  {ui(
                    canonical ? "Production access" : "Business verification",
                  )}
                </span>
                <p>
                  {canonical
                    ? ui("Contact Servinexa when you are ready to go live.")
                    : identity.production_allowed === false
                      ? ui(
                          "approval required before production activation or publication",
                        )
                      : ui("production access enabled")}{" "}
                  <Button
                    icon={<ShieldCheck />}
                    className="secondary"
                    onClick={onOnboarding}
                  >
                    {ui(
                      canonical ? "Production access" : "Business verification",
                    )}
                  </Button>
                </p>
              </div>
            ) : (
              <div>
                <span>{ui("Customer")}</span>
                <em title={identity.customer.id}>{identity.customer.name}</em>
              </div>
            )}
          </section>
          {error && (
            <MessageBar className="alert error" role="alert">
              {ui(error)}
            </MessageBar>
          )}
          {loadError && apps !== null && (
            <MessageBar className="alert error" role="alert">
              {ui("Apps could not load. ")}
              {ui(loadError)}
              {ui(" Any visible cards are from the last successful response.")}
            </MessageBar>
          )}
          {(loadError || retrying) && apps === null ? (
            <div className="catalogue-empty catalogue-error" role="alert">
              <span className="empty-app-icon">
                <TriangleAlert size={24} />
              </span>
              <h2>{ui("Apps could not load.")}</h2>
              <p>
                {loadError && <>{ui(loadError)} </>}
                {ui("Your apps and menus are safe. Try again in a moment.")}
              </p>
              <Button
                className="primary"
                icon={<RefreshCw />}
                aria-disabled={loading || undefined}
                onClick={() => {
                  if (loading) return;
                  setRetrying(true);
                  void load(++generation.current);
                }}
              >
                {loading ? ui("Trying again…") : ui("Try again")}
              </Button>
            </div>
          ) : !loading && !loadError && visibleApps?.length === 0 ? (
            <div className="catalogue-empty">
              <span className="empty-app-icon">
                <Layers size={28} />
              </span>
              <h2 ref={resultHeading} tabIndex={-1}>
                {ui("No apps yet")}
              </h2>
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
          ) : (
            <section
              className="catalogue-table-panel"
              aria-label={ui("My app catalogue")}
            >
              <div className="catalogue-table-heading">
                <h2 ref={resultHeading} tabIndex={-1}>
                  {ui("Apps")}
                </h2>
                <span>
                  {loading ? (
                    <span role="status">
                      <LoaderCircle className="spin" size={14} />{" "}
                      {ui(" Loading your apps…")}
                    </span>
                  ) : listedApps ? (
                    ui(listedApps.length === 1 ? "{0} app" : "{0} apps", {
                      0: listedApps.length,
                    })
                  ) : null}
                </span>
              </div>
              {loading && !visibleApps?.length && (
                <div className="catalogue-skeleton" aria-hidden="true">
                  {[0, 1, 2, 3].map((row) => (
                    <div key={row}>
                      <span />
                      <span />
                      <span />
                    </div>
                  ))}
                </div>
              )}
              {!!listedApps?.length && (
                <div className="catalogue-table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">{ui("App")}</th>
                        <th scope="col">{codeHeading}</th>
                        <th scope="col">{ui("Live version")}</th>
                        <th scope="col">{ui("Status")}</th>
                        <th scope="col">{ui("Availability")}</th>
                        <th scope="col">{ui("Updated")}</th>
                        <th scope="col">
                          <span className="sr-only">{ui("Actions")}</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {listedApps.map((app) => (
                        <tr key={app.id}>
                          <td>
                            <strong className="catalogue-app-name">
                              {app.name}
                            </strong>
                            <span className="catalogue-app-description">
                              {app.description ||
                                ui("No description supplied.")}
                            </span>
                          </td>
                          <td>
                            {canonical && environment === "sandbox" ? (
                              ui("Sandbox workspace")
                            ) : production ? (
                              ui("Approved channels only")
                            ) : app.short_code ? (
                              <code>{app.short_code}</code>
                            ) : (
                              ui("Not bound")
                            )}
                          </td>
                          <td>
                            <code>v{app.published_version}</code>
                          </td>
                          <td>
                            <StatusBadge
                              className="app-status"
                              status={app.status}
                            />
                          </td>
                          <td className="catalogue-muted">
                            {production
                              ? ui(
                                  "Only explicitly approved Web Chat publications can run in production.",
                                )
                              : canonical
                                ? ui("Build and test before going live")
                                : app.status === "active"
                                  ? ui("Accepting new sessions")
                                  : ui("New sessions disabled")}
                          </td>
                          <td className="catalogue-muted">
                            {app.updated_at
                              ? updated.format(app.updated_at * 1000)
                              : "—"}
                          </td>
                          <td className="catalogue-open">
                            <Button
                              className="secondary app-open"
                              disabled={busy}
                              aria-label={ui("Open workspace for {0}", {
                                0: app.name,
                              })}
                              onClick={() => onSelect(app)}
                            >
                              {ui("Open")}
                              <ArrowRight size={15} />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {!loading && !!visibleApps?.length && !listedApps?.length && (
                <p className="catalogue-no-match" role="status">
                  {ui("No app matches “{0}”.", { 0: query })}
                </p>
              )}
            </section>
          )}
          {commercial && (
            <div className="catalogue-commercial">{commercial}</div>
          )}
          <footer className="catalogue-footer">
            {ui("Customer: ")}
            <strong>{identity.customer.name}</strong>{" "}
            <code>{identity.customer.id}</code>{" "}
            {ui(" · Only apps belonging to this customer are listed.")}
          </footer>
        </div>
      </main>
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
    </div>
  );
}

/** The console top bar of the pages outside an app: My apps and Production
 * access. Brand, workspace / page crumbs, environment and account menu. */
export function CatalogueTopbar({
  identity,
  current,
  role,
  canonical,
  environment,
  onEnvironment,
  busy,
  onLogout,
  accountControl,
}: {
  identity: Identity;
  current: string;
  role: string;
  canonical?: boolean;
  environment?: ApplicationEnvironment;
  onEnvironment?: (environment: ApplicationEnvironment) => void;
  busy: boolean;
  onLogout: () => void;
  accountControl?: React.ReactNode;
}) {
  const { t: ui } = useLocale();
  return (
    <header className="topbar workspace-header catalogue-topbar">
      <div className="workspace-header-content">
        <div className="catalogue-brand">
          <ServinexaMark size={24} />
          <ServinexaWordmark />
        </div>
        <section className="selected-app-bar" aria-label={ui("Workspace")}>
          <span className="workspace-crumb-separator" aria-hidden="true">
            /
          </span>
          <span className="workspace-crumb" title={identity.customer.name}>
            {identity.customer.name}
          </span>
          <span className="workspace-crumb-separator" aria-hidden="true">
            /
          </span>
          <span className="catalogue-crumb-current">{current}</span>
          {canonical && environment && (
            <div
              className={`workspace-environment workspace-environment--${environment}`}
            >
              <EnvironmentSelect
                value={environment}
                disabled={busy}
                onChange={(value) => onEnvironment?.(value)}
              />
            </div>
          )}
        </section>
        <div className="topbar-right">
          <AccountMenu
            workspace={identity.customer.name}
            role={role}
            signOutDisabled={busy}
            onSignOut={onLogout}
          >
            {accountControl}
          </AccountMenu>
        </div>
      </div>
    </header>
  );
}

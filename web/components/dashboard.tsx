"use client";

import {
  Badge,
  Button,
  Card,
  DialogButton,
  Input,
  Label,
  Link,
  MessageBar,
  Modal,
  Select,
  StatusBadge,
  TableCell,
  TableRow,
  Textarea,
  useNotification,
} from "./ui";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  Check,
  CircleHelp,
  GitBranch,
  History,
  LayoutDashboard,
  LoaderCircle,
  Pause,
  LogOut,
  Menu as MenuIcon,
  Network,
  RefreshCw,
  Rocket,
  Save,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
  Cable,
  PackageCheck,
  Settings,
  Layers,
  Smartphone,
  Trash2,
  PanelLeftClose,
  PanelLeftOpen,
  Languages,
  LogIn,
  Undo2,
  Redo2,
  FolderOpen,
} from "lucide-react";
import { useEditHistory } from "../lib/use-edit-history";
import { canvasDefinition } from "../lib/canvas-editing";
import { Api, errorMessage } from "../lib/api";
import {
  ControlWorkspace,
  canonicalWorkspace,
  canonicalBase,
  displayMenu,
  menuDocument,
  unavailable,
} from "../lib/control-workspace";
import {
  parseExperience,
  parseJson,
  type ExperienceDocument,
  type StudioVersion,
} from "@servinexa/contracts";
import FlowSettings from "./flow-settings";
import ExperienceCanvas from "./experience-canvas";
import RuntimePhone from "./runtime-phone";
import CanonicalUssdPanel from "./canonical-ussd";
import CanonicalChannelsPanel from "./canonical-channels";
import {
  canEdit,
  canPublish,
  compareMenus,
  validateMenu,
  type Application,
  type Audit,
  type Delivery,
  type Draft,
  type Identity,
  type MenuConfig,
  type Overview,
  type Proposal,
  type Publication,
  type Version,
} from "../lib/menu";
import MenuGraph from "./menu-graph";
import MenuEditor from "./menu-editor";
import PhoneSimulator from "./phone-simulator";
import IntegrationsEditor from "./integrations-editor";
import TrustedPreview from "./trusted-preview";
import AppCatalogue from "./app-catalogue";
import AppSettings from "./app-settings";
import ScopedAvailability, {
  AvailabilityAuditAction,
  AvailabilityAuditDetails,
} from "./scoped-availability";
import CustomerOnboarding from "./customer-onboarding";
import AiAssistant from "./ai-assistant";
import HistoryTable, { type RecordPage } from "./history-table";
import { beginSso, completeSso, ssoConfiguration } from "../lib/sso";
import { useLocale } from "../lib/i18n";
import LanguageSwitcher from "./language-switcher";

type Page =
  | "overview"
  | "studio"
  | "ai"
  | "history"
  | "integrations"
  | "delivery"
  | "settings";
const copy = {
  en: {
    overview: "Overview",
    studio: "Menu Studio",
    ai: "AI Assistant",
    history: "Versions / Audit",
    integrations: "Applications & Actions",
    delivery: "Delivery / Outbox",
    settings: "App settings",
    expandNavigation: "Expand navigation",
    collapseNavigation: "Collapse navigation",
    workspace: "WORKSPACE",
    title: "Your menu. A better signal.",
    subtitle:
      "Design, test and improve every conversation — with you in control.",
    signIn: "Connect to your workspace",
    token: "Customer-service bearer token",
    connect: "Connect workspace",
    publish: "Publish",
    save: "Save draft",
    saveChanges: "Save changes",
    deleteDraft: "Delete draft",
    signOut: "Sign out",
    reload: "Reload live menu",
    local: "Local changes",
    synced: "Working copy",
    studioSub:
      "A visual workspace for your live, customer-defined USSD configuration.",
    aiSub:
      "Describe your intent. Review every change. Apply only when you’re ready.",
    historySub:
      "An explicit history of publications, drafts and workspace activity.",
    integrationsSub:
      "Configure HTTP application workflows for your XML-RPC USSD orchestration.",
    deliverySub: "Durable end-of-session delivery, reported by the backend.",
    settingsSub:
      "Manage app identity and availability, independently of menu publication.",
  },
};
const nav = [
  { id: "overview" as const, icon: LayoutDashboard },
  { id: "studio" as const, icon: Network },
  { id: "ai" as const, icon: Sparkles },
  { id: "integrations" as const, icon: Cable },
  { id: "delivery" as const, icon: PackageCheck },
  { id: "history" as const, icon: History },
  { id: "settings" as const, icon: Settings },
];
const printable = (value: unknown) =>
  value === undefined ? "(not present)" : JSON.stringify(value, null, 2);

function PublishDialog({
  canonical = false,
  version,
  draft,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  canonical?: boolean;
  version: number;
  draft: Draft | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
  error: string;
}) {
  const { t: ui } = useLocale();
  return (
    <Modal
      busy={busy}
      onClose={onClose}
      className="publish-dialog"
      aria-labelledby="publish-title"
      aria-describedby="publish-description"
    >
      <div className="dialog-icon">
        <Rocket size={24} />
      </div>
      <h2 id="publish-title">{ui("Publish this configuration?")}</h2>
      <p id="publish-description">
        {ui(
          canonical
            ? "Creates an immutable publication. Channel bindings and production remain unchanged. Requires base version "
            : "This will replace the live menu. Publication is explicit and requires base version ",
        )}
        <strong>{version}</strong> {ui(" to still be current.")}
      </p>
      {draft && (
        <p>
          {ui("Saved draft: ")}
          <strong>{draft.title}</strong>
        </p>
      )}
      <p className="muted small">
        {ui(
          "Saving, restoring a version and applying AI proposals never publish automatically.",
        )}
      </p>
      {error && (
        <div className="inline-error" role="alert">
          {ui("Publication did not complete. ")}
          {ui(error)}
        </div>
      )}
      <div className="dialog-actions">
        <Button
          icon={<X />}
          className="secondary"
          disabled={busy}
          onClick={onClose}
        >
          {ui("Cancel")}
        </Button>
        <Button className="primary" disabled={busy} onClick={onConfirm}>
          {busy ? (
            <LoaderCircle className="spin" size={16} />
          ) : (
            <Rocket size={16} />
          )}{" "}
          {ui(" Confirm publication")}
        </Button>
      </div>
    </Modal>
  );
}

function SaveDraftDialog({
  title,
  onTitleChange,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  title: string;
  onTitleChange: (title: string) => void;
  busy: boolean;
  error: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t: ui } = useLocale();
  return (
    <Modal
      busy={busy}
      onClose={onClose}
      className="publish-dialog"
      aria-labelledby="save-draft-title"
      aria-describedby="save-draft-description"
    >
      <div className="dialog-icon">
        <Save size={24} />
      </div>
      <h2 id="save-draft-title">{ui("Save menu draft")}</h2>
      <p id="save-draft-description">
        {ui(
          "Save all working menu changes, including this node. The published USSD menu will not change.",
        )}
      </p>
      <Label>
        {ui("Draft name")}
        <Input
          value={title}
          maxLength={120}
          onChange={(event) => onTitleChange(event.target.value)}
        />
      </Label>
      {error && (
        <div className="inline-error" role="alert">
          {ui("Draft was not saved. ")}
          {ui(error)}
        </div>
      )}
      <div className="dialog-actions">
        <Button
          icon={<X />}
          className="secondary"
          disabled={busy}
          onClick={onClose}
        >
          {ui("Cancel")}
        </Button>
        <Button
          className="primary"
          disabled={busy || !title.trim()}
          onClick={onConfirm}
        >
          {busy ? (
            <LoaderCircle className="spin" size={16} />
          ) : (
            <Save size={16} />
          )}{" "}
          {ui(" Save draft")}
        </Button>
      </div>
    </Modal>
  );
}

function DeleteDraftDialog({
  draft,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  draft: Draft;
  busy: boolean;
  error: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t: ui } = useLocale();
  return (
    <Modal
      busy={busy}
      onClose={onClose}
      className="publish-dialog"
      aria-labelledby="delete-draft-title"
      aria-describedby="delete-draft-description"
    >
      <div className="dialog-icon">
        <Trash2 size={24} />
      </div>
      <h2 id="delete-draft-title">{ui("Delete saved draft?")}</h2>
      <p id="delete-draft-description">
        {ui("Permanently delete ")}
        <strong>{draft.title}</strong>
        {ui("? Your working configuration and published menu will not change.")}
      </p>
      {error && (
        <div className="inline-error" role="alert">
          {ui(error)}
        </div>
      )}
      <div className="dialog-actions">
        <Button
          icon={<X />}
          className="secondary"
          disabled={busy}
          onClick={onClose}
        >
          {ui("Cancel")}
        </Button>
        <Button
          className="secondary danger"
          disabled={busy}
          onClick={onConfirm}
        >
          {busy ? (
            <LoaderCircle className="spin" size={16} />
          ) : (
            <Trash2 size={16} />
          )}{" "}
          {ui(" Delete draft")}
        </Button>
      </div>
    </Modal>
  );
}

function HistoryCell({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <TableCell role="cell">
      <span className="history-cell-label" aria-hidden="true">
        {label}
      </span>
      <div className="history-cell-content">{children}</div>
    </TableCell>
  );
}

function StudioInspector({
  modern,
  open,
  onClose,
  children,
}: {
  modern: boolean;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useLocale();
  if (!modern)
    return (
      <div
        id="studio-inspector"
        className="studio-inspector-slot"
        hidden={!open}
      >
        {children}
      </div>
    );
  if (!open) return null;
  return (
    <Modal
      busy={false}
      dismissOnOutside
      className="flow-settings-drawer"
      aria-label={t("Flow settings")}
      onClose={onClose}
    >
      <div className="flow-settings-heading">
        <h2>{t("Flow settings")}</h2>
        <Button type="button" iconOnly icon={<X />} onClick={onClose}>
          {t("Close flow settings")}
        </Button>
      </div>
      {children}
    </Modal>
  );
}

function StudioDrafts({
  compact,
  children,
}: {
  compact: boolean;
  children: ReactNode;
}) {
  const { t } = useLocale();
  const controls = (
    <section className="draft-bar" aria-label={t("Draft management")}>
      {children}
    </section>
  );
  if (!compact) return controls;
  return (
    <details
      className="studio-draft-menu"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
        }
      }}
    >
      <summary aria-label={t("Saved drafts")} title={t("Saved drafts")}>
        <FolderOpen size={20} aria-hidden="true" />
      </summary>
      {controls}
    </details>
  );
}

export default function Dashboard({
  canonical = canonicalWorkspace,
}: { canonical?: boolean } = {}) {
  const { t: ui, language, date: uiDate, number: uiNumber } = useLocale();
  const interfaceLanguage = language;
  const t = Object.fromEntries(
    Object.entries(copy.en).map(([key, value]) => [key, ui(value)]),
  ) as Record<keyof typeof copy.en, string>;
  const [token, setToken] = useState("");
  const [api, setApi] = useState<Api | null>(null);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const production = canonical && identity?.production_configured === true;
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [ssoEnabled, setSsoEnabled] = useState(false);
  const [ssoProvider, setSsoProvider] = useState("");
  const [developmentLogin, setDevelopmentLogin] = useState(!canonical);
  const [inspectorTab, setInspectorTab] = useState<"node" | "settings">("node");
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [inspectorVisible, setInspectorVisible] = useState(true);
  const [flowSettingsOpen, setFlowSettingsOpen] = useState(false);
  const [canvasEditing, setCanvasEditing] = useState(false);
  const [apps, setApps] = useState<Application[] | null>(null);
  const [application, setApplication] = useState<Application | null>(null);
  useEffect(() => {
    setFlowSettingsOpen(false);
  }, [application?.id]);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const editHistory = useEditHistory<{
    menu: MenuConfig | null;
    experience: ExperienceDocument | null;
    generic: boolean;
  }>({ menu: null, experience: null, generic: false });
  const { menu, experience, generic } = editHistory.value;
  const modernStudio = !!experience;
  const setMenu = (menu: MenuConfig | null) =>
    editHistory.reset((current) => ({ ...current, menu }));
  const setExperience = (experience: ExperienceDocument | null) =>
    editHistory.reset((current) => ({ ...current, experience }));
  const setGeneric = (generic: boolean) =>
    editHistory.reset((current) => ({ ...current, generic }));
  const [controlVersions, setControlVersions] = useState<StudioVersion[]>([]);
  const [availabilityVersion, setAvailabilityVersion] = useState<{
    id: string;
    version?: number;
    applicationId: string;
  } | null>(null);
  const [baseVersion, setBaseVersion] = useState(0);
  const [liveVersion, setLiveVersion] = useState<number | null>(null);
  const [page, setPage] = useState<Page>("overview");
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const setNotice = useNotification();
  const [dirty, setDirty] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const sidebar = useRef<HTMLDivElement>(null);
  const studio = useRef<HTMLDivElement>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [loadedDraft, setLoadedDraft] = useState<Draft | null>(null);
  const [recordTotals, setRecordTotals] = useState<
    Record<string, number | undefined>
  >({});
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [audit, setAudit] = useState<Audit[] | null>(null);
  const [outbox, setOutbox] = useState<Delivery[] | null>(null);
  const [jsonErrors, setJsonErrors] = useState<Record<string, boolean>>({});
  const hasJsonErrors =
    canvasEditing || Object.values(jsonErrors).some(Boolean);
  const [dataErrors, setDataErrors] = useState<Record<string, string>>({});
  const [dataLoading, setDataLoading] = useState(false);
  const [draftId, setDraftId] = useState("");
  const [draftTitle, setDraftTitle] = useState("");
  const [publishOpen, setPublishOpen] = useState(false);
  const [saveDraftOpen, setSaveDraftOpen] = useState(false);
  const [draftToDelete, setDraftToDelete] = useState<Draft | null>(null);
  const [instruction, setInstruction] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [proposalBase, setProposalBase] = useState<MenuConfig | null>(null);
  const [aiConfirmed, setAiConfirmed] = useState(false);
  const session = useRef(0);
  const requestedApplication = useRef("");
  useEffect(() => {
    if (!canonical || !identity || !apps || application) return;
    const id = new URLSearchParams(window.location.search).get("application");
    if (!id || requestedApplication.current === id) return;
    requestedApplication.current = id;
    const app = apps.find((item) => item.id === id);
    if (app) void selectApplication(app);
    else setError("The selected application is unavailable in this tenant.");
  }, [canonical, identity, apps, application]);
  const editable = identity ? canEdit(identity) : false;
  const publishable = identity ? canPublish(identity) : false;
  const issues = menu && !generic ? validateMenu(menu) : [];
  if (generic && experience) {
    try {
      parseExperience(parseJson(experience.definition));
    } catch {
      issues.push(
        "Connect every step to the entry and provide a route to an end step before saving or running this flow.",
      );
    }
  }
  const selectedDraft =
    (canonical && loadedDraft?.id === draftId ? loadedDraft : null) ||
    drafts?.find((draft) => draft.id === draftId) ||
    loadedDraft;
  const currentDraft =
    selectedDraft?.id === draftId && selectedDraft.status === "draft"
      ? selectedDraft
      : null;
  const proposalIssues = proposal ? validateMenu(proposal.menu) : [];
  const staleProposal =
    proposalBase !== null &&
    JSON.stringify(proposalBase) !== JSON.stringify(menu);
  const changes =
    proposal && proposalBase ? compareMenus(proposalBase, proposal.menu) : [];
  const unsavedWorkspace =
    dirty ||
    hasJsonErrors ||
    settingsDirty ||
    (!!draftTitle && !currentDraft) ||
    !!proposal ||
    !!instruction ||
    !!question;

  useEffect(() => {
    let active = true;
    const configuration = ssoConfiguration()
      .then((config) => {
        if (active) {
          setSsoEnabled(config.configured);
          setSsoProvider(config.provider ?? "");
          setDevelopmentLogin(config.development);
        }
        return config;
      })
      .catch(() => {});
    void configuration
      .then((config) => completeSso(config ?? undefined))
      .then(async (credential) => {
        if (!credential || !active) return;
        const client = canonical
          ? new ControlWorkspace(credential)
          : new Api(credential);
        const me = await client.request<Identity>("/me");
        if (active) {
          setApi(client);
          setIdentity(me);
        }
      })
      .catch((err) => {
        if (active) setError(errorMessage(err));
      });
    return () => {
      active = false;
    };
  }, [canonical]);
  useEffect(() => {
    if (identity?.session_expires_at === undefined) return;
    const timer = setTimeout(
      () => {
        clearSession();
        setError("Your session expired. Sign in again.");
      },
      Math.max(0, identity.session_expires_at * 1000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [identity?.session_expires_at]);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 760px)");
    const update = () => {
      setIsMobile(media.matches);
      if (!media.matches) setMobileOpen(false);
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    document.getElementById("page-title")?.focus();
  }, [page, application?.id, identity?.customer.id]);

  useEffect(() => {
    if (!isMobile || !mobileOpen) return;
    const opener = document.activeElement;
    const alreadyLocked = document.body.classList.contains("navigation-open");
    document.body.classList.add("navigation-open");
    const controls = () =>
      Array.from(
        sidebar.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), a[href], select:not(:disabled), [tabindex="0"]',
        ) || [],
      ).filter((element) => element.getClientRects().length);
    controls()[0]?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobileOpen(false);
      }
      if (event.key !== "Tab") return;
      const items = controls();
      const first = items[0],
        last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("keydown", handleKey);
      if (!alreadyLocked) document.body.classList.remove("navigation-open");
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [isMobile, mobileOpen]);
  useEffect(() => {
    if (!unsavedWorkspace) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsavedWorkspace]);
  function goPage(next: Page) {
    if (
      (hasJsonErrors || settingsDirty) &&
      !window.confirm(
        ui(
          "Discard unparsed JSON or unsaved app settings before leaving this screen? Parsed menu changes will be preserved.",
        ),
      )
    )
      return;
    setPage(next);
    setMobileOpen(false);
  }
  function resetWorkspace() {
    setRecordTotals({});
    setLoadedDraft(null);
    setMenu(null);
    setExperience(null);
    setGeneric(false);
    setControlVersions([]);
    setAvailabilityVersion(null);
    setOverview(null);
    setDrafts(null);
    setVersions(null);
    setAudit(null);
    setOutbox(null);
    setJsonErrors({});
    setDataErrors({});
    setDataLoading(false);
    setAiConfirmed(false);
    setProposal(null);
    setProposalBase(null);
    setAnswer("");
    setInstruction("");
    setQuestion("");
    setDirty(false);
    setSettingsDirty(false);
    setDraftId("");
    setDraftTitle("");
    setPublishOpen(false);
    setSaveDraftOpen(false);
    setDraftToDelete(null);
    setBaseVersion(0);
    setLiveVersion(null);
    setSelected("");
    setPage("overview");
    setMobileOpen(false);
    setNotice("");
  }
  function confirmWorkspaceExit() {
    return (
      !unsavedWorkspace ||
      window.confirm(
        ui(
          "Discard unsaved changes and leave this app? App-local drafts, AI review and simulator state will be cleared.",
        ),
      )
    );
  }
  function backToApps() {
    if (busy || !confirmWorkspaceExit()) return;
    session.current++;
    resetWorkspace();
    setApplication(null);
    setApi((client) => client?.forApplication(null) || null);
    setError("");
  }
  async function selectApplication(next: Application) {
    if (
      !api ||
      !identity ||
      busy ||
      next.customer_id !== identity.customer.id ||
      next.id === application?.id ||
      !confirmWorkspaceExit()
    )
      return;
    const generation = ++session.current;
    const client = api.forApplication(next.id);
    setBusy("select-app");
    setError("");
    try {
      const publication = await client.request<Publication>("/menu");
      if (generation !== session.current) return;
      resetWorkspace();
      setApi(client);
      setApplication(next);
      setMenu(publication.menu);
      setExperience(publication.experience ?? null);
      setGeneric(publication.generic ?? false);
      setBaseVersion(publication.version);
      setLiveVersion(publication.version);
      setSelected(publication.menu.start);
      void refreshData(client, generation);
    } catch (err) {
      if (generation === session.current) setError(errorMessage(err));
    } finally {
      if (generation === session.current) setBusy(null);
    }
  }
  function appUpdated(updated: Application) {
    setApplication((current) =>
      current?.id === updated.id ? updated : current,
    );
    setApps(
      (current) =>
        current?.map((item) => (item.id === updated.id ? updated : item)) ||
        null,
    );
  }
  async function refreshData(client: Api, generation = session.current) {
    setDataLoading(true);
    const fetchPart = async <T,>(name: string, setter: (data: T) => void) => {
      try {
        const data = await client.request<T>(`/${name}`);
        if (session.current !== generation) return;
        setter(data);
        setDataErrors((prev) => {
          const next = { ...prev };
          delete next[name];
          return next;
        });
      } catch (err) {
        if (session.current === generation)
          setDataErrors((prev) => ({ ...prev, [name]: errorMessage(err) }));
      }
    };
    await Promise.all([
      ...(client instanceof ControlWorkspace && client.application
        ? [
            client.control
              .versions(client.application)
              .then((value) => {
                if (session.current === generation)
                  setControlVersions(value.items);
              })
              .catch((error) => {
                if (session.current === generation)
                  setDataErrors((value) => ({
                    ...value,
                    versions: errorMessage(error),
                  }));
              }),
          ]
        : []),
      fetchPart<Overview>("overview", (value) => {
        setOverview(value);
        setLiveVersion(value.published_version);
      }),
      fetchPart<RecordPage<Draft>>("drafts", (value) => {
        setDrafts(value.items);
        setRecordTotals((prev) => ({ ...prev, drafts: value.total }));
      }),
      fetchPart<RecordPage<Version>>("versions", (value) => {
        setVersions(value.items);
        setRecordTotals((prev) => ({ ...prev, versions: value.total }));
      }),
      fetchPart<RecordPage<Audit>>("audit", (value) => {
        setAudit(value.items);
        setRecordTotals((prev) => ({ ...prev, audit: value.total }));
      }),
      ...(!canonical
        ? [
            fetchPart<RecordPage<Delivery>>("outbox", (value) => {
              setOutbox(value.items);
              setRecordTotals((prev) => ({ ...prev, outbox: value.total }));
            }),
          ]
        : []),
    ]);
    if (session.current === generation) setDataLoading(false);
  }
  async function login(event: React.FormEvent) {
    event.preventDefault();
    if (!token.trim() || busy) return;
    setBusy("login");
    setError("");
    const generation = ++session.current;
    try {
      const client = canonical ? new ControlWorkspace(token) : new Api(token);
      const me = await client.request<Identity>("/me");
      if (!me.customer?.id || !me.customer.name)
        throw new Error(
          "Customer identity is missing from /me. Sign in with a customer-associated token.",
        );
      if (generation !== session.current) return;
      setApi(client);
      setIdentity(me);
      setToken("");
    } catch (err) {
      if (generation === session.current) setError(errorMessage(err));
    } finally {
      if (generation === session.current) setBusy(null);
    }
  }
  async function logout() {
    if (busy || !confirmWorkspaceExit()) return;
    const generation = session.current;
    if (
      identity?.session_expires_at !== undefined &&
      api instanceof ControlWorkspace
    ) {
      try {
        await api.signOut();
      } catch {
        if (generation === session.current)
          setError(
            "Sign out could not be confirmed. Retry before closing this page.",
          );
        return;
      }
    }
    if (generation === session.current) clearSession();
  }
  function clearSession() {
    requestedApplication.current = "";
    setRecordTotals({});
    setLoadedDraft(null);
    session.current++;
    setApi(null);
    setIdentity(null);
    setMenu(null);
    setExperience(null);
    setGeneric(false);
    setControlVersions([]);
    setAvailabilityVersion(null);
    setToken("");
    setError("");
    setNotice("");
    setApps(null);
    setApplication(null);
    setSettingsDirty(false);
    setOnboardingOpen(false);
    setOverview(null);
    setDrafts(null);
    setVersions(null);
    setAudit(null);
    setDataErrors({});
    setDataLoading(false);
    setOutbox(null);
    setJsonErrors({});
    setAiConfirmed(false);
    setProposal(null);
    setProposalBase(null);
    setAnswer("");
    setInstruction("");
    setQuestion("");
    setDirty(false);
    setDraftId("");
    setDraftTitle("");
    setPublishOpen(false);
    setSaveDraftOpen(false);
    setDraftToDelete(null);
    setBusy(null);
    setPage("overview");
    setMobileOpen(false);
  }
  async function action(name: string, operation: () => Promise<void>) {
    if (busy) return;
    const generation = session.current;
    setBusy(name);
    setError("");
    setNotice("");
    try {
      await operation();
    } catch (err) {
      if (generation === session.current) {
        setError(errorMessage(err));
        if (name === "propose" || name === "explain") setAiConfirmed(false);
      }
    } finally {
      if (generation === session.current) {
        setBusy(null);
        if (api && (name === "propose" || name === "explain")) {
          void api
            .request<Identity>("/me")
            .then((value) => {
              if (generation === session.current) setIdentity(value);
            })
            .catch(() => {});
        }
      }
    }
  }
  function updateMenu(next: MenuConfig) {
    if (!editable || busy) return;
    let document = experience;
    if (canonical) {
      try {
        document = menuDocument(next, experience ?? undefined);
      } catch (error) {
        setError(errorMessage(error));
        return;
      }
    }
    editHistory.commit({ menu: next, experience: document, generic });
    setDirty(true);
    setDraftId("");
    setNotice("");
  }
  function updateExperience(value: ExperienceDocument) {
    if (!editable || busy) return;
    editHistory.commit({
      experience: value,
      menu: displayMenu(value),
      generic: true,
    });
    setDirty(true);
    setNotice("");
  }
  function travelHistory(direction: "undo" | "redo") {
    if (!editable || busy || hasJsonErrors) return;
    const snapshot =
      direction === "undo" ? editHistory.undo() : editHistory.redo();
    if (!snapshot) return;
    if (snapshot.experience) {
      const definition = canvasDefinition(snapshot.experience);
      if (!definition.nodes[selected]) setSelected(definition.entry);
    } else if (snapshot.menu && !snapshot.menu.nodes[selected])
      setSelected(snapshot.menu.start);
    setDirty(true);
  }
  function loadDraft(draft: Draft) {
    if (
      busy ||
      ((dirty || hasJsonErrors) &&
        !window.confirm(
          ui("Replace your unsaved working changes with this draft?"),
        ))
    )
      return false;
    setLoadedDraft(draft);
    setMenu(draft.menu);
    setExperience(draft.experience ?? null);
    setGeneric(draft.generic ?? false);
    setBaseVersion(draft.base_version);
    setSelected(draft.menu.start);
    setDraftId(draft.status === "draft" ? draft.id : "");
    setDraftTitle(draft.title);
    setDirty(false);
    setProposal(null);
    setProposalBase(null);
    setNotice("Draft loaded locally. The published menu has not changed.");
    return true;
  }
  async function reloadLive() {
    if (
      !api ||
      ((dirty || hasJsonErrors) &&
        !window.confirm(
          ui("Discard unsaved working changes and reload the published menu?"),
        ))
    )
      return;
    await action("reload", async () => {
      const result = await api.request<Publication>("/menu");
      setMenu(result.menu);
      setExperience(result.experience ?? null);
      setGeneric(result.generic ?? false);
      setBaseVersion(result.version);
      setLiveVersion(result.version);
      setSelected(result.menu.start);
      if (application)
        appUpdated({ ...application, published_version: result.version });
      setDirty(false);
      setDraftId("");
      setDraftTitle("");
      setProposal(null);
      setProposalBase(null);
      setNotice("Published menu reloaded.");
      await refreshData(api);
    });
  }
  async function saveDraft() {
    if (
      !api ||
      !menu ||
      !editable ||
      issues.length ||
      hasJsonErrors ||
      !draftTitle.trim()
    )
      return;
    await action("save", async () => {
      const result = await api.request<Draft>("/drafts", {
        version: baseVersion,
        menu,
        title: draftTitle,
        ...(canonical && experience ? { experience } : {}),
      });
      setLoadedDraft(result);
      setMenu(result.menu);
      setExperience(result.experience ?? null);
      setGeneric(result.generic ?? false);
      setBaseVersion(result.base_version);
      setDraftId(result.id);
      setDirty(false);
      setNotice("Draft saved. Nothing has been published.");
      await refreshData(api);
      setSaveDraftOpen(false);
    });
  }
  function requestDraftDeletion(draft: Draft) {
    if (!editable || busy || draft.status !== "draft") return;
    setError("");
    setDraftToDelete(draft);
  }
  async function deleteDraft() {
    if (!api || !editable || !draftToDelete) return;
    const draft = draftToDelete;
    await action("delete-draft", async () => {
      await api.request(
        `/drafts/${encodeURIComponent(draft.id)}`,
        undefined,
        "DELETE",
      );
      if (loadedDraft?.id === draft.id) setLoadedDraft(null);
      setDrafts(
        (current) => current?.filter((item) => item.id !== draft.id) || null,
      );
      if (draftId === draft.id) {
        setDraftId("");
        setDirty(true);
      }
      setDraftToDelete(null);
      setNotice(
        "Saved draft deleted. Your working configuration and published menu are unchanged.",
      );
      await refreshData(api);
    });
  }
  async function publish() {
    if (!api || !menu || !publishable || issues.length || hasJsonErrors) return;
    await action("publish", async () => {
      const result =
        currentDraft && !dirty
          ? await api.request<Publication>(
              `/drafts/${encodeURIComponent(currentDraft.id)}/publish`,
              {
                ...(currentDraft.revision
                  ? { revision: currentDraft.revision }
                  : {}),
              },
            )
          : await api.request<Publication>(
              "/menu",
              {
                version: baseVersion,
                menu,
                ...(canonical && experience ? { experience } : {}),
              },
              "PUT",
            );
      setMenu(result.menu);
      setExperience(result.experience ?? null);
      setGeneric(result.generic ?? false);
      setBaseVersion(result.version);
      setLiveVersion(result.version);
      setSelected(result.menu.start);
      if (application)
        appUpdated({ ...application, published_version: result.version });
      setDirty(false);
      setDraftId("");
      setProposal(null);
      setProposalBase(null);
      setPublishOpen(false);
      setLoadedDraft(null);
      setNotice(`Version ${result.version} published successfully.`);
      await refreshData(api);
    });
  }
  async function restore(version: number) {
    if (
      !api ||
      !editable ||
      busy ||
      ((dirty || hasJsonErrors) &&
        !window.confirm(
          ui("Replace unsaved working changes with this historical version?"),
        ))
    )
      return;
    await action("restore", async () => {
      const [historical, current] = await Promise.all([
        api.request<Publication>(`/versions/${version}`),
        api.request<Publication>("/menu"),
      ]);
      setMenu(historical.menu);
      setExperience(historical.experience ?? null);
      setGeneric(historical.generic ?? false);
      setBaseVersion(current.version);
      setLiveVersion(current.version);
      setSelected(historical.menu.start);
      setDraftId("");
      setDraftTitle(`Restored version ${version}`);
      setDirty(true);
      setProposal(null);
      setProposalBase(null);
      setPage("studio");
      setNotice(
        `Version ${version} restored into your local draft against current version ${current.version}. Save it to persist; it is not published.`,
      );
    });
  }
  async function propose() {
    if (
      !api ||
      !menu ||
      !editable ||
      !identity?.ai_configured ||
      !instruction.trim() ||
      issues.length ||
      hasJsonErrors
    )
      return;
    const snapshot = structuredClone(menu);
    await action("propose", async () => {
      const result = await api.request<Proposal>("/ai/propose", {
        instruction,
        version: baseVersion,
        menu: snapshot,
      });
      setProposal(result);
      setProposalBase(snapshot);
      setAiConfirmed(true);
      await refreshData(api);
      setNotice(
        "Proposal ready for review. Your working menu and publication have not changed.",
      );
    });
  }
  async function explain() {
    if (!api || !menu || !identity?.ai_configured || !question.trim()) return;
    await action("explain", async () => {
      const result = await api.request<{ answer: string }>("/ai/explain", {
        question,
        menu,
      });
      setAnswer(result.answer);
      setAiConfirmed(true);
    });
  }
  function applyProposal() {
    if (
      !proposal ||
      !editable ||
      busy ||
      proposalIssues.length ||
      staleProposal
    )
      return;
    updateMenu(structuredClone(proposal.menu));
    setSelected(proposal.menu.start);
    setProposal(null);
    setProposalBase(null);
    setNotice(
      "AI proposal applied locally. Review in Menu Studio and save a draft; publishing remains a separate action.",
    );
  }
  function jsonValidity(key: string, valid: boolean) {
    setJsonErrors((previous) => {
      if (!!previous[key] === !valid) return previous;
      const next = { ...previous };
      if (valid) delete next[key];
      else next[key] = true;
      return next;
    });
  }
  async function retryDelivery(id: Delivery["id"]) {
    if (
      !api ||
      identity?.role !== "admin" ||
      !window.confirm(
        ui(
          'Retry outbox delivery "{0}"? The backend may resend the configured application request.',
          { 0: id },
        ),
      )
    )
      return;
    await action("retry", async () => {
      await api.request(`/outbox/${encodeURIComponent(String(id))}/retry`, {});
      setNotice(`Retry requested for delivery ${id}.`);
      await refreshData(api);
    });
  }
  const languageControl = <LanguageSwitcher />;
  if (!identity)
    return (
      <main className="login-page">
        <div className="login-language">{languageControl}</div>
        <section className="login-story">
          <a className="brand" href="/">
            <span className="brand-icon">
              <Activity size={23} />
            </span>
            <span>
              servinexa
              <small aria-hidden="true">{ui("USSD EXPERIENCE PLATFORM")}</small>
            </span>
          </a>
          <span className="eyebrow">
            <span className="dot green" />{" "}
            {ui(" CONFIGURABLE. CONNECTED. AI-FIRST.")}
          </span>
          <h1 lang={language}>{t.title}</h1>
          <p lang={language}>{t.subtitle}</p>
          <div className="login-visual" aria-hidden="true">
            <div className="visual-ring ring-one" />
            <div className="visual-ring ring-two" />
            <div className="visual-center">
              <Network size={58} />
            </div>
            <div className="visual-chip chip-one">
              <GitBranch size={18} /> {ui(" Visual design")}
            </div>
            <div className="visual-chip chip-two">
              <Sparkles size={18} /> {ui(" Reviewed intelligence")}
            </div>
            <div className="visual-chip chip-three">
              <ShieldCheck size={18} /> {ui(" Explicit publishing")}
            </div>
          </div>
          <div className="login-foot">
            {ui("Built for meaningful conversations. Designed for clarity.")}
          </div>
        </section>
        <section className="login-form-area">
          <form
            id="main-content"
            tabIndex={-1}
            className="login-form"
            aria-busy={busy === "login"}
            onSubmit={login}
          >
            <div className="login-symbol">
              <Zap size={27} />
            </div>
            <span className="eyebrow">SERVINEXA</span>
            <h2 lang={language}>{t.signIn}</h2>
            <p className="muted">
              {ui(
                ssoProvider === "google"
                  ? "Use your invited Google account. Your tenant membership determines your permissions."
                  : "Use your customer-service token to load the live configuration. Your role determines which actions are available.",
              )}
            </p>
            {!canonical && (
              <Link href="/studio">
                {ui("Open canonical Servinexa Studio")}
              </Link>
            )}
            {ssoEnabled && (
              <Button
                icon={<LogIn />}
                type="button"
                className="primary full"
                disabled={!!busy}
                onClick={() =>
                  void beginSso().catch((err) => setError(errorMessage(err)))
                }
              >
                {ssoProvider === "google"
                  ? ui("Sign in with Google")
                  : ui("Sign in with SSO")}
              </Button>
            )}
            {!developmentLogin && (
              <p>
                {ui(
                  "Production access uses your invited, verified SSO identity.",
                )}
              </p>
            )}
            {developmentLogin && (
              <>
                <Label lang={language}>
                  {t.token}
                  <Input
                    type="password"
                    aria-describedby="token-help"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={token}
                    onChange={(event) => setToken(event.target.value)}
                    placeholder={ui("Enter your access token")}
                    required
                  />
                </Label>
                {error && (
                  <MessageBar className="alert error" role="alert">
                    {ui(error)}
                  </MessageBar>
                )}
                <Button
                  lang={language}
                  className="primary full login-submit"
                  disabled={!!busy || !token.trim()}
                >
                  {busy ? (
                    <LoaderCircle className="spin" size={18} />
                  ) : (
                    <ArrowRight size={18} />
                  )}
                  {t.connect}
                </Button>
                <p id="token-help" className="token-note">
                  <ShieldCheck size={16} />{" "}
                  {ui(
                    " Token stays in memory only. Refreshing the page requires signing in again.",
                  )}
                </p>
              </>
            )}
            {!developmentLogin && error && (
              <MessageBar className="alert error" role="alert">
                {ui(error)}
              </MessageBar>
            )}
            <div className="login-api">
              <span>{ui("API connection")}</span>
              <code>
                {canonical
                  ? canonicalBase
                  : process.env.NEXT_PUBLIC_API_BASE || "/backend"}
              </code>
            </div>
          </form>
        </section>
      </main>
    );

  if (onboardingOpen && api)
    return (
      <CustomerOnboarding
        api={api}
        identity={identity}
        onBack={() => {
          setOnboardingOpen(false);
          void api
            .request<Identity>("/me")
            .then(setIdentity)
            .catch((err) => setError(errorMessage(err)));
        }}
      />
    );
  if (!application || !menu || !api)
    return api ? (
      <AppCatalogue
        api={api}
        identity={identity}
        apps={apps}
        onApps={setApps}
        onSelect={selectApplication}
        onLogout={logout}
        busy={!!busy}
        error={ui(error)}
        languageControl={languageControl}
        canonical={canonical}
        onOnboarding={() => setOnboardingOpen(true)}
      />
    ) : null;

  const dataState = (key: string, empty: boolean) =>
    dataErrors[key] ? (
      <div className="inline-error" role="alert">
        {ui(dataErrors[key])}
        {dataLoading && <span> {ui(" · Refreshing…")}</span>}
      </div>
    ) : empty ? (
      <div className="empty-state" role="status">
        {dataLoading ? (
          <>
            <LoaderCircle size={20} className="spin" />{" "}
            {ui(" Loading live data…")}
          </>
        ) : (
          ui("No records yet.")
        )}
      </div>
    ) : null;
  return (
    <div
      className={`app-shell ${sidebarCollapsed && !isMobile ? "sidebar-collapsed" : ""}`}
    >
      {isMobile && mobileOpen && (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <div
        ref={sidebar}
        id="workspace-navigation"
        inert={isMobile && !mobileOpen}
        aria-hidden={isMobile && !mobileOpen ? true : undefined}
        role={isMobile && mobileOpen ? "dialog" : "complementary"}
        aria-modal={isMobile && mobileOpen ? true : undefined}
        aria-label={ui("Workspace navigation")}
        className={`sidebar ${mobileOpen ? "mobile-open" : ""}`}
      >
        <Button
          className="icon-button mobile-close"
          aria-label={ui("Close navigation")}
          onClick={() => setMobileOpen(false)}
        >
          <X size={20} />
        </Button>
        <Button
          lang={language}
          className="icon-button sidebar-toggle"
          aria-label={
            sidebarCollapsed ? t.expandNavigation : t.collapseNavigation
          }
          title={sidebarCollapsed ? t.expandNavigation : t.collapseNavigation}
          aria-expanded={!sidebarCollapsed}
          aria-controls="workspace-navigation-links"
          onClick={() => setSidebarCollapsed((value) => !value)}
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen size={20} />
          ) : (
            <PanelLeftClose size={20} />
          )}
        </Button>
        <div className="brand">
          <span className="brand-icon">
            <Activity size={23} />
          </span>
          <span>
            servinexa
            <small>{ui("USSD EXPERIENCE PLATFORM")}</small>
          </span>
        </div>
        <Button
          iconOnly={sidebarCollapsed && !isMobile}
          className="back-to-apps"
          aria-label={ui("Back to My apps")}
          title={ui("Back to My apps")}
          disabled={!!busy}
          onClick={backToApps}
        >
          <Layers size={15} />
          <span>{ui("Back to My apps")}</span>
        </Button>
        <div
          className="workspace-switch"
          title={`${application.name} · ${application.short_code}`}
        >
          <span className="workspace-avatar" aria-hidden="true">
            {application.name.slice(0, 1).toUpperCase() || "•"}
          </span>
          <div>
            <strong>
              <span>{application.name}</span>
              <code
                title={
                  production
                    ? ui("Supported production channel")
                    : canonical
                      ? ui("Local USSD code")
                      : ui("Assigned shortcode {0}", {
                          0: application.short_code,
                        })
                }
              >
                {production
                  ? ui("Web Chat only")
                  : application.short_code ||
                    (canonical ? ui("Not bound") : "")}
              </code>
            </strong>
          </div>
        </div>
        <p className="nav-label" lang={language}>
          {t.workspace}
        </p>
        <nav id="workspace-navigation-links" aria-label={ui("Main navigation")}>
          {nav.map((item) => (
            <Button
              iconOnly={sidebarCollapsed && !isMobile}
              lang={language}
              key={item.id}
              aria-label={
                sidebarCollapsed && !isMobile ? t[item.id] : undefined
              }
              title={t[item.id]}
              className={`nav-item ${page === item.id ? "active" : ""}`}
              aria-current={page === item.id ? "page" : undefined}
              onClick={() => goPage(item.id)}
            >
              <item.icon size={19} />
              <span>{t[item.id]}</span>
              {item.id === "ai" && (
                <span className="nav-new" aria-hidden="true">
                  {ui("AI")}
                </span>
              )}
            </Button>
          ))}
        </nav>
        <div className="sidebar-tip">
          <Sparkles size={21} />
          <strong>{ui("Human intent. AI precision.")}</strong>
          <p>
            {ui("Propose with AI. Review the diff. You decide what ships.")}
          </p>
          <Button onClick={() => goPage("ai")}>
            {ui("Open assistant ")}
            <ArrowRight size={14} />
          </Button>
        </div>
        <div className="sidebar-bottom">
          <div className="role-avatar" aria-hidden="true">
            {identity.role.slice(0, 1).toUpperCase()}
          </div>
          <div>
            <strong title={identity.customer.name}>
              {identity.customer.name}
            </strong>
          </div>
          <Button
            lang={language}
            className="icon-button"
            aria-label={t.signOut}
            title={t.signOut}
            disabled={!!busy}
            onClick={logout}
          >
            <LogOut size={17} />
          </Button>
        </div>
      </div>
      <div
        className="main-area"
        inert={isMobile && mobileOpen}
        aria-hidden={isMobile && mobileOpen ? true : undefined}
      >
        <header className="topbar workspace-header">
          <div className="workspace-header-content">
            <Button
              className="icon-button mobile-menu"
              aria-label={ui("Open navigation")}
              aria-expanded={mobileOpen}
              aria-controls="workspace-navigation"
              onClick={() => setMobileOpen(true)}
            >
              <MenuIcon size={22} />
            </Button>
            <section
              className="selected-app-bar"
              aria-label={ui("Selected app workspace")}
            >
              <Label htmlFor="workspace-app-switcher">{ui("App")}</Label>
              <div className="header-app-title">
                <Select
                  id="workspace-app-switcher"
                  aria-label={ui("Switch app")}
                  title={`${application.name} · ${application.short_code}`}
                  value={application.id}
                  disabled={!!busy}
                  onChange={(event) => {
                    const next = apps?.find(
                      (item) => item.id === event.target.value,
                    );
                    if (next) void selectApplication(next);
                  }}
                >
                  {apps?.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · {item.short_code}
                    </option>
                  ))}
                </Select>
                <StatusBadge
                  className="app-status"
                  status={application.status}
                />
              </div>
            </section>
            <div className="topbar-right">
              <StatusBadge
                className="api-badge"
                status="connected"
                title={ui("API authenticated")}
              >
                {ui("Connected")}
              </StatusBadge>
              {languageControl}
              <Badge className="role-badge" color="brand">
                {ui(identity.role)}
              </Badge>
            </div>
          </div>
        </header>
        {(canonical || application.status !== "active") && (
          <div className="app-availability-notice" role="status">
            {canonical && application.status === "paused" && (
              <>
                {ui(
                  "New channel sessions are blocked. Already admitted conversations may continue.",
                )}{" "}
              </>
            )}
            {canonical && application.status === "unpublished" && (
              <>
                {ui(
                  "New and existing channel requests are blocked. Already admitted in-flight operations cannot be cancelled.",
                )}{" "}
              </>
            )}
            {!canonical &&
              (application.status === "draft"
                ? ui("Draft app")
                : ui("Paused app"))}{" "}
            {ui(
              production
                ? "Production Web Chat requires business verification and separate Admin approval. USSD is not enabled."
                : canonical
                  ? "Production remains disabled. Bind a local test code after publication."
                  : " · New real sessions are disabled. Existing sessions continue. Menu publication does not activate the app.",
            )}
          </div>
        )}
        <main
          id="main-content"
          tabIndex={-1}
          className={
            page === "studio"
              ? `studio-page${modernStudio ? " studio-page--canvas" : ""}`
              : undefined
          }
        >
          <div className="page-heading">
            <div>
              <span className="eyebrow">
                {page === "studio"
                  ? ui("DESIGN & CONFIGURE")
                  : page === "ai"
                    ? ui("INTELLIGENCE, WITH INTENTION")
                    : page === "history"
                      ? ui("TRACEABLE BY DESIGN")
                      : ui("YOUR CONVERSATION CONTROL CENTER")}
              </span>
              <h1 id="page-title" tabIndex={-1} lang={language}>
                {t[page]}
                {page === "overview" && <span className="heading-dot">.</span>}
              </h1>
              <p
                className={
                  page === "studio" && modernStudio ? "sr-only" : undefined
                }
                lang={page === "overview" ? "en" : language}
              >
                {page === "overview"
                  ? ui(
                      production
                        ? "Only explicitly approved Web Chat publications can run in production."
                        : canonical
                          ? "Local USSD usage and publication belong to this app. Production remains disabled."
                          : "Sessions and publication belong to this app. Request and error counters cover all apps in the current worker.",
                    )
                  : page === "studio"
                    ? t.studioSub
                    : page === "ai"
                      ? t.aiSub
                      : page === "integrations"
                        ? t.integrationsSub
                        : page === "delivery"
                          ? t.deliverySub
                          : page === "settings"
                            ? t.settingsSub
                            : t.historySub}
              </p>
            </div>
            <Button
              className="secondary"
              iconOnly={page === "studio" && modernStudio}
              disabled={!!busy || dataLoading}
              onClick={() => api && action("refresh", () => refreshData(api))}
            >
              <RefreshCw size={15} className={dataLoading ? "spin" : ""} />{" "}
              {ui(" Refresh data")}
            </Button>
          </div>
          {error && !publishOpen && !saveDraftOpen && !draftToDelete && (
            <MessageBar className="alert error" role="alert">
              <strong>{ui("Action could not complete.")}</strong> {ui(error)}
              <Button
                className="icon-button"
                aria-label={ui("Dismiss error")}
                onClick={() => setError("")}
              >
                <X size={16} />
              </Button>
            </MessageBar>
          )}
          {hasJsonErrors && (
            <MessageBar className="alert error" role="alert">
              {ui(
                "A JSON editor contains unparsed changes. Correct it before saving, publishing or requesting a proposal. Unparsed text is not part of the working menu.",
              )}
            </MessageBar>
          )}

          {page === "overview" && (
            <>
              <section className="overview-banner">
                <div>
                  <span className="eyebrow">{ui("LIVE CONFIGURATION")}</span>
                  <h2>{menu.name || ui("Unnamed configuration")}</h2>
                  <p>
                    {ui(
                      "Your published service, visualized. Your next improvement, one draft away.",
                    )}
                  </p>
                  <Button
                    className="banner-button"
                    onClick={() => setPage("studio")}
                  >
                    {ui("Open Menu Studio ")}
                    <ArrowRight size={16} />
                  </Button>
                </div>
                <div className="banner-art" aria-hidden="true">
                  <Network size={90} />
                  <div>
                    <span />
                    <span />
                    <span />
                  </div>
                </div>
                <div className="banner-version">
                  {ui("Published ")}
                  <strong>
                    {liveVersion === null
                      ? ui("Unavailable")
                      : `v${liveVersion}`}
                  </strong>
                </div>
              </section>
              {dataState("overview", overview === null)}
              <section
                className="metric-grid"
                aria-label={ui("Live service metrics")}
              >
                {[
                  {
                    label: ui(
                      canonical ? "Local USSD requests" : "Total requests",
                    ),
                    value: overview?.requests_total,
                    icon: Activity,
                    tone: "violet",
                    scope: ui(
                      canonical
                        ? "Selected app only"
                        : "Current worker · all apps",
                    ),
                  },
                  {
                    label: ui(canonical ? "USSD sessions" : "Active sessions"),
                    value: canonical
                      ? overview?.sessions_total
                      : overview?.active_sessions,
                    icon: Network,
                    tone: "blue",
                    scope: ui("Selected app only"),
                  },
                  {
                    label: ui("Total errors"),
                    value: overview?.errors_total,
                    icon: CircleHelp,
                    tone: "amber",
                    scope: ui("Current worker · all apps"),
                  },
                  {
                    label: ui("Published version"),
                    value: overview?.published_version,
                    icon: GitBranch,
                    tone: "green",
                    scope: ui("Selected app only"),
                  },
                ].map((metric) => (
                  <article className="metric-card" key={metric.label}>
                    <div>
                      <span>{ui(metric.label)}</span>
                      <div className={`metric-icon ${metric.tone}`}>
                        <metric.icon size={19} />
                      </div>
                    </div>
                    <strong>
                      {metric.value === undefined
                        ? "—"
                        : metric.value.toLocaleString(
                            interfaceLanguage === "fr" ? "fr-CD" : "en-US",
                          )}
                    </strong>
                    <small>
                      {metric.value === undefined
                        ? ui("Live data unavailable")
                        : metric.scope}
                    </small>
                  </article>
                ))}
              </section>
              <div className="overview-grid">
                <Card as="section" className="card">
                  <div className="card-heading">
                    <h2>{ui("Configuration at a glance")}</h2>
                    <GitBranch size={19} />
                  </div>
                  <dl className="details-list">
                    <div>
                      <dt>{ui("Customer-defined nodes")}</dt>
                      <dd>{uiNumber(Object.keys(menu.nodes).length)}</dd>
                    </div>
                    <div>
                      <dt>{ui("Entry menu")}</dt>
                      <dd>
                        <code>{menu.start}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>{ui("Shared variables")}</dt>
                      <dd>
                        {uiNumber(
                          experience
                            ? Object.keys(
                                canvasDefinition(experience).variables,
                              ).length
                            : Object.keys(menu.variables).length,
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>{ui("Working base version")}</dt>
                      <dd>v{baseVersion}</dd>
                    </div>
                    <div>
                      <dt>{ui("Database")}</dt>
                      <dd>{overview?.database_kind ?? ui("Unavailable")}</dd>
                    </div>
                    {!canonical && (
                      <div>
                        <dt>{ui("Redis")}</dt>
                        <dd>
                          {overview
                            ? overview.redis_enabled
                              ? ui("Enabled")
                              : ui("Disabled")
                            : ui("Unavailable")}
                        </dd>
                      </div>
                    )}
                  </dl>
                  <div
                    className={`validation-summary ${issues.length ? "warning" : ""}`}
                  >
                    {issues.length ? (
                      <>
                        <CircleHelp size={17} /> {uiNumber(issues.length)}{" "}
                        {ui(" configuration issue(s) to review")}
                      </>
                    ) : (
                      <>
                        <Check size={17} /> {ui(" Local graph checks passed")}
                      </>
                    )}
                  </div>
                </Card>
                <Card as="section" className="card">
                  <div className="card-heading">
                    <h2>{ui("Recent activity")}</h2>
                    <Button
                      className="text-button"
                      onClick={() => setPage("history")}
                    >
                      {ui("View all ")}
                      <ArrowRight size={14} />
                    </Button>
                  </div>
                  {dataState("audit", !audit?.length)}
                  <div className="activity-list">
                    {audit?.slice(0, 5).map((item) => (
                      <div className="activity-item" key={item.id}>
                        <span className="activity-icon">
                          <History size={15} />
                        </span>
                        <div>
                          <strong>{item.action}</strong>
                          <p>
                            {item.actor}
                            {item.version !== null &&
                              ui(" · v{0}", { 0: item.version })}
                          </p>
                        </div>
                        <time>{uiDate(item.created_at)}</time>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
              <section className="workflow-card">
                <span className="workflow-icon">
                  <Sparkles size={22} />
                </span>
                <div>
                  <h3>{ui("A thoughtful way to ship changes")}</h3>
                  <p>
                    {ui(
                      "Design locally → validate → save a draft → review → explicitly publish.",
                    )}
                  </p>
                </div>
                <Button className="secondary" onClick={() => setPage("ai")}>
                  {ui("Explore AI assistant ")}
                  <ArrowRight size={15} />
                </Button>
              </section>
            </>
          )}

          {page === "studio" && (
            <>
              <div className="studio-toolbar">
                <div className="working-status">
                  <span className={`dot ${dirty ? "amber" : "green"}`} />
                  <strong lang={language}>{dirty ? t.local : t.synced}</strong>
                  <span>
                    {ui("base v")}
                    {baseVersion}
                  </span>
                  {currentDraft && (
                    <StatusBadge status="draft">
                      {ui("Saved draft")}
                    </StatusBadge>
                  )}
                </div>
                <div className="toolbar-actions">
                  <Label className="studio-draft-title">
                    <span className={modernStudio ? "sr-only" : undefined}>
                      {ui("Draft title")}
                    </span>
                    <Input
                      aria-label={ui("Draft title")}
                      value={draftTitle}
                      onChange={(event) => setDraftTitle(event.target.value)}
                      disabled={!editable || !!busy}
                      placeholder={ui("Name your draft")}
                    />
                  </Label>
                  <Button
                    lang={language}
                    className={modernStudio ? "primary" : "secondary"}
                    iconOnly={modernStudio}
                    disabled={
                      !editable ||
                      !!busy ||
                      !draftTitle.trim() ||
                      !!issues.length ||
                      hasJsonErrors
                    }
                    onClick={saveDraft}
                  >
                    <Save size={15} />
                    {t.save}
                  </Button>
                  {api instanceof ControlWorkspace && experience && (
                    <Button
                      icon={<ShieldCheck />}
                      iconOnly={modernStudio}
                      className="secondary"
                      disabled={!!busy || hasJsonErrors}
                      onClick={() =>
                        void action("validate", async () => {
                          await api.control.validate(
                            application.id,
                            experience,
                          );
                          setNotice("The canonical experience is valid.");
                        })
                      }
                    >
                      {ui("Validate experience")}
                    </Button>
                  )}
                  <DialogButton
                    lang={language}
                    className={modernStudio ? "secondary" : "primary"}
                    iconOnly={modernStudio}
                    title={
                      !publishable
                        ? ui(
                            "Only an admin with publication permission can publish.",
                          )
                        : issues.length
                          ? ui("Resolve validation issues before publishing.")
                          : undefined
                    }
                    disabled={
                      !publishable || !!busy || !!issues.length || hasJsonErrors
                    }
                    onClick={() => {
                      setError("");
                      setPublishOpen(true);
                    }}
                  >
                    <Rocket size={15} />
                    {t.publish}
                  </DialogButton>
                </div>
              </div>
              <StudioDrafts compact={modernStudio}>
                <Label>
                  {ui("Saved drafts")}
                  <Select
                    aria-label={ui("Select saved draft")}
                    value={draftId}
                    disabled={!!busy || drafts === null}
                    onChange={(event) => {
                      const draft =
                        drafts?.find(
                          (item) => item.id === event.target.value,
                        ) ||
                        (loadedDraft?.id === event.target.value
                          ? loadedDraft
                          : null);
                      if (draft) loadDraft(draft);
                    }}
                  >
                    <option value="">{ui("Choose a draft…")}</option>
                    {loadedDraft?.status === "draft" &&
                      !drafts?.some((draft) => draft.id === loadedDraft.id) && (
                        <option value={loadedDraft.id}>
                          {loadedDraft.title} {ui(" · base v")}
                          {loadedDraft.base_version}
                        </option>
                      )}
                    {drafts
                      ?.filter((draft) => draft.status === "draft")
                      .map((draft) => (
                        <option key={draft.id} value={draft.id}>
                          {draft.title} {ui(" · base v")}
                          {draft.base_version}
                        </option>
                      ))}
                  </Select>
                </Label>
                <Button
                  className="secondary draft-reload"
                  disabled={!currentDraft || !!busy}
                  onClick={() =>
                    currentDraft &&
                    loadDraft(
                      drafts?.find((draft) => draft.id === currentDraft.id) ??
                        currentDraft,
                    )
                  }
                >
                  <ArrowDownToLine size={15} /> {ui(" Reload draft")}
                </Button>
                <DialogButton
                  lang={language}
                  className="secondary danger"
                  disabled={!editable || !currentDraft || !!busy}
                  onClick={() =>
                    currentDraft && requestDraftDeletion(currentDraft)
                  }
                >
                  <Trash2 size={15} />
                  {t.deleteDraft}
                </DialogButton>
                <Button
                  lang={language}
                  className="secondary"
                  disabled={!!busy}
                  onClick={reloadLive}
                >
                  <RefreshCw size={15} />
                  {t.reload}
                </Button>
              </StudioDrafts>
              {dataErrors.drafts && dataState("drafts", false)}
              {issues.length > 0 && (
                <details className="validation-errors">
                  <summary>
                    {uiNumber(issues.length)}{" "}
                    {ui(
                      " validation issue(s) — saving, publishing and AI proposals are disabled",
                    )}
                  </summary>
                  <ul>
                    {issues.map((issue) => (
                      <li key={issue}>{ui(issue)}</li>
                    ))}
                  </ul>
                </details>
              )}
              <div
                ref={studio}
                className={`studio-grid${modernStudio ? " modern-studio inspector-hidden" : inspectorVisible ? "" : " inspector-hidden"}`}
              >
                <StudioInspector
                  modern={modernStudio}
                  open={modernStudio ? flowSettingsOpen : inspectorVisible}
                  onClose={() => setFlowSettingsOpen(false)}
                >
                  {experience ? (
                    <FlowSettings
                      document={experience}
                      editable={editable && !busy}
                      onValidity={jsonValidity}
                      client={
                        api instanceof ControlWorkspace
                          ? api.control
                          : undefined
                      }
                      appId={application.id}
                      onChange={updateExperience}
                    />
                  ) : (
                    <MenuEditor
                      key={`${application.id}-editor`}
                      menu={menu}
                      selected={selected}
                      editable={editable && !busy}
                      canonical={canonical}
                      selectedTab={inspectorTab}
                      onTab={setInspectorTab}
                      onChange={updateMenu}
                      onSelect={setSelected}
                      onJsonValidity={jsonValidity}
                      actions={
                        <div className="editor-save-bar">
                          <DialogButton
                            lang={language}
                            className="primary"
                            aria-label={t.saveChanges}
                            title={t.save}
                            disabled={
                              !editable ||
                              !!busy ||
                              !dirty ||
                              !!issues.length ||
                              hasJsonErrors
                            }
                            onClick={() => {
                              setError("");
                              setSaveDraftOpen(true);
                            }}
                          >
                            <Save size={15} />
                            {ui("Save")}
                          </DialogButton>
                          <span
                            className="editor-draft-status"
                            role="status"
                            title={
                              currentDraft && !dirty
                                ? ui("Draft saved")
                                : ui("Draft only")
                            }
                          >
                            <Badge
                              size="medium"
                              color={
                                currentDraft && !dirty ? "success" : "subtle"
                              }
                              aria-hidden="true"
                            >
                              {currentDraft && !dirty
                                ? ui("Saved")
                                : ui("Draft")}
                            </Badge>
                            <span className="sr-only">
                              {currentDraft && !dirty
                                ? ui("Draft saved")
                                : ui("Draft only")}
                            </span>
                          </span>
                        </div>
                      }
                    />
                  )}
                </StudioInspector>
                <div className="studio-visuals">
                  <section
                    className="graph-panel"
                    aria-labelledby="menu-canvas-title"
                  >
                    <div className="graph-header">
                      <h2 id="menu-canvas-title" className="sr-only">
                        <Network size={17} /> {ui(" Menu canvas")}
                      </h2>
                      <span className="canvas-step-count">
                        {uiNumber(Object.keys(menu.nodes).length)}{" "}
                        {ui(" nodes · Drag to arrange preview")}
                      </span>
                      <div
                        className="canvas-header-actions"
                        role="group"
                        aria-label={ui("Canvas workspace controls")}
                      >
                        <Button
                          type="button"
                          iconOnly
                          icon={<Undo2 />}
                          className="canvas-history-control"
                          disabled={
                            !editable ||
                            !!busy ||
                            hasJsonErrors ||
                            !editHistory.canUndo
                          }
                          onClick={() => travelHistory("undo")}
                          title={ui("Undo · Ctrl/Cmd+Z")}
                        >
                          {ui("Undo canvas change")}
                        </Button>
                        <Button
                          type="button"
                          iconOnly
                          icon={<Redo2 />}
                          className="canvas-history-control"
                          disabled={
                            !editable ||
                            !!busy ||
                            hasJsonErrors ||
                            !editHistory.canRedo
                          }
                          onClick={() => travelHistory("redo")}
                          title={ui("Redo · Ctrl/Cmd+Shift+Z")}
                        >
                          {ui("Redo canvas change")}
                        </Button>
                        {modernStudio ? (
                          <Button
                            type="button"
                            iconOnly
                            icon={<Settings />}
                            aria-expanded={flowSettingsOpen}
                            disabled={canvasEditing}
                            onClick={() => {
                              setInspectorTab("settings");
                              setFlowSettingsOpen(true);
                            }}
                          >
                            {ui("Flow settings")}
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            iconOnly
                            icon={
                              inspectorVisible ? (
                                <PanelLeftClose />
                              ) : (
                                <PanelLeftOpen />
                              )
                            }
                            aria-expanded={inspectorVisible}
                            aria-controls="studio-inspector"
                            onClick={() =>
                              setInspectorVisible(!inspectorVisible)
                            }
                          >
                            {ui(
                              inspectorVisible
                                ? "Hide inspector"
                                : "Show inspector",
                            )}
                          </Button>
                        )}
                        <DialogButton
                          lang={language}
                          iconOnly={modernStudio}
                          className="primary simulator-launch"
                          disabled={
                            hasJsonErrors || (generic && issues.length > 0)
                          }
                          onClick={() => setSimulatorOpen(true)}
                        >
                          <Smartphone size={17} /> {ui("Simulator")}
                        </DialogButton>
                      </div>
                    </div>
                    {experience ? (
                      <ExperienceCanvas
                        key={application.id}
                        document={experience}
                        selected={selected}
                        editable={editable && !busy}
                        onSelect={setSelected}
                        onChange={updateExperience}
                        onUndo={() => travelHistory("undo")}
                        onRedo={() => travelHistory("redo")}
                        canUndo={
                          editable &&
                          !busy &&
                          !hasJsonErrors &&
                          editHistory.canUndo
                        }
                        canRedo={
                          editable &&
                          !busy &&
                          !hasJsonErrors &&
                          editHistory.canRedo
                        }
                        onEditingChange={setCanvasEditing}
                        overlayOpen={flowSettingsOpen || simulatorOpen}
                      />
                    ) : (
                      <MenuGraph
                        key={application.id}
                        menu={menu}
                        selected={selected}
                        onSelect={setSelected}
                        editable={canonical ? editable && !busy : true}
                      />
                    )}
                  </section>
                  {simulatorOpen && (
                    <Modal
                      busy={false}
                      className="simulator-dialog"
                      dismissOnOutside
                      aria-label={ui("Simulator")}
                      onClose={() => setSimulatorOpen(false)}
                    >
                      {api instanceof ControlWorkspace && experience ? (
                        <RuntimePhone
                          client={api.control}
                          appId={application.id}
                          document={experience}
                          editable={editable && !busy}
                          variant="phone"
                        />
                      ) : (
                        <PhoneSimulator
                          key={`${application.id}-simulator`}
                          menu={menu}
                          phoneOnly
                        />
                      )}
                    </Modal>
                  )}
                  <div className="studio-previews">
                    {api && !canonical && (
                      <TrustedPreview
                        key={application.id}
                        api={api}
                        menu={menu}
                        node={selected}
                      />
                    )}
                  </div>
                </div>
              </div>
              <p className="footnote">
                <ShieldCheck size={14} />{" "}
                {ui(
                  " The simulator uses only this working configuration. Unsupported branches remain unsupported. Canvas positions are visual only.",
                )}
              </p>
            </>
          )}

          {page === "ai" && (
            <AiAssistant
              identity={identity}
              editable={editable}
              busy={busy}
              aiConfirmed={aiConfirmed}
              baseVersion={baseVersion}
              instruction={instruction}
              setInstruction={setInstruction}
              issues={issues}
              hasJsonErrors={hasJsonErrors}
              propose={propose}
              proposal={proposal}
              changes={changes}
              staleProposal={staleProposal}
              proposalIssues={proposalIssues}
              onDismiss={() => {
                setProposal(null);
                setProposalBase(null);
              }}
              applyProposal={applyProposal}
              question={question}
              setQuestion={setQuestion}
              explain={explain}
              answer={answer}
            />
          )}

          {page === "integrations" && (
            <>
              <div className="studio-toolbar">
                <div className="working-status">
                  <span className={`dot ${dirty ? "amber" : "green"}`} />
                  <strong lang={language}>{dirty ? t.local : t.synced}</strong>
                  <span>
                    {ui("base v")}
                    {baseVersion}
                  </span>
                </div>
                <Button className="secondary" onClick={() => goPage("studio")}>
                  {ui("Review, save & publish in Menu Studio ")}
                  <ArrowRight size={15} />
                </Button>
              </div>
              {!!issues.length && (
                <details className="validation-errors">
                  <summary>
                    {uiNumber(issues.length)} {ui(" configuration issue(s)")}
                  </summary>
                  <ul>
                    {issues.map((issue) => (
                      <li key={issue}>{ui(issue)}</li>
                    ))}
                  </ul>
                </details>
              )}
              {api instanceof ControlWorkspace ? (
                <>
                  {!production && (
                    <CanonicalUssdPanel
                      client={api.control}
                      appId={application.id}
                      versions={controlVersions}
                      publisher={publishable}
                      editable={editable}
                      onBound={(binding) =>
                        appUpdated({
                          ...application,
                          short_code: binding.service_key ?? "",
                        })
                      }
                    />
                  )}
                  <CanonicalChannelsPanel
                    client={api.control}
                    appId={application.id}
                    versions={controlVersions}
                    publisher={publishable}
                  />
                </>
              ) : (
                <IntegrationsEditor
                  key={application.id}
                  api={api || undefined}
                  menu={menu}
                  editable={editable && !busy}
                  onChange={updateMenu}
                  onJsonValidity={jsonValidity}
                />
              )}
            </>
          )}
          {page === "delivery" && (
            <Card as="section" className="card delivery-records">
              {canonical && (
                <MessageBar className="alert warning">
                  {ui(unavailable)}
                </MessageBar>
              )}
              <div className="card-heading">
                <h2>
                  <PackageCheck size={20} /> {ui(" Completion delivery outbox")}
                </h2>
                <Badge className="pill">
                  {recordTotals.outbox ?? outbox?.length ?? "—"}{" "}
                  {ui(" records")}
                </Badge>
              </div>
              <p className="muted">
                {ui(
                  "Configured actions queued after a USSD session ends, not SMS messages or menu history. Refresh to retrieve their current status.",
                )}
              </p>
              <p className="muted small">
                {ui(
                  "Failed deliveries retry automatically. After five failed attempts, they are marked dead. Only admins can explicitly request a retry.",
                )}
              </p>
              {dataState("outbox", !outbox?.length)}
              {!!outbox?.length && (
                <HistoryTable
                  api={api}
                  endpoint="outbox"
                  label={ui("Completion delivery records")}
                  caption={ui("Completion deliveries")}
                  initialItems={outbox}
                  initialTotal={recordTotals.outbox}
                  defaultSort="next_attempt_at"
                  blocked={!!busy || dataLoading}
                  columns={[
                    { label: "Delivery", key: "id" },
                    { label: "Status", key: "status" },
                    { label: "Attempts", key: "attempts" },
                    { label: "Next attempt", key: "next_attempt_at" },
                    { label: "Last error", key: "last_error" },
                    { label: "Action" },
                  ]}
                  renderRow={(item) => (
                    <TableRow key={item.id} role="row">
                      <HistoryCell label={ui("Delivery")}>
                        <code>{item.id}</code>
                      </HistoryCell>
                      <HistoryCell label={ui("Status")}>
                        <StatusBadge status={item.status} />
                      </HistoryCell>
                      <HistoryCell label={ui("Attempts")}>
                        {uiNumber(item.attempts)}
                      </HistoryCell>
                      <HistoryCell label={ui("Next attempt")}>
                        {item.status !== "pending" ||
                        item.next_attempt_at === null
                          ? "—"
                          : uiDate(item.next_attempt_at)}
                      </HistoryCell>
                      <HistoryCell label={ui("Last error")}>
                        {item.last_error ?? "—"}
                      </HistoryCell>
                      <HistoryCell label={ui("Action")}>
                        <Button
                          iconOnly
                          className="small-button"
                          aria-label={ui("Request retry: delivery {0}", {
                            0: item.id,
                          })}
                          disabled={identity.role !== "admin" || !!busy}
                          onClick={() => retryDelivery(item.id)}
                        >
                          <RefreshCw size={14} /> {ui(" Request retry")}
                        </Button>
                      </HistoryCell>
                    </TableRow>
                  )}
                />
              )}
            </Card>
          )}
          {page === "settings" && (
            <AppSettings
              canonical={canonical}
              availabilityClient={
                api instanceof ControlWorkspace ? api.control : undefined
              }
              key={application.id}
              api={api}
              app={application}
              identity={identity}
              onUpdated={appUpdated}
              onDirty={setSettingsDirty}
              onBusy={(value) => setBusy(value ? "app-settings" : null)}
            />
          )}
          {page === "history" && (
            <div className="history-stack">
              <Card
                as="section"
                className="card"
                aria-labelledby="history-drafts-title"
              >
                <div className="card-heading">
                  <h2 id="history-drafts-title">
                    <Save size={18} /> {ui(" Saved drafts")}
                  </h2>
                  <Badge className="pill">
                    {recordTotals.drafts ?? drafts?.length ?? "—"}{" "}
                    {ui(" records")}
                  </Badge>
                </div>
                <p className="muted small">
                  {ui(
                    "Load a saved configuration locally to inspect or edit it. Published menus remain unchanged.",
                  )}
                </p>
                {dataState("drafts", !drafts?.length)}
                {!!drafts?.length && (
                  <HistoryTable
                    api={api}
                    endpoint="drafts"
                    label={ui("Saved draft records")}
                    caption={ui("Saved drafts")}
                    initialItems={drafts}
                    initialTotal={recordTotals.drafts}
                    defaultSort="created_at"
                    blocked={!!busy || dataLoading}
                    columns={[
                      { label: "Title", key: "title" },
                      { label: "Base version", key: "base_version" },
                      { label: "Created by", key: "created_by" },
                      { label: "Created", key: "created_at" },
                      { label: "Status", key: "status" },
                      { label: "Action" },
                    ]}
                    renderRow={(draft) => (
                      <TableRow key={draft.id} role="row">
                        <HistoryCell label={ui("Title")}>
                          <strong>{draft.title}</strong>
                        </HistoryCell>
                        <HistoryCell label={ui("Base version")}>
                          v{draft.base_version}
                        </HistoryCell>
                        <HistoryCell label={ui("Created by")}>
                          {draft.created_by}
                        </HistoryCell>
                        <HistoryCell label={ui("Created")}>
                          {uiDate(draft.created_at)}
                        </HistoryCell>
                        <HistoryCell label={ui("Status")}>
                          <StatusBadge status={draft.status} />
                        </HistoryCell>
                        <HistoryCell label={ui("Action")}>
                          <div className="draft-record-actions">
                            <Button
                              iconOnly
                              className="small-button"
                              aria-label={ui("Load locally: {0}", {
                                0: draft.title,
                              })}
                              disabled={!!busy}
                              onClick={() => {
                                if (loadDraft(draft)) setPage("studio");
                              }}
                            >
                              <ArrowDownToLine size={14} />{" "}
                              {ui(" Load locally")}
                            </Button>
                            {draft.status === "draft" && (
                              <DialogButton
                                iconOnly
                                lang={language}
                                className="small-button danger"
                                aria-label={`${t.deleteDraft}: ${draft.title}`}
                                disabled={!editable || !!busy}
                                onClick={() => requestDraftDeletion(draft)}
                              >
                                <Trash2 size={14} />
                                {t.deleteDraft}
                              </DialogButton>
                            )}
                          </div>
                        </HistoryCell>
                      </TableRow>
                    )}
                  />
                )}
              </Card>
              <Card
                as="section"
                className="card"
                aria-labelledby="history-versions-title"
              >
                <div className="card-heading">
                  <h2 id="history-versions-title">
                    <GitBranch size={19} /> {ui(" Published versions")}
                  </h2>
                  <Badge className="pill">
                    {recordTotals.versions ?? versions?.length ?? "—"}{" "}
                    {ui(" records")}
                  </Badge>
                </div>
                <p className="muted small">
                  {ui(
                    "Restore loads a working copy. Save it as a draft; publishing is always separate.",
                  )}
                </p>
                {dataState("versions", !versions?.length)}
                {!!versions?.length && (
                  <HistoryTable
                    api={api}
                    endpoint="versions"
                    label={ui("Published version records")}
                    caption={ui("Published versions")}
                    initialItems={versions}
                    initialTotal={recordTotals.versions}
                    defaultSort="version"
                    blocked={!!busy || dataLoading}
                    columns={[
                      { label: "Version", key: "version" },
                      { label: "Published", key: "published_at" },
                      { label: "Actor", key: "actor" },
                      { label: "Action" },
                    ]}
                    renderRow={(version) => (
                      <TableRow key={version.version} role="row">
                        <HistoryCell label={ui("Version")}>
                          <Badge className="version-mark" color="brand">
                            v{version.version}
                          </Badge>
                          {version.version === liveVersion && (
                            <StatusBadge
                              status="published"
                              className="live-pill"
                            >
                              {ui(canonical ? "Latest publication" : "Live")}
                            </StatusBadge>
                          )}
                        </HistoryCell>
                        <HistoryCell label={ui("Published")}>
                          {uiDate(version.published_at)}
                        </HistoryCell>
                        <HistoryCell label={ui("Actor")}>
                          {version.actor}
                        </HistoryCell>
                        <HistoryCell label={ui("Action")}>
                          <div className="draft-record-actions">
                            <Button
                              iconOnly
                              className="small-button"
                              aria-label={ui(
                                "Restore into draft: version {0}",
                                {
                                  0: version.version,
                                },
                              )}
                              disabled={!editable || !!busy}
                              onClick={() => restore(version.version)}
                            >
                              <History size={14} /> {ui(" Restore into draft")}
                            </Button>
                            {api instanceof ControlWorkspace && version.id && (
                              <Button
                                className="small-button"
                                disabled={!!busy}
                                aria-label={ui(
                                  "Manage availability: version {0}",
                                  { 0: uiNumber(version.version) },
                                )}
                                onClick={() =>
                                  setAvailabilityVersion({
                                    id: version.id!,
                                    version: version.version,
                                    applicationId: application.id,
                                  })
                                }
                              >
                                <Pause size={14} /> {ui("Manage availability")}
                              </Button>
                            )}
                          </div>
                        </HistoryCell>
                      </TableRow>
                    )}
                  />
                )}
              </Card>
              {availabilityVersion?.id &&
                availabilityVersion.applicationId === application.id &&
                api instanceof ControlWorkspace && (
                  <ScopedAvailability
                    key={`${application.id}:${availabilityVersion.id}`}
                    client={api.control}
                    app={application}
                    admin={identity.role === "admin"}
                    version={{
                      id: availabilityVersion.id,
                      number: availabilityVersion.version,
                    }}
                    onClose={() => setAvailabilityVersion(null)}
                    onBusy={(value) => setBusy(value ? "availability" : null)}
                    onUpdated={(result) =>
                      appUpdated({
                        ...application,
                        status: application.published_version
                          ? result.application_availability.state
                          : "draft",
                        availability: result.application_availability,
                      })
                    }
                  />
                )}
              <Card
                as="section"
                className="card"
                aria-labelledby="history-audit-title"
              >
                <div className="card-heading">
                  <h2 id="history-audit-title">
                    <History size={19} /> {ui(" Audit trail")}
                  </h2>
                  <Badge className="pill">
                    {recordTotals.audit ?? audit?.length ?? "—"}{" "}
                    {ui(" records")}
                  </Badge>
                </div>
                <p className="muted small">
                  {ui("Read-only, backend-recorded workspace activity.")}
                </p>
                {dataState("audit", !audit?.length)}
                {!!audit?.length && (
                  <HistoryTable
                    api={api}
                    endpoint="audit"
                    label={ui("Audit trail records")}
                    caption={ui("Audit trail")}
                    initialItems={audit}
                    initialTotal={recordTotals.audit}
                    defaultSort="id"
                    blocked={!!busy || dataLoading}
                    columns={[
                      { label: "Event", key: "id" },
                      { label: "Action", key: "action" },
                      { label: "Actor", key: "actor" },
                      { label: "Version", key: "version" },
                      { label: "Timestamp", key: "created_at" },
                    ]}
                    renderRow={(item) => (
                      <TableRow key={item.id} role="row">
                        <HistoryCell label={ui("Event")}>
                          <code>#{item.id}</code>
                        </HistoryCell>
                        <HistoryCell label={ui("Action")}>
                          <strong>
                            <AvailabilityAuditAction
                              action={item.action}
                              details={item.details}
                            />
                          </strong>
                          {item.details && (
                            <>
                              <AvailabilityAuditDetails
                                details={item.details}
                              />
                              {item.details.scope === "version" &&
                                item.details.version_id &&
                                api instanceof ControlWorkspace && (
                                  <Button
                                    className="small-button"
                                    disabled={!!busy}
                                    aria-label={ui(
                                      "Manage availability: version changed {0}",
                                      { 0: uiDate(item.created_at) },
                                    )}
                                    onClick={() =>
                                      setAvailabilityVersion({
                                        id: item.details!.version_id!,
                                        applicationId: application.id,
                                      })
                                    }
                                  >
                                    <Pause size={14} />{" "}
                                    {ui("Manage availability")}
                                  </Button>
                                )}
                            </>
                          )}
                        </HistoryCell>
                        <HistoryCell label={ui("Actor")}>
                          {item.actor}
                        </HistoryCell>
                        <HistoryCell label={ui("Version")}>
                          {item.version === null ? "—" : `v${item.version}`}
                        </HistoryCell>
                        <HistoryCell label={ui("Timestamp")}>
                          {uiDate(item.created_at)}
                        </HistoryCell>
                      </TableRow>
                    )}
                  />
                )}
              </Card>
            </div>
          )}
        </main>
        <footer className="app-footer">
          <span>
            Servinexa <span className="footer-separator">/</span>{" "}
            {ui(" Customer-defined conversations")}
          </span>
          <span>
            <span className="dot violet" />{" "}
            {ui(" Nothing publishes without confirmation.")}
          </span>
        </footer>
      </div>
      {publishOpen && (
        <PublishDialog
          canonical={canonical}
          version={baseVersion}
          draft={currentDraft && !dirty ? currentDraft : null}
          busy={busy === "publish"}
          error={ui(error)}
          onClose={() => setPublishOpen(false)}
          onConfirm={publish}
        />
      )}
      {saveDraftOpen && (
        <SaveDraftDialog
          title={draftTitle}
          onTitleChange={setDraftTitle}
          busy={busy === "save"}
          error={ui(error)}
          onClose={() => setSaveDraftOpen(false)}
          onConfirm={saveDraft}
        />
      )}
      {draftToDelete && (
        <DeleteDraftDialog
          draft={draftToDelete}
          busy={busy === "delete-draft"}
          error={ui(error)}
          onClose={() => setDraftToDelete(null)}
          onConfirm={deleteDraft}
        />
      )}
    </div>
  );
}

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
  TableRow,
  useNotification,
} from "./ui";

import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  Check,
  CircleHelp,
  GitBranch,
  History,
  LoaderCircle,
  Pause,
  Menu as MenuIcon,
  Network,
  RefreshCw,
  Rocket,
  Save,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
  Settings,
  Smartphone,
  Trash2,
  PanelLeftClose,
  PanelLeftOpen,
  Undo2,
  Redo2,
} from "lucide-react";
import { useEditHistory } from "../lib/use-edit-history";
import {
  clearWorkspaceRecovery,
  readWorkspaceRecovery,
  saveWorkspaceRecovery,
} from "../lib/workspace-recovery";
import { canvasDefinition } from "../lib/canvas-editing";
import { loadControlPages } from "../lib/control-pages";
import { Api, errorMessage } from "../lib/api";
import {
  ControlWorkspace,
  canonicalWorkspace,
  canonicalBase,
  displayMenu,
  menuDocument,
} from "../lib/control-workspace";
import {
  parseExperience,
  parseJson,
  type ExperienceDocument,
  type StudioVersion,
  type ApplicationEnvironment,
} from "@servinexa/contracts";
import { ServinexaMark, ServinexaWordmark } from "./brand-mark";
import FlowSettings from "./flow-settings";
import { requireApiInputs } from "../lib/api-input-readiness";
import ExperienceCanvas from "./experience-canvas";
import RuntimePhone from "./runtime-phone";
import CanonicalUssdPanel from "./canonical-ussd";
import CanonicalChannelsPanel from "./canonical-channels";
import NativeWhatsAppCandidate from "./native-whatsapp-candidate";
import PhoneVerificationSettingsPanel from "./phone-verification-settings";
import OperationTests from "./operation-tests";
import PromoteVersion, { PromotionAuditDetails } from "./promote-version";
import {
  appEnvironment,
  EnvironmentSelect,
  sandboxGuidance,
  sandboxScope,
  productionGuidance,
} from "./application-environment";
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
import ApiIntegrations from "./api-integrations";
import Payments from "./payments";
import ApplicationsActions from "./applications-actions";
import SandboxHttpIntegrations from "./sandbox-http-integrations";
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
import GoogleSignInButton from "./google-sign-in-button";
import { EmailSignIn, EmailSignInSetup } from "./email-sign-in";
import { useLocale } from "../lib/i18n";
import LanguageSwitcher from "./language-switcher";
import WorkspaceCommercial from "./workspace-commercial";
import {
  DeleteDraftDialog,
  PublishDialog,
  SaveDraftDialog,
} from "./draft-lifecycle-dialogs";
import { StudioDrafts, StudioInspector } from "./studio-panels";
import WorkspaceSidebar, {
  workspacePageLabels,
  type WorkspacePage,
} from "./workspace-sidebar";
import { useWorkspaceNavigation } from "../lib/use-workspace-navigation";
import DeliveryOutbox from "./delivery-outbox";
import HistoryCell from "./history-cell";
import SavedDraftHistory from "./saved-draft-history";
import StudioFileActions from "./studio-file-actions";
import { downloadStudioFile, writeStudioFile } from "../lib/studio-file";
import {
  readStudioConnections,
  unresolvedStudioConnections,
} from "../lib/studio-connections";

const copy = {
  en: {
    ...workspacePageLabels,
    title: "Your services. Connected.",
    subtitle:
      "Design, test and improve every conversation — with you in control.",
    signIn: "Connect to your workspace",
    token: "Customer-service bearer token",
    connect: "Connect workspace",
    publish: "Publish",
    save: "Save draft",
    saveChanges: "Save changes",
    deleteDraft: "Delete draft",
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
export default function Dashboard({
  canonical = canonicalWorkspace,
  signup = false,
}: { canonical?: boolean; signup?: boolean } = {}) {
  const { t: ui, language, date: uiDate, number: uiNumber } = useLocale();
  const interfaceLanguage = language;
  const t = Object.fromEntries(
    Object.entries(copy.en).map(([key, value]) => [key, ui(value)]),
  ) as Record<keyof typeof copy.en, string>;
  const [token, setToken] = useState("");
  const [api, setApi] = useState<Api | null>(null);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [environment, setEnvironment] =
    useState<ApplicationEnvironment>("sandbox");
  const production =
    canonical &&
    environment === "production" &&
    identity?.production_configured === true;
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [ssoEnabled, setSsoEnabled] = useState(false);
  const [ssoProvider, setSsoProvider] = useState("");
  const [emailCodeEnabled, setEmailCodeEnabled] = useState(false);
  const [signupEnabled, setSignupEnabled] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [developmentLogin, setDevelopmentLogin] = useState(!canonical);
  const [inspectorTab, setInspectorTab] = useState<"node" | "settings">("node");
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [realApiOpen, setRealApiOpen] = useState(false);
  const [inspectorVisible, setInspectorVisible] = useState(true);
  const [flowSettingsOpen, setFlowSettingsOpen] = useState(false);
  const [canvasEditing, setCanvasEditing] = useState(false);
  const [documentEpoch, setDocumentEpoch] = useState(0);
  const [canvasEpoch, setCanvasEpoch] = useState(0);
  const [apiRequestDirty, setApiRequestDirty] = useState(false);
  const [apiActivity, setApiActivity] = useState(false);
  const [commerceSetupDirty, setCommerceSetupDirty] = useState(false);
  const [commerceSetupActivity, setCommerceSetupActivity] = useState(false);
  const [apps, setApps] = useState<Application[] | null>(null);
  const [application, setApplication] = useState<Application | null>(null);
  useEffect(() => {
    setFlowSettingsOpen(false);
    setRealApiOpen(false);
  }, [application?.id]);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [paymentActivity, setPaymentActivity] = useState(false);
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
  const [controlVersions, setControlVersions] = useState<Pick<StudioVersion, "id" | "version">[]>([]);
  const [controlHistoryError, setControlHistoryError] = useState("");
  const [controlHistoryLoading, setControlHistoryLoading] = useState(false);
  const controlHistoryAttempt = useRef(0);
  const controlHistorySignature = useRef("");
  const [availabilityVersion, setAvailabilityVersion] = useState<{
    id: string;
    version?: number;
    applicationId: string;
  } | null>(null);
  const [baseVersion, setBaseVersion] = useState(0);
  const [liveVersion, setLiveVersion] = useState<number | null>(null);
  const [page, setPage] = useState<WorkspacePage>("overview");
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const setNotice = useNotification();
  const [dirty, setDirty] = useState(false);
  const [recoveryUnavailable, setRecoveryUnavailable] = useState(false);
  const navigation = useWorkspaceNavigation();
  const { mobileOpen, setMobileOpen, sidebarCollapsed, isMobile } = navigation;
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
  const hasUnparsedJson = Object.entries(jsonErrors).some(
    ([field, invalid]) => field !== "capability-form" && invalid,
  );
  const hasPendingCapability = !!jsonErrors["capability-form"];
  const hasJsonErrors =
    canvasEditing || hasUnparsedJson || hasPendingCapability;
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
    if (!canonical || !api || !identity || !apps || application) return;
    const id = new URLSearchParams(window.location.search).get("application");
    if (!id || requestedApplication.current === id) return;
    requestedApplication.current = id;
    const app = apps.find((item) => item.id === id);
    if (app) void selectApplication(app);
    else if (/^[a-f0-9]{32}$/.test(id)) {
      const generation = session.current;
      void api
        .request<Application>(`/apps/${id}`)
        .then((target) => {
          if (generation !== session.current) return;
          if (target.customer_id !== identity.customer.id)
            throw new Error(
              "The selected application is unavailable in this tenant.",
            );
          void selectApplication(target);
        })
        .catch(() => {
          if (generation === session.current)
            setError("The selected application is unavailable in this tenant.");
        });
    } else setError("The selected application is unavailable in this tenant.");
  }, [canonical, api, identity, apps, application]);
  const editable = identity
    ? canEdit(identity) && !application?.offboarding
    : false;
  const publishable = identity
    ? canPublish(identity) && !application?.offboarding
    : false;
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
  const unsavedMenu =
    dirty ||
    hasJsonErrors ||
    apiRequestDirty ||
    draftTitle !== (currentDraft?.title ?? "");
  const unsavedWorkspace =
    unsavedMenu ||
    settingsDirty ||
    apiActivity ||
    paymentActivity ||
    commerceSetupDirty ||
    commerceSetupActivity ||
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
          setSignupEnabled(config.signup_enabled === true);
          setEmailCodeEnabled(
            canonical &&
              config.email_code?.configured === true &&
              config.email_code.code_length === 8,
          );
        }
        return config;
      })
      .catch(() => {});
    void configuration
      .then((config) =>
        signup &&
        !config?.session_restore &&
        !window.location.search.match(/[?&](code|error)=/)
          ? null
          : completeSso(config ?? undefined),
      )
      .then(async (credential) => {
        if (!credential || !active) return;
        const generation = ++session.current;
        const client = canonical
          ? new ControlWorkspace(credential)
          : new Api(credential);
        const me = await client.request<Identity>("/me");
        if (active && generation === session.current) {
          await connectWorkspace(client, me);
        }
      })
      .catch((err) => {
        if (active) setError(errorMessage(err));
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });
    return () => {
      active = false;
    };
  }, [canonical, signup]);
  useEffect(() => {
    if (identity?.session_expires_at === undefined) return;
    const timer = setTimeout(
      () => {
        clearSession(true);
        setError("Your session expired. Sign in again.");
      },
      Math.max(0, identity.session_expires_at * 1000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [identity?.session_expires_at]);
  useEffect(() => {
    if (!canonical || !identity?.actor_id || !application) return;
    setRecoveryUnavailable(
      !saveWorkspaceRecovery({
        tenantId: identity.customer.id,
        actorId: identity.actor_id,
        applicationId: application.id,
        baseVersion,
        selected,
        title: draftTitle,
        generic,
        ...((dirty || loadedDraft) && experience ? { experience } : {}),
      }),
    );
  }, [
    canonical,
    identity,
    application,
    baseVersion,
    selected,
    draftTitle,
    generic,
    dirty,
    loadedDraft,
    experience,
  ]);
  useEffect(() => {
    document.getElementById("page-title")?.focus();
  }, [page, application?.id, identity?.customer.id]);
  useEffect(() => {
    if (!unsavedWorkspace) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsavedWorkspace]);
  function goPage(next: WorkspacePage) {
    if (commerceSetupActivity) return;
    if (next !== page && commerceSetupDirty && !window.confirm(
      ui("Discard unsaved commerce setup edits before leaving this screen?"),
    )) return;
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
    controlHistorySignature.current = "";
    clearWorkspaceRecovery();
    setRecordTotals({});
    setLoadedDraft(null);
    setMenu(null);
    setExperience(null);
    setGeneric(false);
    setControlVersions([]);
    controlHistoryAttempt.current++;
    setControlHistoryError("");
    setControlHistoryLoading(false);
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
    setPaymentActivity(false);
    setApiRequestDirty(false);
    setApiActivity(false);
    setCommerceSetupDirty(false);
    setCommerceSetupActivity(false);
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
    if (apiActivity || commerceSetupActivity) return false;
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
  function switchEnvironment(next: ApplicationEnvironment) {
    if (busy || next === environment || !confirmWorkspaceExit()) return;
    session.current++;
    resetWorkspace();
    setApplication(null);
    setApps(null);
    setApi((client) => client?.forApplication(null) || null);
    setEnvironment(next);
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
      setApps((current) =>
        current?.some((item) => item.id === next.id)
          ? current
          : [next, ...(current ?? [])],
      );
      if (canonical) setEnvironment(appEnvironment(next));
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
  async function refreshControlHistory(client: Api, generation = session.current) {
    if (!(client instanceof ControlWorkspace) || !client.application) return;
    const attempt = ++controlHistoryAttempt.current;
    setControlVersions([]);
    setControlHistoryError("");
    setControlHistoryLoading(true);
    try {
      const versions = await loadControlPages(offset => client.control.versionSummaries(client.application!, offset));
      if (session.current === generation && controlHistoryAttempt.current === attempt)
        setControlVersions(versions);
    } catch (error) {
      if (session.current === generation && controlHistoryAttempt.current === attempt) {
        setControlVersions([]);
        setControlHistoryError(errorMessage(error));
      }
    } finally {
      if (session.current === generation && controlHistoryAttempt.current === attempt)
        setControlHistoryLoading(false);
    }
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
        if (client instanceof ControlWorkspace && client.application) {
          const signature = client.application + ":" + value.total + ":" + (value.items[0]?.version ?? "");
          if (controlHistorySignature.current !== signature) {
            controlHistorySignature.current = signature;
            void refreshControlHistory(client, generation);
          }
        }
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
      await connectWorkspace(client, me);
      setToken("");
    } catch (err) {
      if (generation === session.current) setError(errorMessage(err));
    } finally {
      if (generation === session.current) setBusy(null);
    }
  }
  async function connectWorkspace(client: Api, me: Identity) {
    const generation = session.current;
    const recovery = canonical ? readWorkspaceRecovery(me) : null;
    setApi(client);
    setIdentity(me);
    if (!recovery) return;
    setBusy("recover");
    try {
      const app = await client.request<Application>(
        `/apps/${recovery.applicationId}`,
      );
      if (generation !== session.current) return;
      if (app.customer_id !== me.customer.id)
        throw new Error(
          "The selected application is unavailable in this tenant.",
        );
      const scoped = client.forApplication(app.id);
      const publication = await scoped.request<Publication>("/menu");
      if (generation !== session.current) return;
      const document = recovery.experience;
      const recoveredMenu = document ? displayMenu(document) : publication.menu;
      resetWorkspace();
      setApi(scoped);
      setApplication(app);
      setEnvironment(appEnvironment(app));
      setMenu(recoveredMenu);
      setExperience(document ?? publication.experience ?? null);
      setGeneric(document ? recovery.generic : (publication.generic ?? false));
      setBaseVersion(document ? recovery.baseVersion : publication.version);
      setLiveVersion(publication.version);
      setSelected(
        recoveredMenu.nodes[recovery.selected]
          ? recovery.selected
          : recoveredMenu.start,
      );
      setDraftTitle(recovery.title);
      setDirty(!!document);
      setPage(document ? "studio" : "overview");
      setNotice(
        document
          ? "Your working copy was restored. Save a draft to keep it permanently."
          : "Workspace reopened. Your saved apps and drafts are unchanged.",
      );
      void refreshData(scoped, generation);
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
  function clearSession(preserveWorkingCopy = false) {
    controlHistorySignature.current = "";
    if (!preserveWorkingCopy) clearWorkspaceRecovery();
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
    controlHistoryAttempt.current++;
    setControlHistoryError("");
    setControlHistoryLoading(false);
    setAvailabilityVersion(null);
    setToken("");
    setError("");
    setNotice("");
    setApps(null);
    setApplication(null);
    setEnvironment("sandbox");
    setSettingsDirty(false);
    setRecoveryUnavailable(false);
    setApiRequestDirty(false);
    setApiActivity(false);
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
    if (!editable || busy || hasJsonErrors || apiRequestDirty || apiActivity)
      return;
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
      apiActivity ||
      ((dirty || hasJsonErrors || apiRequestDirty) &&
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
    setApiRequestDirty(false);
    setDocumentEpoch((value) => value + 1);
    setProposal(null);
    setProposalBase(null);
    setNotice("Draft loaded locally. The published menu has not changed.");
    return true;
  }
  async function reloadLive() {
    if (
      !api ||
      busy ||
      apiActivity ||
      ((dirty || hasJsonErrors || canvasEditing || apiRequestDirty) &&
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
      setApiRequestDirty(false);
      setDocumentEpoch((value) => value + 1);
      setDraftId("");
      setDraftTitle("");
      setProposal(null);
      setProposalBase(null);
      setCanvasEpoch((value) => value + 1);
      setCanvasEditing(false);
      setNotice("Published menu reloaded.");
      await refreshData(api);
    });
  }
  async function importStudioFile(
    document: ExperienceDocument,
    title: string,
  ): Promise<boolean> {
    if (
      !(api instanceof ControlWorkspace) ||
      !application ||
      !editable ||
      busy ||
      apiActivity
    )
      return false;
    const generation = session.current;
    let saved = false;
    await action("import", async () => {
      let connectionWarning = "";
      if (Object.keys(document.api_connections ?? {}).length) {
        try {
          const connections = await readStudioConnections(
            api.control,
            application.id,
            Object.values(document.api_connections ?? {}),
          );
          const unresolved = unresolvedStudioConnections(document, connections);
          if (unresolved.length)
            connectionWarning = ui(
              "Reconfigure API connections in this app: {0}",
              { 0: unresolved.join(", ") },
            );
        } catch {
          connectionWarning = ui(
            "API connections could not be checked. Verify them in Connections.",
          );
        }
      }
      if (generation !== session.current) return;
      await api.request("/validate", { experience: document });
      if (generation !== session.current) return;
      const result = await api.request<Draft>("/drafts", {
        version: baseVersion,
        experience: document,
        title,
      });
      if (generation !== session.current) return;
      editHistory.reset({
        menu: result.menu,
        experience: result.experience ?? null,
        generic: result.generic ?? false,
      });
      setLoadedDraft(result);
      setBaseVersion(result.base_version);
      setSelected(result.menu.start);
      setDraftId(result.id);
      setDraftTitle(result.title);
      setDirty(false);
      setJsonErrors({});
      setCanvasEditing(false);
      setApiRequestDirty(false);
      setDocumentEpoch((value) => value + 1);
      setFlowSettingsOpen(false);
      setProposal(null);
      setProposalBase(null);
      setNotice(
        ui("Menu imported as a new saved draft. Nothing has been published.") +
          (connectionWarning ? " " + connectionWarning : ""),
      );
      saved = true;
      await refreshData(api, generation);
    });
    return saved;
  }
  async function exportStudioFile() {
    if (
      !(api instanceof ControlWorkspace) ||
      !application ||
      !experience ||
      busy ||
      hasJsonErrors ||
      apiRequestDirty
    )
      return;
    const generation = session.current;
    await action("export", async () => {
      await api.request("/validate", { experience });
      if (generation !== session.current) return;
      const source = writeStudioFile(experience);
      downloadStudioFile(source, application.name);
      setNotice("Studio file exported. Unsaved changes remain unsaved.");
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
      if (canonical && experience) requireApiInputs(experience);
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
      apiActivity ||
      ((dirty || hasJsonErrors || apiRequestDirty) &&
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
      setApiRequestDirty(false);
      setDocumentEpoch((value) => value + 1);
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
  const accountControl =
    emailCodeEnabled && identity && api instanceof ControlWorkspace ? (
      <EmailSignInSetup client={api} />
    ) : null;
  const languageControl = (
    <>
      {accountControl}
      <LanguageSwitcher />
    </>
  );
  if (!identity)
    return (
      <main className="login-page">
        <div className="login-language">{languageControl}</div>
        <section className="login-story">
          <a className="brand" href="/">
            <span className="brand-icon">
              <ServinexaMark size={32} />
            </span>
            <span>
              <ServinexaWordmark />
              <small aria-hidden="true">{ui("Workflow orchestration")}</small>
            </span>
          </a>
          <span className="eyebrow">
            <span className="dot green" />{" "}
            {ui("VISUAL. CONNECTED. IN YOUR CONTROL.")}
          </span>
          <h1 lang={language}>
            {signup
              ? ui("Build your next service. Start in Sandbox.")
              : t.title}
          </h1>
          <p lang={language}>
            {signup
              ? ui(
                  "One Developer account. Your own Sandbox. Production when you are ready.",
                )
              : t.subtitle}
          </p>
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
            aria-busy={!!busy || !authReady}
            onSubmit={login}
          >
            <div className="login-symbol">
              <Zap size={27} />
            </div>
            <span className="eyebrow">SERVINEXA</span>
            <h2 lang={language}>
              {signup ? ui("Create your Developer account") : t.signIn}
            </h2>
            <p className="muted">
              {ui(
                emailCodeEnabled
                  ? signup
                    ? "Use Google or email to create your account and a private Sandbox workspace. No invitation or payment details required."
                    : "Use Google or email to access your Developer workspace."
                  : signup
                    ? "Use Google to create your account and a private Sandbox workspace. No invitation or payment details required."
                    : ssoProvider === "google"
                      ? "Use your Google account to access your Developer workspace."
                      : "Use your customer-service token to load the live configuration. Your role determines which actions are available.",
              )}
            </p>
            {!canonical && (
              <Link href="/studio">
                {ui("Open canonical Servinexa Studio")}
              </Link>
            )}
            {!authReady && (
              <p role="status">{ui("Checking your session...")}</p>
            )}
            {authReady && ssoEnabled && (
              <GoogleSignInButton
                provider={ssoProvider}
                disabled={!!busy || (signup && !signupEnabled)}
                onClick={async () => {
                  setBusy("login");
                  setError("");
                  try {
                    await beginSso();
                  } catch (err) {
                    setError(errorMessage(err));
                    setBusy("");
                  }
                }}
              >
                {ssoProvider === "google"
                  ? signup
                    ? ui("Sign up with Google")
                    : ui("Sign in with Google")
                  : ui("Sign in with SSO")}
              </GoogleSignInButton>
            )}
            {authReady && emailCodeEnabled && (!signup || signupEnabled) && (
              <>
                {ssoEnabled && <div className="login-divider">{ui("or")}</div>}
                <EmailSignIn
                  intent={signup ? "signup" : "login"}
                  disabled={!!busy}
                  onBusyChange={(pending) => setBusy(pending ? "email" : null)}
                  onComplete={async (credential) => {
                    if (!credential) return;
                    const generation = ++session.current;
                    const client = new ControlWorkspace(credential);
                    const me = await client.request<Identity>("/me");
                    if (generation === session.current)
                      await connectWorkspace(client, me);
                  }}
                />
                <p className="muted small">
                  {ui(
                    "Already use Google? Sign in with Google, then enable Email sign-in to keep your existing workspace.",
                  )}
                </p>
              </>
            )}
            {signup && authReady && ssoEnabled && !signupEnabled && (
              <MessageBar role="status">
                {ui(
                  "Public signup is not enabled on this installation. Existing developers can log in.",
                )}
              </MessageBar>
            )}
            {signup && authReady && developmentLogin && (
              <>
                <MessageBar role="status">
                  {ui(
                    "Local preview uses synthetic accounts. Google signup is not enabled here.",
                  )}
                </MessageBar>
                <Link href="/studio">{ui("Open local Sandbox")}</Link>
                <p className="muted">
                  {ui(
                    "This opens the existing test workspace, not a new Google account.",
                  )}
                </p>
              </>
            )}
            {authReady &&
              !developmentLogin &&
              !ssoEnabled &&
              !emailCodeEnabled && (
                <MessageBar role="alert">
                  {ui("Google sign-in is unavailable. Try again later.")}
                </MessageBar>
              )}
            {canonical && (
              <p>
                {ui(
                  "Sandbox is free within usage limits. Production requires an agreed plan and operator activation.",
                )}
              </p>
            )}
            {authReady && developmentLogin && !signup && (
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
            <p>
              {ui(signup ? "Already have an account?" : "New to Servinexa?")}{" "}
              <Link href={signup ? "/login" : "/signup"}>
                {ui(signup ? "Log in" : "Sign up")}
              </Link>
            </p>
            <p>
              <Link href="/platform#journey">
                {ui("Learn about Sandbox, Production and billing")}
              </Link>
            </p>
            {developmentLogin && !signup && (
              <div className="login-api">
                <span>{ui("API connection")}</span>
                <code>
                  {canonical
                    ? canonicalBase
                    : process.env.NEXT_PUBLIC_API_BASE || "/backend"}
                </code>
              </div>
            )}
          </form>
        </section>
      </main>
    );

  if (onboardingOpen && api)
    return (
      <CustomerOnboarding
        api={api}
        canonical={canonical}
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
        environment={environment}
        onEnvironment={switchEnvironment}
        onOnboarding={() => setOnboardingOpen(true)}
        commercial={
          api instanceof ControlWorkspace ? (
            <WorkspaceCommercial
              client={api.control}
              tenant={identity.customer.id}
              role={identity.role}
              actorTenant={identity.customer.id}
              disclosure
            />
          ) : undefined
        }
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
      <WorkspaceSidebar
        navigation={navigation}
        application={application}
        identity={identity}
        canonical={canonical}
        production={production}
        environment={environment}
        page={page}
        busy={!!busy}
        onNavigate={goPage}
        onBackToApps={backToApps}
        onSignOut={logout}
      />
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
              <div className="header-app-title">
                <Label htmlFor="workspace-app-switcher">{ui("App")}</Label>
                <Select
                  id="workspace-app-switcher"
                  className="workspace-app-select"
                  aria-label={ui("Switch app")}
                  title={
                    application.short_code
                      ? `${application.name} · ${application.short_code}`
                      : application.name
                  }
                  value={application.id}
                  disabled={!!busy}
                  onChange={(event) => {
                    const next = apps?.find(
                      (item) => item.id === event.target.value,
                    );
                    if (next) void selectApplication(next);
                  }}
                >
                  {apps
                    ?.filter(
                      (item) =>
                        item.customer_id === identity.customer.id &&
                        (!canonical || appEnvironment(item) === environment),
                    )
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                        {item.short_code ? ` · ${item.short_code}` : ""}
                      </option>
                    ))}
                </Select>
              </div>
              {canonical && (
                <div className="workspace-environment">
                  <EnvironmentSelect
                    value={environment}
                    disabled={!!busy}
                    onChange={switchEnvironment}
                  />
                </div>
              )}
              <div
                className="workspace-app-state"
                role="group"
                aria-labelledby="workspace-app-status-label"
              >
                <span
                  id="workspace-app-status-label"
                  className="workspace-field-label"
                >
                  {ui("Status")}
                </span>
                <div className="workspace-status-value">
                  <StatusBadge
                    className="app-status"
                    status={application.status}
                  >
                    {application.status === "draft"
                      ? ui("Draft")
                      : ui(application.status.replace(/_/g, " "))}
                  </StatusBadge>
                </div>
              </div>
            </section>
            <div className="topbar-right">
              <div className="workspace-session">
                <span className="role-badge">
                  {ui(identity.role === "admin" ? "Developer" : identity.role)}
                </span>
                <div className="workspace-status-value">
                  <StatusBadge
                    className="api-badge"
                    status="connected"
                    title={ui("API authenticated")}
                  >
                    {ui("Connected")}
                  </StatusBadge>
                </div>
              </div>
              {accountControl}
              <div className="workspace-language">
                <span className="workspace-field-label">{ui("Language")}</span>
                <LanguageSwitcher />
              </div>
            </div>
          </div>
        </header>
        {(canonical || application.status !== "active") && (
          <section
            className="app-availability-notice"
            aria-label={ui("Application availability")}
          >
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
                ? productionGuidance
                : canonical
                  ? environment === "sandbox"
                    ? sandboxGuidance
                    : productionGuidance
                  : " · New real sessions are disabled. Existing sessions continue. Menu publication does not activate the app.",
            )}
            {canonical && environment === "sandbox" && (
              <>. {ui(sandboxScope)}</>
            )}
            {canonical && environment === "production" && (
              <Button
                icon={<ShieldCheck />}
                disabled={!!busy}
                onClick={() => setOnboardingOpen(true)}
              >
                {ui("Production access")}
              </Button>
            )}
          </section>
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
              {page !== "integrations" && (
                <span className="eyebrow">
                  {page === "studio"
                    ? ui("DESIGN & CONFIGURE")
                    : page === "ai"
                      ? ui("INTELLIGENCE, WITH INTENTION")
                      : page === "history"
                        ? ui("TRACEABLE BY DESIGN")
                        : ui("YOUR CONVERSATION CONTROL CENTER")}
                </span>
              )}
              <h1 id="page-title" tabIndex={-1} lang={language}>
                {t[page]}
                {page === "overview" && <span className="heading-dot">.</span>}
              </h1>
              {page !== "integrations" && (
                <p
                  className={
                    page === "studio" && modernStudio ? "sr-only" : undefined
                  }
                  lang={language}
                >
                  {page === "overview"
                    ? ui(
                        production
                          ? "Only explicitly approved channel publications can run in production."
                          : canonical
                            ? environment === "sandbox"
                              ? sandboxScope
                              : productionGuidance
                            : "Sessions and publication belong to this app. Request and error counters cover all apps in the current worker.",
                      )
                    : page === "studio"
                      ? t.studioSub
                      : page === "ai"
                        ? t.aiSub
                        : page === "delivery"
                          ? t.deliverySub
                          : page === "billing"
                            ? ui(
                                "Workspace subscription, Runtime records and Sandbox quotas. AI credits remain separate.",
                              )
                            : page === "settings"
                              ? t.settingsSub
                              : t.historySub}
                </p>
              )}
            </div>
            {page !== "integrations" && (
              <Button
                className="secondary"
                iconOnly={page === "studio" && modernStudio}
                disabled={!!busy || dataLoading}
                onClick={() => api && action("refresh", () => refreshData(api))}
              >
                <RefreshCw size={15} className={dataLoading ? "spin" : ""} />{" "}
                {ui(" Refresh data")}
              </Button>
            )}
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
          {hasUnparsedJson && (
            <MessageBar className="alert error" role="alert">
              {ui(
                "A JSON editor contains unparsed changes. Correct it before saving, publishing or requesting a proposal. Unparsed text is not part of the working menu.",
              )}
            </MessageBar>
          )}
          {recoveryUnavailable && (
            <MessageBar role="status">
              {ui(
                "Browser recovery is unavailable. Save your draft before your session expires.",
              )}
            </MessageBar>
          )}
          {hasPendingCapability && (
            <MessageBar role="status">
              {ui(
                "Apply or cancel the capability changes in Connections before saving or publishing.",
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
                    unavailable:
                      canonical && overview?.ussd_configured === false
                        ? ui("USSD is not configured")
                        : undefined,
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
                    unavailable:
                      canonical && overview?.ussd_configured === false
                        ? ui("USSD is not configured")
                        : undefined,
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
                        ? (metric.unavailable ?? ui("Live data unavailable"))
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
                      iconOnly={modernStudio}
                      className="secondary"
                      disabled={!!busy || hasJsonErrors}
                      onClick={() =>
                        void action("validate", async () => {
                          requireApiInputs(experience);
                          await api.request("/validate", { experience });
                          setNotice(
                            "The flow and its contracts are valid. Simulator mocks and live integrations are checked separately.",
                          );
                        })
                      }
                    >
                      <ShieldCheck size={15} />
                      {ui("Validate experience")}
                    </Button>
                  )}
                  {api instanceof ControlWorkspace &&
                    environment === "sandbox" && (
                      <Button
                        type="button"
                        iconOnly={modernStudio}
                        icon={<Network size={17} />}
                        disabled={canvasEditing}
                        onClick={() => setRealApiOpen(true)}
                      >
                        {ui("Real API testing")}
                      </Button>
                    )}
                  <DialogButton
                    lang={language}
                    className={modernStudio ? "secondary" : "primary"}
                    iconOnly={modernStudio}
                    title={
                      !publishable
                        ? ui(
                            "Publishing requires this workspace’s developer account and publication permission.",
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
                {api instanceof ControlWorkspace && experience && (
                  <StudioFileActions
                    key={application.id}
                    editable={editable}
                    disabled={!!busy}
                    importDisabled={apiActivity}
                    exportDisabled={hasJsonErrors || apiRequestDirty}
                    hasUnsavedChanges={unsavedMenu}
                    error={error}
                    onClearError={() => setError("")}
                    onImport={importStudioFile}
                    onExport={() => void exportStudioFile()}
                  />
                )}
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
                  onClose={() => {
                    if (
                      hasPendingCapability &&
                      !window.confirm(
                        ui("Discard unapplied capability changes?"),
                      )
                    )
                      return;
                    setFlowSettingsOpen(false);
                  }}
                >
                  {experience ? (
                    <FlowSettings
                      key={`${application.id}:${documentEpoch}:${canvasEpoch}`}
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
                            apiRequestDirty ||
                            apiActivity ||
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
                            apiRequestDirty ||
                            apiActivity ||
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
                        key={`${application.id}:${documentEpoch}:${canvasEpoch}`}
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
                          !apiRequestDirty &&
                          !apiActivity &&
                          editHistory.canUndo
                        }
                        canRedo={
                          editable &&
                          !busy &&
                          !hasJsonErrors &&
                          !apiRequestDirty &&
                          !apiActivity &&
                          editHistory.canRedo
                        }
                        onEditingChange={setCanvasEditing}
                        overlayOpen={
                          flowSettingsOpen || simulatorOpen || realApiOpen
                        }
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
                  {realApiOpen && api instanceof ControlWorkspace && (
                    <Modal
                      busy={false}
                      aria-label={ui("Real API testing")}
                      onClose={() => setRealApiOpen(false)}
                    >
                      <h2>{ui("Real API testing")}</h2>
                      <p>
                        {ui(
                          "Configure and test your API in Connections, then select it on an API action node and map its inputs and outputs. Save and publish a Sandbox version. Choose the saved integration and version below to walk through the entire menu. Each real action requires your confirmation.",
                        )}
                      </p>
                      <SandboxHttpIntegrations
                        client={api.control}
                        application={application.id}
                        editable={editable && !busy}
                      />
                      <Button
                        type="button"
                        onClick={() => setRealApiOpen(false)}
                      >
                        {ui("Close")}
                      </Button>
                    </Modal>
                  )}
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

          {((api instanceof ControlWorkspace && experience) ||
            page === "integrations") && (
            <ApplicationsActions
              key={"connections." + application.id}
              active={page === "integrations"}
              environment={environment}
              apiActions={
                api instanceof ControlWorkspace && experience ? (
                  <section className="api-studio-surface">
                    <ApiIntegrations
                      key={`api.setup.${application.id}:${documentEpoch}`}
                      document={experience}
                      editable={editable && !busy}
                      onChange={updateExperience}
                      onDirtyChange={setApiRequestDirty}
                      onActivityChange={setApiActivity}
                      client={api.control}
                      appId={application.id}
                      environment={environment}
                      active={page === "integrations"}
                      onConnect={() => goPage("studio")}
                      toolbarActions={
                        <Button
                          type="button"
                          iconOnly
                          icon={
                            <RefreshCw
                              size={15}
                              className={dataLoading ? "spin" : ""}
                            />
                          }
                          aria-label={ui("Refresh data")}
                          disabled={!!busy || dataLoading}
                          onClick={() =>
                            action("refresh", () => refreshData(api))
                          }
                        />
                      }
                    />
                  </section>
                ) : api instanceof ControlWorkspace ? null : (
                  <IntegrationsEditor
                    key={application.id}
                    api={api || undefined}
                    menu={menu}
                    editable={editable && !busy}
                    onChange={updateMenu}
                    onJsonValidity={jsonValidity}
                  />
                )
              }
              status={
                <>
                  <div className="studio-toolbar">
                    <div className="working-status">
                      <span className={`dot ${dirty ? "amber" : "green"}`} />
                      <strong lang={language}>
                        {dirty ? t.local : t.synced}
                      </strong>
                      <span>
                        {ui("base v")}
                        {baseVersion}
                      </span>
                    </div>
                    <Button
                      className="secondary"
                      onClick={() => goPage("studio")}
                    >
                      {ui("Review, save & publish in Menu Studio ")}
                      <ArrowRight size={15} />
                    </Button>
                  </div>
                  {!!issues.length && (
                    <details className="validation-errors">
                      <summary>
                        {uiNumber(issues.length)}{" "}
                        {ui(" configuration issue(s)")}
                      </summary>
                      <ul>
                        {issues.map((issue) => (
                          <li key={issue}>{ui(issue)}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              }
              channels={
                api instanceof ControlWorkspace ? (
                  environment === "sandbox" ? (
                    (paymentSurfaceVisible) => (
                      <>
                        {page === "integrations" && (
                          <>
                            {experience && (
                              <OperationTests
                                key={"operations." + application.id}
                                client={api.control}
                                appId={application.id}
                                document={experience}
                                editable={editable && !busy}
                              />
                            )}
                            <PhoneVerificationSettingsPanel
                              key={"phone.verification." + application.id}
                              client={api.control}
                              appId={application.id}
                              editable={publishable && !busy}
                            />
                            <Card as="section" className="card">
                              <h2>{ui("Phone simulator")}</h2>
                              <p>{ui(sandboxScope)}</p>
                              <Button
                                icon={<Smartphone />}
                                disabled={!!busy}
                                onClick={() => {
                                  setPage("studio");
                                  setSimulatorOpen(true);
                                }}
                              >
                                {ui("Open phone simulator")}
                              </Button>
                            </Card>
                          </>
                        )}
                        {experience && (
                          <Payments
                            client={api.control}
                            onActivityChange={setPaymentActivity}
                            appId={application.id}
                            admin={identity?.role === "admin" && editable && !busy}
                            active={paymentSurfaceVisible}
                          />
                        )}
                      </>
                    )
                  ) : (
                    <>
                      {controlHistoryError && <MessageBar intent="error">
                        {ui("Complete publication history is unavailable. Channel choices have been cleared.")}
                        <Button disabled={controlHistoryLoading} onClick={() => void refreshControlHistory(api)}>
                          {ui("Retry complete publication history")}
                        </Button>
                      </MessageBar>}
                      {production &&
                        (identity.native_whatsapp_configured === true ||
                          identity.native_meta_whatsapp_configured === true ||
                          identity.meta_onboarding_configured === true) && (
                          <NativeWhatsAppCandidate
                            key={"whatsapp." + application.id}
                            client={api.control}
                            appId={application.id}
                            versions={controlVersions}
                            historyAvailable={!controlHistoryLoading && !controlHistoryError}
                            publisher={publishable}
                            onDirtyChange={setCommerceSetupDirty}
                            onActivityChange={setCommerceSetupActivity}
                            tenant={identity.customer.id}
                            actor={identity.actor_id}
                            scopedProduction={
                              identity.scoped_production_configured === true
                            }
                            metaOnboarding={
                              identity.meta_onboarding_configured === true
                            }
                            providerKind={
                              identity.native_meta_whatsapp_configured ===
                                true ||
                              identity.meta_onboarding_configured === true
                                ? "meta_cloud"
                                : "twilio"
                            }
                          />
                        )}
                      {(!production ||
                        identity.native_ussd_configured === true) && (
                        <CanonicalUssdPanel
                          key={"ussd." + application.id}
                          client={api.control}
                          appId={application.id}
                          versions={controlVersions}
                          historyAvailable={!controlHistoryLoading && !controlHistoryError}
                          publisher={publishable}
                          editable={editable}
                          native={identity.native_ussd_configured === true}
                          tenant={identity.customer.id}
                          scopedProduction={
                            identity.scoped_production_configured === true
                          }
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
                  )
                ) : undefined
              }
            />
          )}
          {page === "delivery" && (
            <DeliveryOutbox
              canonical={canonical}
              api={api}
              outbox={outbox}
              total={recordTotals.outbox}
              busy={!!busy}
              loading={dataLoading}
              admin={identity.role === "admin"}
              dataState={dataState("outbox", !outbox?.length)}
              onRetry={retryDelivery}
            />
          )}
          {page === "billing" && api instanceof ControlWorkspace && (
            <WorkspaceCommercial
              client={api.control}
              tenant={identity.customer.id}
              role={identity.role}
              actorTenant={identity.customer.id}
            />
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
              <SavedDraftHistory
                api={api}
                drafts={drafts}
                total={recordTotals.drafts}
                busy={!!busy}
                loading={dataLoading}
                editable={editable}
                dataState={dataState("drafts", !drafts?.length)}
                onLoad={(draft) => {
                  if (loadDraft(draft)) setPage("studio");
                }}
                onDelete={requestDraftDeletion}
              />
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
                {canonical &&
                  environment === "sandbox" &&
                  identity.role !== "admin" && (
                    <p className="muted small">
                      {ui(
                        "Production promotion requires this workspace’s developer account.",
                      )}
                    </p>
                  )}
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
                            {canonical &&
                              environment === "sandbox" &&
                              api instanceof ControlWorkspace &&
                              version.id && (
                                <PromoteVersion
                                  key={`${application.id}:${version.id}`}
                                  client={api.control}
                                  applicationId={application.id}
                                  version={{
                                    id: version.id,
                                    version: version.version,
                                  }}
                                  admin={identity.role === "admin"}
                                  disabled={!!busy}
                                  onBusy={(value) =>
                                    setBusy(value ? "promotion" : null)
                                  }
                                  onVerification={() => setOnboardingOpen(true)}
                                  onPromoted={() => {
                                    const generation = session.current;
                                    setNotice(
                                      "Production draft ready. Nothing was published or activated; your current canvas is unchanged.",
                                    );
                                    void Promise.all([
                                      api
                                        .request<RecordPage<Application>>(
                                          `/apps?environment=${environment}`,
                                        )
                                        .then((result) => {
                                          if (generation === session.current)
                                            setApps(
                                              result.items.filter(
                                                (item) =>
                                                  item.customer_id ===
                                                    identity.customer.id &&
                                                  appEnvironment(item) ===
                                                    environment,
                                              ),
                                            );
                                        }),
                                      api
                                        .request<RecordPage<Audit>>("/audit")
                                        .then((result) => {
                                          if (generation === session.current) {
                                            setAudit(result.items);
                                            setRecordTotals((current) => ({
                                              ...current,
                                              audit: result.total,
                                            }));
                                          }
                                        }),
                                    ]).catch((failure) => {
                                      if (generation === session.current)
                                        setError(errorMessage(failure));
                                    });
                                  }}
                                />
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
                          {item.promotion && (
                            <PromotionAuditDetails promotion={item.promotion} />
                          )}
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

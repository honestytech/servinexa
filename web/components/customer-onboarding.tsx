"use client";

import { useLocale } from "../lib/i18n";
import {
  Button,
  Card,
  FileUpload,
  Input,
  Label,
  MessageBar,
  Select,
  StatusBadge,
  useNotification,
} from "./ui";

import { useEffect, useState } from "react";
import {
  ArrowLeft,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Save,
  Upload,
  Download,
  Trash2,
  Send,
} from "lucide-react";
import { errorMessage, type DocumentApi } from "../lib/api";
import {
  profileFields,
  type BusinessProfile,
  type VerificationCase,
} from "../lib/onboarding";
import type { Identity } from "../lib/menu";
import LanguageSwitcher from "./language-switcher";
import { providerGuidance } from "./application-environment";
import CommercialReview from "./commercial-review";
import WorkspaceApprovalStatus from "./workspace-approval-status";

export default function CustomerOnboarding({
  api,
  identity,
  onBack,
  canonical = false,
  topbar,
  shellError = "",
}: {
  api: DocumentApi;
  identity: Identity;
  onBack: () => void;
  canonical?: boolean;
  /** Console top bar (approved canvas): when given, the page sits in the
   * console shell and the language choice lives in its account menu. It gets
   * this page's leave guard so its Sign out cannot drop unsaved edits. */
  topbar?: (page: {
    busy: boolean;
    confirmLeave: () => boolean;
  }) => React.ReactNode;
  /** An error raised by the shell itself, such as a failed sign out. */
  shellError?: string;
}) {
  const {
    t: ui,
    language: interfaceLanguage,
    date: uiDate,
    number: uiNumber,
  } = useLocale();
  const [record, setRecord] = useState<VerificationCase | null>(null);
  const [profile, setProfile] = useState<BusinessProfile | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const setNotice = useNotification();
  const [category, setCategory] = useState(""),
    [file, setFile] = useState<File | null>(null),
    [expiry, setExpiry] = useState("");
  const [fileKey, setFileKey] = useState(0);
  const editable =
    identity.role !== "viewer" &&
    record &&
    !["submitted", "under_review"].includes(record.status);
  const dirty =
    !!profile &&
    !!record &&
    JSON.stringify(profile) !== JSON.stringify(record.profile);
  const profileReady =
    !!record && profileFields.every(({ key }) => record.profile[key]?.trim());
  const documentsReady =
    !!record &&
    record.requirements
      .filter((item) => item.required)
      .every((item) =>
        record.documents.some(
          (doc) =>
            doc.category === item.id &&
            doc.stored !== false &&
            (doc.expires_at === null || doc.expires_at > Date.now() / 1000),
        ),
      );
  const steps = [
    {
      title: "Business profile",
      detail: "Tell us about your business and its representative.",
      complete: profileReady,
    },
    {
      title: "Private documents",
      detail: "Upload registration and authorization evidence securely.",
      complete: documentsReady,
    },
    {
      title: "Operator review",
      detail: "An operator verifies your evidence before production approval.",
      complete: record?.status === "approved",
    },
  ];
  const currentStep = !profileReady ? 0 : !documentsReady ? 1 : 2;
  async function operation(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  function adopt(next: VerificationCase) {
    setRecord(next);
    setProfile(next.legacy ? null : next.profile);
    setCategory(next.requirements?.[0]?.id || "");
  }
  useEffect(() => {
    let active = true;
    void api
      .request<VerificationCase>("/onboarding")
      .then((value) => {
        if (active) adopt(value);
      })
      .catch((err) => {
        if (active) setError(errorMessage(err));
      });
    document.getElementById("page-title")?.focus();
    return () => {
      active = false;
    };
  }, [api]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function confirmLeave() {
    return (
      !dirty || window.confirm(ui("Discard unsaved business profile changes?"))
    );
  }
  const shell = (page: React.ReactNode) =>
    topbar ? (
      <div className="app-shell catalogue-shell">
        {topbar({ busy, confirmLeave })}
        {page}
      </div>
    ) : (
      page
    );
  if (canonical || record?.approval_mode === "external") {
    return shell(
      <main id="main-content" tabIndex={-1} className="catalogue-page">
        <div className="catalogue-content">
          <div className="catalogue-hero">
            <div>
              <h1 id="page-title" tabIndex={-1}>
                {ui("Production access")}
              </h1>
              <p>
                {ui(
                  "Workspace approval for Production. It is reused across apps and versions.",
                )}
              </p>
            </div>
            <div className="catalogue-actions">
              {!topbar && <LanguageSwitcher />}
              <Button
                className="secondary"
                icon={<ArrowLeft />}
                onClick={onBack}
              >
                {ui(" Back to My apps")}
              </Button>
              <Button
                className="secondary"
                icon={<RefreshCw />}
                disabled={busy}
                onClick={() =>
                  void operation(async () =>
                    adopt(await api.request("/onboarding")),
                  )
                }
              >
                {ui("Refresh approval")}
              </Button>
            </div>
          </div>
          {(error || shellError) && (
            <MessageBar intent="error" role="alert">
              {ui(error || shellError)}
            </MessageBar>
          )}
          {!record ? (
            <p>{ui("Loading...")}</p>
          ) : (
            <>
              <Card as="section" className="card">
                <WorkspaceApprovalStatus
                  approval={record.workspace_approval}
                  current={record.workspace_approval_current === true}
                />
                {(record.documents.length > 0 || record.events.length > 0) && (
                  <details>
                    <summary>{ui("Historical verification details")}</summary>
                    <p>
                      {ui(
                        "Historical profiles and documents are retained. They do not constitute external approval and are not Production prerequisites.",
                      )}
                    </p>
                    {profileFields.map((field) => (
                      <p key={field.key}>
                        <strong>{ui(field.label)}:</strong>{" "}
                        {record.profile[field.key] || ui("Not supplied")}
                      </p>
                    ))}
                    {record.documents.map((doc) => (
                      <p key={doc.id}>
                        {doc.category} · {doc.id}
                        <Button
                          disabled={
                            busy ||
                            !record.documents_configured ||
                            doc.stored === false
                          }
                          onClick={() =>
                            void operation(() =>
                              api.download(
                                `/onboarding/documents/${doc.id}`,
                                doc.id,
                              ),
                            )
                          }
                        >
                          {ui("Download verification document")}
                        </Button>
                      </p>
                    ))}
                    {record.events.map((event) => (
                      <p key={event.id}>
                        {uiDate(event.created_at)} · {event.action} ·{" "}
                        {event.actor} · {event.reason}
                      </p>
                    ))}
                  </details>
                )}
              </Card>
            </>
          )}
        </div>
      </main>,
    );
  }
  return shell(
    <main id="main-content" tabIndex={-1} className="catalogue-page">
      <div className="catalogue-content">
        {!topbar && (
          <div className="onboarding-language">
            <LanguageSwitcher />
          </div>
        )}
        <div className="section-heading">
          <Button
            className="secondary"
            disabled={busy}
            onClick={() => {
              if (confirmLeave()) onBack();
            }}
          >
            <ArrowLeft size={16} /> {ui(" Back to My apps")}
          </Button>
          <Button
            className="secondary"
            disabled={busy}
            onClick={() => {
              if (confirmLeave())
                void operation(async () =>
                  adopt(await api.request("/onboarding")),
                );
            }}
          >
            <RefreshCw size={16} /> {ui(" Refresh verification")}
          </Button>
        </div>
        <h1 id="page-title" tabIndex={-1}>
          {ui("Business verification")}
        </h1>
        <p>
          {ui(
            canonical
              ? "Verify your business once for this workspace before production. Verification is reused across apps, versions and channels; its current status is rechecked. Sandbox testing needs no business documents."
              : "Submit your business details and required documents. Only the platform operator can approve production access.",
          )}
        </p>
        {canonical && <p className="muted small">{ui(providerGuidance)}</p>}
        {canonical && (
          <CommercialReview
            api={api}
            tenant={identity.customer.id}
            actorTenant={identity.customer.id}
            role={identity.role}
          />
        )}
        {(error || shellError) && (
          <MessageBar className="alert error" role="alert">
            {ui(error || shellError)}
          </MessageBar>
        )}
        {!record && !error && (
          <p role="status">{ui("Loading verification…")}</p>
        )}
        {record?.legacy ? (
          <div className="catalogue-note">
            <ShieldCheck size={20} />
            <p>
              {ui(
                "This deployment-managed customer retains its existing access. New customers must complete the verification workflow.",
              )}
            </p>
          </div>
        ) : (
          record &&
          profile && (
            <>
              <section aria-label={ui("Your path to production")}>
                <h2>{ui("Your path to production")}</h2>
                <ol className="verification-steps">
                  {steps.map((step, index) => (
                    <li
                      key={step.title}
                      data-complete={step.complete}
                      aria-current={
                        !step.complete && index === currentStep
                          ? "step"
                          : undefined
                      }
                    >
                      <span
                        className="verification-step-mark"
                        aria-hidden="true"
                      >
                        {step.complete ? <ShieldCheck size={20} /> : index + 1}
                      </span>
                      <div>
                        <strong>{ui(step.title)}</strong>
                        <p>{ui(step.detail)}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
              <div className="catalogue-note" role="status">
                <ShieldCheck size={20} />
                <div className="verification-summary">
                  <StatusBadge status={record.status} /> ·{" "}
                  <StatusBadge
                    status={record.production_allowed ? "approved" : "blocked"}
                  >
                    {ui("Production access ")}
                    {record.production_allowed ? ui("approved") : ui("blocked")}
                  </StatusBadge>{" "}
                  {ui(" · Next review: ")}
                  {uiDate(record.review_due_at, true)}
                  {ui(
                    ". Updating approved details or documents requires a new review.",
                  )}
                </div>
              </div>
              <div className="onboarding-grid">
                <Card as="section" className="card">
                  <h2>{ui("Business profile")}</h2>
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void operation(async () => {
                        adopt(
                          await api.request(
                            "/onboarding",
                            { ...profile, revision: record.revision },
                            "PUT",
                          ),
                        );
                        setNotice(
                          "Profile saved. Submit it for review after uploading documents.",
                        );
                      });
                    }}
                  >
                    <fieldset
                      disabled={busy || !editable || identity.role !== "admin"}
                    >
                      {profileFields.map((field) => (
                        <Label key={field.key}>
                          {ui(field.label)}
                          <Input
                            type={
                              field.key === "representative_email"
                                ? "email"
                                : "text"
                            }
                            maxLength={field.max}
                            required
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
                    </fieldset>
                    <Button
                      icon={<Save />}
                      className="primary full"
                      disabled={
                        busy || !editable || identity.role !== "admin" || !dirty
                      }
                    >
                      {ui("Save business profile")}
                    </Button>
                  </form>
                </Card>
                <Card as="section" className="card">
                  <h2>{ui("Private documents")}</h2>
                  <p className="muted">
                    {ui(
                      "PDF, PNG or JPEG; maximum 5 MB. Downloads are authenticated attachments. Requirements must be configured for your jurisdiction.",
                    )}
                  </p>
                  {record.documents_configured === false && (
                    <MessageBar role="status">
                      {ui(
                        "Private document storage is not enabled. Contact the platform operator.",
                      )}
                    </MessageBar>
                  )}
                  <ul>
                    {record.requirements.map((item) => (
                      <li key={item.id}>
                        {ui(item.label)}{" "}
                        {item.required ? ui("(required)") : ui("(optional)")}
                      </li>
                    ))}
                  </ul>
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (!file || file.size > 5 * 1024 * 1024) {
                        setError("Choose a document of at most 5 MB.");
                        return;
                      }
                      void operation(async () => {
                        const query = new URLSearchParams({
                          category,
                          revision: String(record.revision),
                        });
                        if (expiry)
                          query.set(
                            "expires_at",
                            String(
                              new Date(expiry + "T23:59:59Z").getTime() / 1000,
                            ),
                          );
                        adopt(
                          await api.upload(
                            "/onboarding/documents?" + query,
                            file,
                          ),
                        );
                        setFile(null);
                        setFileKey((key) => key + 1);
                        setExpiry("");
                        setNotice("Private document uploaded.");
                      });
                    }}
                  >
                    <fieldset
                      disabled={
                        busy ||
                        !editable ||
                        dirty ||
                        record.documents_configured === false
                      }
                    >
                      <Label>
                        {ui("Document category")}
                        <Select
                          value={category}
                          onChange={(event) => setCategory(event.target.value)}
                        >
                          {record.requirements.map((item) => (
                            <option key={item.id} value={item.id}>
                              {ui(item.label)}
                            </option>
                          ))}
                        </Select>
                      </Label>
                      <FileUpload
                        key={fileKey}
                        label={ui("Document file")}
                        accept=".pdf,.png,.jpg,.jpeg"
                        required
                        disabled={busy || !editable || dirty}
                        onChange={(event) =>
                          setFile(event.target.files?.[0] || null)
                        }
                      />
                      <Label>
                        {ui("Document expiry (if applicable)")}
                        <Input
                          type="date"
                          value={expiry}
                          onChange={(event) => setExpiry(event.target.value)}
                        />
                      </Label>
                      <Button
                        icon={<Upload />}
                        className="secondary full"
                        disabled={!file || !category}
                      >
                        {ui("Upload private document")}
                      </Button>
                    </fieldset>
                  </form>
                  {record.documents.map((doc) => (
                    <article className="document-row" key={doc.id}>
                      <strong>
                        {ui(
                          record.requirements.find(
                            (item) => item.id === doc.category,
                          )?.label || doc.category,
                        )}
                      </strong>
                      <span>
                        {uiNumber(Math.ceil(doc.size / 1024))}{" "}
                        {ui(" KB · Expiry: ")}
                        {uiDate(doc.expires_at, true)}
                      </span>
                      <div className="button-row">
                        <Button
                          icon={<Download />}
                          className="secondary"
                          disabled={busy || doc.stored === false}
                          onClick={() =>
                            void operation(async () =>
                              api.download(
                                `/onboarding/documents/${doc.id}`,
                                `${doc.id}.${doc.content_type === "application/pdf" ? "pdf" : doc.content_type === "image/png" ? "png" : "jpg"}`,
                              ),
                            )
                          }
                        >
                          {ui("Download document")}
                        </Button>
                        <Button
                          icon={<Trash2 />}
                          className="secondary danger"
                          disabled={busy || !editable || dirty}
                          onClick={() => {
                            if (
                              window.confirm(
                                ui(
                                  "Delete this verification document? Approval will require a new review.",
                                ),
                              )
                            )
                              void operation(async () =>
                                adopt(
                                  await api.request(
                                    `/onboarding/documents/${doc.id}?revision=${record.revision}`,
                                    undefined,
                                    "DELETE",
                                  ),
                                ),
                              );
                          }}
                        >
                          {ui("Delete document")}
                        </Button>
                      </div>
                    </article>
                  ))}
                </Card>
              </div>
              <Button
                icon={<Send />}
                className="primary"
                disabled={
                  busy || !editable || dirty || identity.role !== "admin"
                }
                onClick={() => {
                  if (
                    window.confirm(
                      ui(
                        "Submit this profile and documents for operator review? Editing will be locked until a decision.",
                      ),
                    )
                  )
                    void operation(async () => {
                      adopt(
                        await api.request("/onboarding/submit", {
                          revision: record.revision,
                        }),
                      );
                      setNotice("Submitted for operator review.");
                    });
                }}
              >
                {busy && <LoaderCircle className="spin" size={16} />}{" "}
                {ui(" Submit for review")}
              </Button>
              <Card as="section" className="card onboarding-history">
                <h2>{ui("Verification history")}</h2>
                {record.events.map((event) => (
                  <article key={event.id}>
                    <strong>
                      {ui(
                        event.action
                          .replace("onboarding.", "")
                          .replace(/_/g, " "),
                      )}
                    </strong>
                    <p>
                      {event.reason || ui("Recorded verification activity.")}
                    </p>
                    <small>
                      {new Date(event.created_at * 1000).toLocaleString(
                        interfaceLanguage === "fr" ? "fr-CD" : "en-US",
                      )}
                    </small>
                  </article>
                ))}
              </Card>
            </>
          )
        )}
      </div>
    </main>,
  );
}

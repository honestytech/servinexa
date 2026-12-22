"use client";

import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import { RefreshCw } from "lucide-react";
import { ApiError, type ControlClient } from "@servinexa/api-client";
import {
  canonicalJson,
  digest,
  type CapabilityVersion,
  type ManagedConnectionSettings,
  type ManagedConnectionView,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { Badge, Button, Input, Label, MessageBar, Select } from "./ui";
import TechnicalDetails from "./technical-details";
import ManagedConnectionFields, {
  mappingKeys,
  mappingRows,
  type MappingRows,
} from "./managed-connection-fields";

const empty: ManagedConnectionSettings = {
  name: "",
  base_url: "",
  method: "POST",
  path: "",
  auth_type: "none",
  auth_header: "Authorization",
  auth_location: "header",
  timeout_seconds: 5,
  path_parameters: {},
  query_parameters: {},
  body_parameters: {},
  output_parameters: {},
};
const errors: Record<string, string> = {
  MANAGED_CONNECTION_CONFLICT:
    "This connection changed elsewhere. Your edits are preserved. Discard and reload before saving again.",
  MANAGED_CONNECTION_BASE_CHANGED:
    "The registered binding changed. Your edits are preserved. Discard and reload before saving again.",
  MANAGED_CONNECTION_CAPABILITY_NOT_SAVED:
    "Save this action in the flow draft before configuring its connection.",
  MANAGED_CONNECTION_VERSION_REQUIRED:
    "This action ID and contract version already have different content. Create and save a new contract version before configuring its connection.",
  MANAGED_CONNECTION_CREDENTIAL_REQUIRED:
    "Provide the credentials required by this authentication method.",
  SECRET_PAYLOAD:
    "Remove credentials from connection settings and field mappings. Enter credentials only in the write-only Replacement secret and Replacement username fields.",
  INVALID_MANAGED_CONNECTION:
    "Check the connection settings, field mappings and credentials. Replace any stored credentials that do not meet the requirements.",
  MANAGED_CONNECTION_HISTORY_LIMIT:
    "The connection revision limit has been reached. Contact your operator.",
};

export default function ManagedConnectionEditor({
  client,
  appId,
  capability,
  editable,
  onDirtyChange,
  onActivityChange,
}: {
  client: ControlClient;
  appId: string;
  capability: CapabilityVersion;
  editable: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onActivityChange?: (pending: boolean) => void;
}) {
  const { t, date, number } = useLocale();
  const capabilityDigest = digest(capability);
  const defaults = {
    ...empty,
    method:
      capability.policy.effect === "read" ? ("GET" as const) : empty.method,
  };
  const [view, setView] = useState<ManagedConnectionView>();
  const [settings, setSettings] = useState(empty);
  const [rows, setRows] = useState<MappingRows>(() => mappingRows(empty));
  const [secret, setSecret] = useState("");
  const [username, setUsername] = useState("");
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  const [savePending, setSavePending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const alive = useRef(false);
  const saving = useRef(false);
  const generation = useRef(0);
  const mappingsDisclosure = useRef<HTMLDetailsElement>(null);
  const accept = (next: ManagedConnectionView) => {
    setView(next);
    setSettings(next.configuration ?? defaults);
    setRows(mappingRows(next.configuration ?? defaults));
    setSecret("");
    setUsername("");
    setDirty(false);
  };
  useEffect(() => {
    const controller = new AbortController();
    alive.current = true;
    generation.current++;
    setView(undefined);
    setSecret("");
    setUsername("");
    setDirty(false);
    setError("");
    setNotice("");
    setPending(true);
    setSavePending(false);
    void client
      .managedConnection(
        appId,
        capability.id,
        capability.contract_version,
        capabilityDigest,
        controller.signal,
      )
      .then((next) => {
        if (!controller.signal.aborted) accept(next);
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setError(
            reason instanceof ApiError
              ? (errors[reason.message] ??
                  "Connection settings could not be loaded.")
              : "Connection settings could not be loaded.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(false);
      });
    return () => {
      alive.current = false;
      controller.abort();
    };
  }, [
    client,
    appId,
    capability.id,
    capability.contract_version,
    capabilityDigest,
    reload,
  ]);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  useEffect(() => {
    onActivityChange?.(savePending);
  }, [savePending, onActivityChange]);
  useEffect(() => () => onActivityChange?.(false), [onActivityChange]);
  const canEdit = editable && !!view?.editable;
  const change = <K extends keyof ManagedConnectionSettings>(
    key: K,
    value: ManagedConnectionSettings[K],
  ) => {
    setSettings((current) => ({ ...current, [key]: value }));
    setDirty(true);
    setNotice("");
  };
  const preventMultilineCredential = (
    event: ClipboardEvent<HTMLInputElement> | DragEvent<HTMLInputElement>,
  ) => {
    const transfer =
      "clipboardData" in event ? event.clipboardData : event.dataTransfer;
    if (!/[\r\n]/.test(transfer.getData("text/plain") || transfer.getData("text")))
      return;
    event.preventDefault();
    setError(
      "Multiline credential paste or drop blocked. These fields cannot preserve CR/LF; the existing value is unchanged.",
    );
    setNotice("");
  };
  return (
    <section
      className="managed-connection-editor"
      aria-label={t("Managed connection")}
    >
      <header className="managed-connection-heading">
        <h4>{t("Connection settings")}</h4>
        <div className="managed-connection-status">
          {view?.configuration && (
            <Badge>
              {t(
                view.state === "pending_activation"
                  ? "Pending activation"
                  : "Registered · not verified",
              )}
            </Badge>
          )}
          {dirty && <Badge>{t("Unsaved changes")}</Badge>}
          {!pending && (
            <Button
              type="button"
              icon={<RefreshCw />}
              iconOnly={!dirty}
              onClick={() => setReload((value) => value + 1)}
            >
              {t(dirty ? "Discard changes and reload" : "Reload connection")}
            </Button>
          )}
        </div>
      </header>
      {error && <MessageBar intent="error">{t(error)}</MessageBar>}
      {notice && (
        <MessageBar role="status" intent="success">
          {t(notice)}
        </MessageBar>
      )}
      {pending && (
        <p role="status">{t("Loading or saving connection settings…")}</p>
      )}
      {view && (
        <>
          {!canEdit && (
            <MessageBar intent="info">
              {t(
                "Connection settings are read-only. Developer permission is required.",
              )}
            </MessageBar>
          )}
          {view.active_configuration ? (
            <section aria-label={t("Active connection")}>
              <div className="managed-connection-heading">
                <h4>{t("Active connection")}</h4>
                <Badge>{t("Registered · not verified")}</Badge>
              </div>
              <p className="managed-connection-endpoint">
                {view.active_configuration.method}{" "}
                {view.active_configuration.base_url}
                {view.active_configuration.path}
              </p>
              <details>
                <summary>{t("Active configuration details")}</summary>
                <pre>{canonicalJson(view.active_configuration, false)}</pre>
              </details>
            </section>
          ) : (
            <p className="managed-connection-note">
              {t("Binding status is not verified here.")}
            </p>
          )}
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (!canEdit || pending || saving.current || !dirty) return;
              if (secret && secret.length < 8) {
                setError("Replacement secrets require at least 8 characters.");
                return;
              }
              if (
                settings.auth_type === "basic" &&
                username &&
                (username.length < 8 || username.includes(":"))
              ) {
                setError(
                  "Basic usernames require at least 8 characters and cannot contain a colon (:).",
                );
                return;
              }
              const invalid = mappingKeys.some((key) => {
                const names = rows[key].map(([name]) => name);
                return (
                  rows[key].length > 32 ||
                  rows[key].some(
                    ([name, value]) =>
                      !name.trim() ||
                      (key !== "output_parameters" && !value.trim()) ||
                      (key === "output_parameters" &&
                        value !== "" &&
                        !value.trim()),
                  ) || new Set(names).size !== names.length
                );
              });
              if (invalid) {
                if (mappingsDisclosure.current)
                  mappingsDisclosure.current.open = true;
                setError(
                  "Field mappings require unique, non-empty names and input values, with at most 32 fields per mapping.",
                );
                return;
              }
              saving.current = true;
              const savingGeneration = generation.current;
              setPending(true);
              setSavePending(true);
              setError("");
              setNotice("");
              try {
                const configuration = {
                  ...settings,
                  ...Object.fromEntries(
                    mappingKeys.map((key) => [
                      key,
                      Object.fromEntries(rows[key]),
                    ]),
                  ),
                };
                const next = await client.saveManagedConnection(
                  appId,
                  capability.id,
                  capability.contract_version,
                  {
                    capability_digest: capabilityDigest,
                    environment: view.environment,
                    expected_revision: view.revision,
                    registered_revision: view.registered_revision,
                    configuration,
                    ...(secret || username
                      ? {
                          credentials: {
                            ...(secret ? { secret } : {}),
                            ...(username ? { username } : {}),
                          },
                        }
                      : {}),
                  },
                );
                if (!alive.current || generation.current !== savingGeneration)
                  return;
                accept(next);
                setNotice("Connection revision saved; pending activation.");
              } catch (reason) {
                if (alive.current && generation.current === savingGeneration)
                  setError(
                    reason instanceof ApiError
                      ? (errors[reason.message] ??
                          "Connection could not be saved. Your edits are preserved.")
                      : "Connection could not be saved. Your edits are preserved.",
                  );
              } finally {
                saving.current = false;
                if (alive.current && generation.current === savingGeneration) {
                  setPending(false);
                  setSavePending(false);
                }
              }
            }}
          >
            <fieldset
              disabled={!canEdit || pending}
              aria-label={t("Connection settings")}
            >
              <div className="managed-connection-grid">
                <Label>
                  {t("Connection name")}
                  <Input
                    value={settings.name}
                    required
                    onChange={(event) => change("name", event.target.value)}
                  />
                </Label>
                <Label>
                  {t("Base URL")}
                  <Input
                    type="url"
                    value={settings.base_url}
                    required
                    onChange={(event) => change("base_url", event.target.value)}
                  />
                </Label>
                <Label>
                  {t("HTTP method")}
                  <Select
                    aria-label={t("HTTP method")}
                    value={settings.method}
                    onChange={(event) =>
                      change(
                        "method",
                        event.target
                          .value as ManagedConnectionSettings["method"],
                      )
                    }
                  >
                    {[
                      "GET",
                      "POST",
                      "PUT",
                      "PATCH",
                      "DELETE",
                      "HEAD",
                      "OPTIONS",
                    ].map((method) => (
                      <option key={method}>{method}</option>
                    ))}
                  </Select>
                </Label>
                <Label>
                  {t("Request path")}
                  <Input
                    value={settings.path}
                    required
                    onChange={(event) => change("path", event.target.value)}
                  />
                </Label>
                <Label>
                  {t("Timeout (seconds)")}
                  <Input
                    type="number"
                    min={0.001}
                    max={5}
                    step="any"
                    value={settings.timeout_seconds}
                    required
                    onChange={(event) =>
                      change("timeout_seconds", Number(event.target.value))
                    }
                  />
                </Label>
                <Label>
                  {t("Authentication")}
                  <Select
                    aria-label={t("Authentication")}
                    value={settings.auth_type}
                    onChange={(event) => {
                      const authType = event.target
                        .value as ManagedConnectionSettings["auth_type"];
                      change("auth_type", authType);
                      change("auth_location", "header");
                      if (authType !== "header" && authType !== "api_key")
                        change("auth_header", "Authorization");
                      setSecret("");
                      setUsername("");
                    }}
                  >
                    <option value="none">{t("None")}</option>
                    <option value="header">{t("Header")}</option>
                    <option value="bearer">{t("Bearer token")}</option>
                    <option value="basic">{t("Basic authentication")}</option>
                    <option value="api_key">{t("API key")}</option>
                  </Select>
                </Label>
                {(settings.auth_type === "header" ||
                  settings.auth_type === "api_key") && (
                  <Label>
                    {t("Authentication field name")}
                    <Input
                      value={settings.auth_header}
                      required
                      onChange={(event) =>
                        change("auth_header", event.target.value)
                      }
                    />
                  </Label>
                )}
                {settings.auth_type !== "none" && (
                  <Label>
                    {t("Replacement secret")}
                    <Input
                      type="password"
                      autoComplete="new-password"
                      minLength={8}
                      value={secret}
                      onPaste={preventMultilineCredential}
                      onDrop={preventMultilineCredential}
                      onChange={(event) => {
                        setSecret(event.target.value);
                        setDirty(true);
                      }}
                    />
                  </Label>
                )}
                {settings.auth_type === "basic" && (
                  <Label>
                    {t("Replacement username")}
                    <Input
                      type="password"
                      autoComplete="new-password"
                      minLength={8}
                      pattern="[^:]*"
                      value={username}
                      onPaste={preventMultilineCredential}
                      onDrop={preventMultilineCredential}
                      onChange={(event) => {
                        setUsername(event.target.value);
                        setDirty(true);
                      }}
                    />
                  </Label>
                )}
              </div>
              {settings.auth_type !== "none" && (
                <div className="managed-connection-credentials">
                  <p className="managed-connection-note">
                    {t(
                      "Credentials are write-only and never returned. Blank fields retain supported stored credentials only; replace rejected values.",
                    )}
                  </p>
                  <p className="managed-connection-note">
                    {t("Replacement secrets require at least 8 characters.")}{" "}
                    {t(
                      settings.auth_type === "basic"
                        ? "Basic credentials support well-formed UTF-8, including encoded CR/LF. These fields accept single-line values only; use the API for multiline credentials."
                        : "Use printable ASCII or tab only; other control characters and non-ASCII characters are not supported.",
                    )}
                  </p>
                  {settings.auth_type === "basic" && (
                    <p className="managed-connection-note">
                      {t(
                        "Basic usernames require at least 8 characters and cannot contain a colon (:).",
                      )}
                    </p>
                  )}
                  <p className="managed-connection-note">
                    {t(
                      view.credentials.secret
                        ? "Secret stored"
                        : "No secret stored",
                    )}
                    {settings.auth_type === "basic" &&
                      ` · ${t(
                        view.credentials.username
                          ? "Username stored"
                          : "No username stored",
                      )}`}
                  </p>
                </div>
              )}
              <details
                ref={mappingsDisclosure}
                onInvalidCapture={() => {
                  if (mappingsDisclosure.current)
                    mappingsDisclosure.current.open = true;
                }}
              >
                <summary>{t("Advanced field mappings")}</summary>
                <p>
                  {t(
                    "Path, query and body values name contract input fields. Output names are contract output fields; output values are JSON pointers such as /data/result, or empty for the whole response. Each mapping allows up to 32 fields. Empty mappings send no fields.",
                  )}
                </p>
                <ManagedConnectionFields
                  rows={rows}
                  onChange={(next) => {
                    setRows(next);
                    setDirty(true);
                    setNotice("");
                  }}
                />
              </details>
              <div className="managed-connection-save">
                <Button type="submit" className="primary" disabled={!dirty}>
                  {t("Save connection revision")}
                </Button>
                <p className="managed-connection-note">
                  {t(
                    "Saves a pending revision without testing, executing or publishing. Activation requires separate approval.",
                  )}
                </p>
              </div>
            </fieldset>
          </form>
          {view.history.length > 0 && (
            <details>
              <summary>{t("Recent connection revisions")}</summary>
              <p>{t("Saved revision {0}", { 0: number(view.revision) })}</p>
              <ul>
                {view.history.map((item) => (
                  <li key={item.id}>
                    {t("Revision {0} · {1} · {2}", {
                      0: number(item.revision),
                      1: date(item.created_at),
                      2: item.created_by,
                    })}
                    <TechnicalDetails
                      id={item.id}
                      label={t("Revision ID")}
                      name={t("Connection revision {0}", {
                        0: number(item.revision),
                      })}
                    />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import type { ControlClient } from "@servinexa/api-client";
import type {
  ExperienceDocument,
  OperationRunRequest,
  OperationRunView,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { Button, Input, Label, MessageBar } from "./ui";

const messages = {
  title: ["Real API workflow test", "Test réel du workflow API"],
  explanation: [
    "Registered operations only. This is separate from the mock phone simulator. Configuration does not establish verification. Each real API call, including reads, needs your explicit authorization.",
    "Opérations enregistrées uniquement. Ce test est distinct du simulateur téléphonique fictif. La configuration ne vaut pas vérification. Chaque appel API réel, y compris une lecture, nécessite votre autorisation explicite.",
  ],
  checking: ["Checking availability…", "Vérification de la disponibilité…"],
  readOnly: [
    "Read-only connection. Operations that change backend data are disabled.",
    "Connexion en lecture seule. Les opérations qui modifient les données du service sont désactivées.",
  ],
  writeBlocked: [
    "This operation is disabled by the read-only connection. Cancel it and use read-only discovery.",
    "Cette opération est désactivée par la connexion en lecture seule. Annulez-la et utilisez le parcours de consultation.",
  ],
  unavailable: [
    "Registered operation tests are unavailable. Ask your workspace administrator to check the server configuration.",
    "Les tests d’opérations enregistrées sont indisponibles. Demandez à l’administrateur de vérifier la configuration du serveur.",
  ],
  admission: [
    "Verified channel admission is required for this tenant and app. Complete verification through the approved channel, then reopen this panel. Ask your workspace administrator if access is unavailable. No real API call is authorized by configuration alone.",
    "Une admission de canal vérifiée est requise pour cet espace et cette application. Effectuez la vérification via le canal approuvé, puis rouvrez ce panneau. Contactez l’administrateur si l’accès est indisponible. La configuration seule n’autorise aucun appel API réel.",
  ],
  start: ["Start workflow test", "Démarrer le test du workflow"],
  choice: ["Choice number", "Numéro du choix"],
  disabledChoice: ["Unavailable", "Indisponible"],
  input: ["Workflow input", "Saisie du workflow"],
  continue: ["Continue workflow", "Continuer le workflow"],
  confirm: ["Confirm this operation", "Confirmer cette opération"],
  cancel: ["Cancel this operation", "Annuler cette opération"],
  execute: [
    "Authorize and execute this real API call",
    "Autoriser et exécuter cet appel API réel",
  ],
  check: [
    "Check workflow without executing an API call",
    "Consulter le workflow sans exécuter d’appel API",
  ],
  fenced: [
    "This outcome is pending or unknown and is fenced against resending. Do not retry the action. Start a NEW workflow and use its authorized read-only discovery to reconcile; every API read still requires explicit authorization.",
    "Ce résultat est en attente ou inconnu ; tout renvoi est bloqué. Ne relancez pas cette action. Démarrez un NOUVEAU parcours et utilisez sa consultation autorisée pour vérifier le résultat ; chaque lecture API nécessite encore une autorisation explicite.",
  ],
  discovery: [
    "Start NEW workflow for read-only discovery",
    "Démarrer un NOUVEAU parcours de consultation",
  ],
  failed: [
    "The request could not be completed. Its outcome is not confirmed.",
    "La demande n’a pas pu aboutir. Son résultat n’est pas confirmé.",
  ],
  invalid: [
    "Enter a valid value for this workflow input.",
    "Saisissez une valeur valide pour cette étape.",
  ],
  permission: [
    "Editing permission is required to run real operation tests.",
    "Le droit de modification est requis pour tester des opérations réelles.",
  ],
} as const;
type Message = keyof typeof messages;
type Props = {
  client: ControlClient;
  appId: string;
  document: ExperienceDocument;
  editable: boolean;
  active?: boolean;
};

function hasOperations(document: ExperienceDocument) {
  try {
    const capabilities: unknown = JSON.parse(document.capabilities);
    return (
      Array.isArray(capabilities) &&
      capabilities.some(
        (capability) => capability?.execution?.kind === "generic_operation",
      )
    );
  } catch {
    return false;
  }
}

const readyStatuses = [
  "ready",
  "awaiting_confirmation",
  "awaiting_authorization",
];
function isFenced(view: OperationRunView) {
  return (
    view.status === "unknown" ||
    (!!view.pending && !readyStatuses.includes(view.pending.status ?? ""))
  );
}
function identifier() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export default function OperationTests(props: Props) {
  const { client, appId, document, active = true } = props;
  const [scope, setScope] = useState({ client, appId, document, key: 0 });
  // Remount the session before displaying a different scope, not after an effect.
  if (
    scope.client !== client ||
    scope.appId !== appId ||
    scope.document !== document
  ) {
    setScope({ client, appId, document, key: scope.key + 1 });
    return null;
  }
  if (!active || !hasOperations(document)) return null;
  return <OperationTestSession key={scope.key} {...props} />;
}

function OperationTestSession({ client, appId, document, editable }: Props) {
  const { language } = useLocale();
  const message = (key: Message) => messages[key][language === "fr" ? 1 : 0];
  const [availability, setAvailability] = useState<
    "checking" | "enabled" | "unavailable"
  >("checking");
  const [view, setView] = useState<OperationRunView>();
  const [runId, setRunId] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Message>();
  const [fenced, setFenced] = useState(false);
  const [admissionBlocked, setAdmissionBlocked] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const lock = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    let current = true;
    void client.operationPolicy(appId).then(
      (policy) => {
        if (current) {
          setReadOnly(policy.read_only === true);
          setAvailability(
            policy.enabled &&
              policy.verified_channel_admission_required === true &&
              policy.automatic_execution === false
              ? "enabled"
              : "unavailable",
          );
        }
      },
      () => {
        if (current) setAvailability("unavailable");
      },
    );
    return () => {
      current = false;
      mounted.current = false;
    };
  }, [client, appId]);

  const disabled =
    busy || !editable || availability !== "enabled" || admissionBlocked;
  async function send(
    source: Omit<OperationRunRequest, "document">,
    start = false,
  ) {
    if (lock.current || disabled || (!start && !runId)) return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    const submittedValue = value;
    setValue("");
    try {
      const id = start ? identifier() : runId;
      if (start) {
        setRunId(id);
        setView(undefined);
        setFenced(false);
      }
      const result = await client.operationRun(appId, id, {
        ...source,
        document,
      });
      if (!mounted.current) return;
      setView(result);
      setFenced((previous) => (!start && previous) || isFenced(result));
    } catch (failure) {
      if (!mounted.current) return;
      const code =
        failure instanceof Error
          ? failure.message
          : (failure as { code?: string } | null)?.code;
      if (
        code === "VERIFIED_TENANT_ADMISSION_REQUIRED" ||
        code === "VERIFIED_OPERATION_ADMISSION_REQUIRED" ||
        code === "VERIFIED_ADMISSION_REQUIRED"
      ) {
        setAdmissionBlocked(true);
        setView(undefined);
      } else if (code === "READ_ONLY_OPERATION_INTEGRATION") {
        setError("writeBlocked");
      } else if (source.operation === "input" && code === "INVALID_VALUE") {
        setValue(submittedValue);
        setError("invalid");
      } else {
        setError("failed");
        setFenced(true);
      }
    } finally {
      if (mounted.current) {
        lock.current = false;
        setBusy(false);
      }
    }
  }
  const interaction = view?.interaction;
  const writeBlocked = view?.pending?.execution_allowed === false;
  const choiceIndex = /^[1-9]\d*$/.test(value) ? Number(value) - 1 : -1;
  const choice = interaction?.choices?.[choiceIndex];
  const confirmation =
    !!view?.pending &&
    (interaction?.type === "confirmation" ||
      ["awaiting_confirmation", "awaiting_authorization"].includes(
        view.pending.status ?? "",
      ));
  function submitInput() {
    if (!view) return;
    let event: string;
    if (interaction?.type === "menu") {
      if (!choice?.enabled) return;
      event = JSON.stringify({ type: "selection", choice_id: choice.id });
    } else {
      const type = interaction?.input_type;
      if (type === "string") {
        event = JSON.stringify({ type: "value", value });
      } else {
        const valid =
          type === "boolean"
            ? /^(true|false)$/.test(value)
            : type === "integer"
              ? /^-?(0|[1-9]\d*)$/.test(value)
              : type === "number" &&
                /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(value);
        if (!valid) {
          setError("invalid");
          return;
        }
        // Keep authored JSON numbers lossless; do not round-trip through Number.
        event = `{"type":"value","value":${value}}`;
      }
    }
    void send({
      operation: "input",
      revision: view.revision,
      turn_id: identifier(),
      event,
    });
  }

  return (
    <section aria-label={message("title")}>
      <h3>{message("title")}</h3>
      <p>{message("explanation")}</p>
      {readOnly && <MessageBar intent="info">{message("readOnly")}</MessageBar>}
      {writeBlocked && (
        <MessageBar intent="warning">{message("writeBlocked")}</MessageBar>
      )}
      {!editable && (
        <MessageBar intent="info">{message("permission")}</MessageBar>
      )}
      {availability !== "enabled" && (
        <MessageBar intent="info">{message(availability)}</MessageBar>
      )}
      {admissionBlocked && (
        <MessageBar intent="warning">{message("admission")}</MessageBar>
      )}
      {error && <MessageBar intent="error">{message(error)}</MessageBar>}
      {fenced && <MessageBar intent="warning">{message("fenced")}</MessageBar>}
      {!runId && (
        <Button
          disabled={disabled}
          onClick={() => void send({ operation: "create" }, true)}
        >
          {message("start")}
        </Button>
      )}
      {runId && !admissionBlocked && (
        <Button
          disabled={disabled}
          onClick={() => void send({ operation: "get" })}
        >
          {message("check")}
        </Button>
      )}
      {view && !admissionBlocked && (
        <div aria-live="polite">
          <p>{interaction?.message}</p>
          {!fenced && interaction?.type === "menu" && (
            <ol>
              {interaction.choices?.map((item) => (
                <li key={item.id}>
                  {item.label}
                  {!item.enabled && ` — ${message("disabledChoice")}`}
                </li>
              ))}
            </ol>
          )}
          {!fenced &&
            (interaction?.type === "menu" ||
              interaction?.type === "collect") && (
              <>
                <Label>
                  {message(interaction.type === "menu" ? "choice" : "input")}
                  <Input
                    type={interaction.sensitive ? "password" : "text"}
                    inputMode={interaction.type === "menu" ? "numeric" : "text"}
                    autoComplete="off"
                    maxLength={4096}
                    value={value}
                    disabled={disabled}
                    onChange={(event) => {
                      setValue(event.target.value);
                      setError(undefined);
                    }}
                  />
                </Label>
                <Button
                  disabled={
                    disabled ||
                    (interaction.type === "menu" && !choice?.enabled)
                  }
                  onClick={submitInput}
                >
                  {message("continue")}
                </Button>
              </>
            )}
          {!fenced && confirmation && (
            <>
              <Button
                disabled={disabled || writeBlocked}
                onClick={() =>
                  void send({
                    operation: "confirm",
                    revision: view.revision,
                    input_digest: view.pending!.input_digest,
                    confirmed: true,
                  })
                }
              >
                {message("confirm")}
              </Button>
              <Button
                disabled={disabled}
                onClick={() =>
                  void send({
                    operation: "input",
                    revision: view.revision,
                    turn_id: identifier(),
                    event: JSON.stringify({
                      type: "confirmation",
                      confirmed: false,
                    }),
                  })
                }
              >
                {message("cancel")}
              </Button>
            </>
          )}
          {!fenced && !confirmation && view.pending?.status === "ready" && (
            <Button
              disabled={disabled || writeBlocked}
              onClick={() =>
                void send({
                  operation: "execute",
                  revision: view.revision,
                  confirmed: true,
                })
              }
            >
              {message("execute")}
            </Button>
          )}
        </div>
      )}
      {(fenced || interaction?.type === "end") && (
        <Button
          disabled={disabled}
          onClick={() => void send({ operation: "create" }, true)}
        >
          {message("discovery")}
        </Button>
      )}
    </section>
  );
}

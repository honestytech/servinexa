"use client";

import { useEffect, useRef, useState } from "react";
import { RotateCcw, Settings } from "lucide-react";
import {
  canonicalJson,
  isNavigationChoice,
  navigationFor,
  parseCapability,
  parseExperience,
  parseExperienceDraft,
  parseJson,
  parseOutcome,
  type ExperienceDocument,
  type Scalar,
  type SimulationResponse,
} from "@servinexa/contracts";
import {
  ControlClient,
  controlMessage,
  errorMessage,
} from "@servinexa/api-client";
import { Button, Label, MessageBar, Textarea, useNotification } from "./ui";
import {
  PhoneChrome,
  PhoneDialPad,
  PhoneInput,
  PhoneSessionActions,
} from "./phone-simulator";
import { useLocale } from "../lib/i18n";
import MockResponseFields from "./mock-response-fields";
import { requireApiInputs } from "../lib/api-input-readiness";

export default function RuntimePhone({
  client,
  appId,
  document,
  editable,
  variant = "all",
  mockResponses,
  allowRandomMocks = false,
  mockCapabilities,
}: {
  client: ControlClient;
  appId: string;
  document: ExperienceDocument;
  editable: boolean;
  variant?: "all" | "phone" | "settings";
  mockResponses?: Record<string, string>;
  allowRandomMocks?: boolean;
  mockCapabilities?: string;
}) {
  const { t } = useLocale();
  const [simulation, setSimulation] = useState<SimulationResponse | null>(null);
  const [input, setInput] = useState(""),
    [busy, setBusy] = useState(false),
    [calling, setCalling] = useState(false),
    [error, setError] = useState("");
  const [mock, setMock] = useState("{}");
  const [mockValid, setMockValid] = useState(false);
  const setNotice = useNotification();
  const generation = useRef(0);
  const providedMocks = useRef(mockResponses);
  providedMocks.current = mockResponses;
  useEffect(() => {
    if (mockResponses)
      setMock((current) => {
        try {
          return canonicalJson(
            {
              ...(parseJson(current) as Record<string, string>),
              ...mockResponses,
            },
            false,
          );
        } catch {
          return current;
        }
      });
  }, [mockResponses]);
  const view = simulation
    ? (parseJson(simulation.view) as { revision: number; outcome: unknown })
    : null;
  const outcome = view ? parseOutcome(view.outcome) : null;
  useEffect(() => {
    generation.current++;
    setSimulation(null);
    setInput("");
    setError("");
    setNotice("");
    setBusy(false);
    setCalling(false);
    return () => {
      generation.current++;
    };
  }, [client, document.definition, document.capabilities, appId]);
  async function adopt(response: Promise<SimulationResponse>) {
    const current = generation.current;
    let result = await response;
    for (let count = 0; count < 128; count++) {
      if (generation.current !== current) return;
      setSimulation(result);
      const next = parseJson(result.view) as {
        invocation_status?: string;
        outcome?: { state?: { expected_input?: string } };
      };
      if (
        next.invocation_status !== "ready" ||
        next.outcome?.state?.expected_input !== "pending"
      )
        return;
      result = await client.execute(appId, result.id);
    }
  }
  useEffect(() => {
    let active = true;
    const definition = (
      variant === "settings" ? parseExperienceDraft : parseExperience
    )(parseJson(document.definition));
    void client
      .templates()
      .then((result) => {
        const template = result.items.find(
          (item) =>
            parseExperience(parseJson(item.definition)).id === definition.id,
        );
        if (active)
          setMock(
            canonicalJson(
              { ...template?.responses, ...providedMocks.current },
              false,
            ),
          );
      })
      .catch(() => {
        if (active) setMock(canonicalJson(providedMocks.current ?? {}, false));
      });
    return () => {
      active = false;
    };
  }, [client, document.definition, variant]);
  async function run(work: () => Promise<void>) {
    if (busy) return;
    const current = generation.current;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (error) {
      if (current === generation.current)
        setError(controlMessage(errorMessage(error)));
    } finally {
      if (current === generation.current) {
        setBusy(false);
        setCalling(false);
      }
    }
  }
  async function send() {
    if (!simulation || !outcome?.interaction || !view) return;
    const current = generation.current;
    const interaction = outcome.interaction;
    if (interaction.type === "confirmation") {
      if (input === "1" && outcome.state?.pending?.request) {
        await adopt(
          client.confirm(
            appId,
            simulation.id,
            outcome.state.pending.request.input_digest,
          ),
        );
      } else if (input === "2") {
        await adopt(
          client.input(appId, simulation, view.revision, {
            type: "confirmation",
            confirmed: false,
          }),
        );
      } else {
        setError("Enter 1 to confirm or 2 to cancel.");
      }
    } else if (interaction.type === "collect") {
      const definition = parseExperience(parseJson(document.definition));
      const navigation = navigationFor(definition, interaction.node_id);
      const value =
        interaction.input_schema.type === "string" ||
        (input === "0" && navigation.history_return) ||
        (input === "00" && navigation.main_menu_return) ||
        (input === "99" && !!navigation.goodbye_target)
          ? input
          : (parseJson(input) as Scalar);
      await adopt(
        client.input(appId, simulation, view.revision, {
          type: "value",
          value,
        }),
      );
    } else if (interaction.type === "menu") {
      const numeric = interaction.choices.every((choice) =>
        /^[0-9]+$/.test(choice.id),
      );
      const reserved = interaction.choices.find(
        (choice) => choice.id === input && isNavigationChoice(choice),
      );
      const choice =
        reserved ??
        (numeric
          ? interaction.choices.find((choice) => choice.id === input)
          : /^[1-9][0-9]*$/.test(input)
            ? interaction.choices[Number(input) - 1]
            : undefined);
      await adopt(
        client.input(appId, simulation, view.revision, {
          type: "selection",
          choice_id: choice?.enabled ? choice.id : "invalid_input",
        }),
      );
    }
    if (current === generation.current) setInput("");
  }
  const reset = () => {
    generation.current++;
    setSimulation(null);
    setInput("");
    setBusy(false);
    setCalling(false);
    setError("");
  };
  const start = () =>
    void run(async () => {
      requireApiInputs(document);
      setCalling(true);
      setInput("");
      await adopt(client.simulate(appId, document));
    });
  const errors = (
    <>
      {error && (
        <MessageBar className="alert error" role="alert">
          {t(error)}
          {error === controlMessage("CONFIGURE_EXACT_MOCK_CAPABILITY") && (
            <p>{t("Save a mock response in Flow settings > Integrations.")}</p>
          )}
        </MessageBar>
      )}
      {outcome?.error && (
        <MessageBar className="alert error" role="alert">
          {t(outcome.error.message)}
        </MessageBar>
      )}
    </>
  );
  return (
    <section
      className={variant === "settings" ? "mock-settings" : "simulator-panel"}
    >
      {variant === "settings" && errors}
      {variant !== "settings" && (
        <PhoneChrome active={!!simulation || calling}>
          <div
            className="phone-screen"
            role="region"
            aria-label={t("Simulated USSD response")}
            aria-live="polite"
            tabIndex={0}
          >
            {errors}
            {!simulation ? (
              <div className="phone-idle">
                <strong>{t("Ready to test")}</strong>
                <p>
                  {t("Call opens this draft. No carrier number is dialled.")}
                </p>
                {calling && (
                  <span role="status">{t("Connecting preview...")}</span>
                )}
              </div>
            ) : (
              <>
                <p className="canonical-interaction">
                  {outcome?.interaction?.message}
                </p>
                {outcome?.interaction?.type === "menu" && (
                  <div className="phone-choices">
                    {outcome.interaction.choices.map((choice, index) => (
                      <div key={choice.id} className="phone-choice">
                        <span>
                          {outcome.interaction?.type === "menu" &&
                          (isNavigationChoice(choice) ||
                            outcome.interaction.choices.every((item) =>
                              /^[0-9]+$/.test(item.id),
                            ))
                            ? choice.id
                            : index + 1}
                        </span>
                        <span>{choice.label}</span>
                      </div>
                    ))}
                  </div>
                )}
                {outcome?.state?.expected_input === "confirmation" && (
                  <>
                    <p>{t("Review your submission")}</p>
                    <dl
                      className="phone-submission-summary"
                      aria-label={t("Submission summary")}
                    >
                      {Object.entries(
                        outcome.state.pending?.request.inputs ?? {},
                      ).map(([name, value]) => (
                        <div key={name}>
                          <dt>{name}</dt>
                          <dd>
                            {typeof value === "string"
                              ? value
                              : canonicalJson(value, false)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    <div className="phone-choices">
                      <div className="phone-choice">
                        <span>1</span>
                        <span>{t("Confirm submission")}</span>
                      </div>
                      <div className="phone-choice">
                        <span>2</span>
                        <span>{t("Cancel submission")}</span>
                      </div>
                    </div>
                  </>
                )}
                {outcome?.state?.expected_input === "pending" && (
                  <p role="status">{t("Processing your request...")}</p>
                )}
                {outcome?.interaction?.type === "end" && (
                  <>
                    <p>{t("Session ended. Reset to start again.")}</p>
                    <pre aria-label={t("Execution result")}>
                      {canonicalJson(outcome.interaction.data ?? {}, false)}
                    </pre>
                  </>
                )}
              </>
            )}
          </div>
          <PhoneInput
            label={t("Simulation input")}
            sendLabel={t(simulation ? "Continue simulation" : "Start preview")}
            mode={simulation ? "reply" : "call"}
            placeholder={simulation ? undefined : t("Preview keypad")}
            value={input}
            disabled={
              busy ||
              !editable ||
              (!!simulation &&
                !["collect", "menu", "confirmation"].includes(
                  outcome?.interaction?.type ?? "",
                ))
            }
            onChange={setInput}
            onSend={simulation ? () => void run(send) : start}
          />
          {(simulation || calling) && (
            <PhoneSessionActions
              ended={outcome?.interaction?.type === "end"}
              onCancel={reset}
            />
          )}
          <PhoneDialPad
            disabled={
              busy ||
              !editable ||
              (!!simulation &&
                !["menu", "collect", "confirmation"].includes(
                  outcome?.interaction?.type ?? "",
                ))
            }
            onKey={(key) => setInput((value) => value + key)}
          />
        </PhoneChrome>
      )}
      {variant === "all" && (
        <Button icon={<RotateCcw />} disabled={busy} onClick={reset}>
          {t("Reset simulator")}
        </Button>
      )}
      {variant !== "phone" &&
        Object.keys(
          (variant === "settings" ? parseExperienceDraft : parseExperience)(
            parseJson(document.definition),
          ).capability_refs,
        ).length > 0 && (
          <details>
            <summary>
              {t(
                variant === "settings" ? "Mock response" : "Mock capabilities",
              )}
            </summary>
            <MockResponseFields
              randomizable={allowRandomMocks}
              capabilities={mockCapabilities ?? document.capabilities}
              value={mock}
              editable={editable && !busy}
              onChange={setMock}
              onValidity={setMockValid}
            />
            {variant !== "settings" && (
              <details className="canvas-options-section">
                <summary>{t("Advanced mock JSON")}</summary>
                <Label>
                  {t("Mock responses by capability")}
                  <Textarea
                    aria-label={t("Mock responses by capability")}
                    value={mock}
                    disabled={!editable || busy}
                    onChange={(event) => setMock(event.target.value)}
                  />
                </Label>
              </details>
            )}
            <Button
              icon={<Settings />}
              disabled={!editable || busy || !mockValid}
              onClick={() =>
                void run(async () => {
                  const responses = parseJson(mock) as Record<string, string>,
                    raw = parseJson(mockCapabilities ?? document.capabilities);
                  if (!Array.isArray(raw))
                    throw new Error("INVALID_CAPABILITIES");
                  for (const value of raw) {
                    const cap = parseCapability(value),
                      response =
                        responses[cap.id + ":" + cap.contract_version] ??
                        (cap.outputs.required.length === 0 ? "{}" : undefined);
                    if (typeof response !== "string")
                      throw new Error("INVALID_MOCK_OUTPUT");
                    await client.configureMock(
                      appId,
                      cap.description || t("Mock capability"),
                      canonicalJson(cap),
                      response,
                    );
                  }
                  setNotice(controlMessage("MOCK_CONFIGURED"));
                })
              }
            >
              {t(
                variant === "settings"
                  ? "Save mock response"
                  : "Configure mock capabilities",
              )}
            </Button>
          </details>
        )}
    </section>
  );
}

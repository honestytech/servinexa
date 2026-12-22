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
import { savedMockResponses } from "../lib/saved-mock-responses";

export default function RuntimePhone({
  client,
  appId,
  document,
  editable,
  variant = "all",
  mockResponses,
  allowRandomMocks = false,
  mockCapabilities,
  onDirtyChange,
  onActivityChange,
}: {
  client: ControlClient;
  appId: string;
  document: ExperienceDocument;
  editable: boolean;
  variant?: "all" | "phone" | "settings";
  mockResponses?: Record<string, string>;
  allowRandomMocks?: boolean;
  mockCapabilities?: string;
  onDirtyChange?: (dirty: boolean) => void;
  onActivityChange?: (pending: boolean) => void;
}) {
  const { t } = useLocale();
  const [simulation, setSimulation] = useState<SimulationResponse | null>(null);
  const [input, setInput] = useState(""),
    [busy, setBusy] = useState(false),
    [calling, setCalling] = useState(false),
    [error, setError] = useState("");
  const [mock, setMock] = useState("{}");
  const [savedMock, setSavedMock] = useState("{}");
  const [mockEpoch, setMockEpoch] = useState(0);
  const [mockValid, setMockValid] = useState(false);
  const [mockDirty, setMockDirty] = useState(false);
  const [mockLoading, setMockLoading] = useState(variant !== "phone");
  const [mockLoadFailed, setMockLoadFailed] = useState(false);
  const [mockSaving, setMockSaving] = useState(false);
  const [mockReload, setMockReload] = useState(0);
  const mockDirtyRef = useRef(mockDirty);
  mockDirtyRef.current = mockDirty;
  const capabilities = mockCapabilities ?? document.capabilities;
  const definitionId = (
    variant === "settings" ? parseExperienceDraft : parseExperience
  )(parseJson(document.definition)).id;
  useEffect(() => onDirtyChange?.(mockDirty), [mockDirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  useEffect(
    () => onActivityChange?.(mockSaving),
    [mockSaving, onActivityChange],
  );
  useEffect(() => () => onActivityChange?.(false), [onActivityChange]);
  const setNotice = useNotification();
  const generation = useRef(0);
  const mockGeneration = useRef(0);
  const mockWritePending = useRef(false);
  useEffect(() => {
    mockGeneration.current++;
    mockWritePending.current = false;
    setMockSaving(false);
    return () => {
      mockGeneration.current++;
    };
  }, [client, appId, capabilities]);
  const providedMocks = useRef(mockResponses);
  providedMocks.current = mockResponses;
  useEffect(() => {
    if (mockResponses && !mockDirtyRef.current)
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
    if (variant === "phone") return;
    let active = true;
    const abort = new AbortController();
    setMockLoading(true);
    setMockLoadFailed(false);
    setMockDirty(false);
    void Promise.all([
      client.templates().catch(() => ({ items: [] })),
      savedMockResponses(client, appId, capabilities, abort.signal),
    ])
      .then(([result, saved]) => {
        const template = result.items.find(
          (item) =>
            parseExperience(parseJson(item.definition)).id === definitionId,
        );
        if (active) {
          const value = canonicalJson(
            { ...template?.responses, ...providedMocks.current, ...saved },
            false,
          );
          setMock(value);
          setSavedMock(value);
          setMockLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setMockLoadFailed(true);
          setMockLoading(false);
        }
      });
    return () => {
      active = false;
      abort.abort();
    };
  }, [client, appId, definitionId, capabilities, variant, mockReload]);
  const changeMock = (value: string) => {
    if (!editable || mockLoading || mockLoadFailed || mockSaving) return;
    setMock(value);
    setMockDirty(true);
  };
  async function run(work: () => Promise<void>) {
    if (busy || mockSaving) return;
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
  async function saveMocks() {
    if (
      !editable ||
      busy ||
      mockWritePending.current ||
      mockLoading ||
      mockLoadFailed ||
      !mockValid
    )
      return;
    const current = mockGeneration.current;
    mockWritePending.current = true;
    setMockSaving(true);
    setError("");
    setNotice("");
    try {
      const responses = parseJson(mock) as Record<string, string>;
      const raw = parseJson(capabilities);
      if (!Array.isArray(raw)) throw new Error("INVALID_CAPABILITIES");
      for (const value of raw) {
        if (current !== mockGeneration.current) return;
        const cap = parseCapability(value);
        const response =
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
      if (current === mockGeneration.current) {
        setSavedMock(mock);
        setMockDirty(false);
        setNotice(controlMessage("MOCK_CONFIGURED"));
      }
    } catch (error) {
      if (current === mockGeneration.current)
        setError(controlMessage(errorMessage(error)));
    } finally {
      if (current === mockGeneration.current) {
        mockWritePending.current = false;
        setMockSaving(false);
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
            <p>{t("Save a mock response in Connections.")}</p>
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
      {variant !== "phone" && mockLoading && (
        <p role="status">{t("Loading saved mock responses…")}</p>
      )}
      {variant !== "phone" && mockLoadFailed && (
        <MessageBar role="alert">
          {t(
            "Saved mock responses could not be loaded. Retry before editing or saving.",
          )}
          <Button
            type="button"
            onClick={() => setMockReload((value) => value + 1)}
          >
            {t("Retry loading mock responses")}
          </Button>
        </MessageBar>
      )}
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
              mockSaving ||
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
              mockSaving ||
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
        <Button
          icon={<RotateCcw />}
          disabled={busy || mockSaving}
          onClick={reset}
        >
          {t("Reset simulator")}
        </Button>
      )}
      {variant !== "phone" &&
        Object.keys(
          (variant === "settings" ? parseExperienceDraft : parseExperience)(
            parseJson(document.definition),
          ).capability_refs,
        ).length > 0 && (
          <details
            onChangeCapture={() => {
              if (editable && !mockLoading && !mockLoadFailed && !mockSaving)
                setMockDirty(true);
            }}
          >
            <summary>
              {t(
                variant === "settings" ? "Mock response" : "Mock capabilities",
              )}
            </summary>
            <MockResponseFields
              key={`${appId}:${capabilities}:${mockEpoch}`}
              randomizable={allowRandomMocks}
              capabilities={mockCapabilities ?? document.capabilities}
              value={mock}
              editable={
                editable &&
                !busy &&
                !mockSaving &&
                !mockLoading &&
                !mockLoadFailed
              }
              onChange={changeMock}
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
                    disabled={
                      !editable ||
                      busy ||
                      mockSaving ||
                      mockLoading ||
                      mockLoadFailed
                    }
                    onChange={(event) => changeMock(event.target.value)}
                  />
                </Label>
              </details>
            )}
            <Button
              icon={<Settings />}
              disabled={
                !editable ||
                busy ||
                mockSaving ||
                !mockValid ||
                mockLoading ||
                mockLoadFailed
              }
              onClick={() => void saveMocks()}
            >
              {t(
                variant === "settings"
                  ? "Save mock response"
                  : "Configure mock capabilities",
              )}
            </Button>
            <Button
              type="button"
              disabled={
                !editable ||
                busy ||
                mockSaving ||
                mockLoading ||
                mockLoadFailed ||
                !mockDirty
              }
              onClick={() => {
                setMock(savedMock);
                setMockEpoch((value) => value + 1);
                setMockDirty(false);
                setError("");
              }}
            >
              {t("Discard mock changes")}
            </Button>
          </details>
        )}
    </section>
  );
}

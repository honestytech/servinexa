"use client";

import { useLocale } from "../lib/i18n";
import { Button, Input, Label } from "./ui";
import { Button as FluentButton } from "@fluentui/react-components";

import { useEffect, useId, useState, type ReactNode } from "react";
import {
  BatteryFull,
  Delete,
  Phone,
  RotateCcw,
  Send,
  Signal,
  Smartphone,
  Wifi,
} from "lucide-react";
import {
  hasAutomaticReturn,
  idleSimulation,
  resourceLabels,
  simulate,
  type MenuConfig,
} from "../lib/menu";
import { TemplateText } from "./template-text";

const dialKeys = [
  ["1", ""],
  ["2", "ABC"],
  ["3", "DEF"],
  ["4", "GHI"],
  ["5", "JKL"],
  ["6", "MNO"],
  ["7", "PQRS"],
  ["8", "TUV"],
  ["9", "WXYZ"],
  ["*", ""],
  ["0", "+"],
  ["#", ""],
];

export function PhoneChrome({
  children,
  active = false,
}: {
  children: ReactNode;
  active?: boolean;
}) {
  const { t } = useLocale();
  const [time, setTime] = useState("--:--");
  useEffect(() => {
    const formatter = new Intl.DateTimeFormat(undefined, {
      hour: "2-digit",
      minute: "2-digit",
    });
    const update = () => setTime(formatter.format(new Date()));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className={`phone${active ? " phone-active" : " phone-dialing"}`}>
      <div className="phone-camera" aria-hidden="true" />
      <div className="phone-status">
        <span aria-label={t("Computer local time")}>{time}</span>
        <span className="phone-network">
          <Signal size={14} aria-hidden="true" />
          <Wifi size={14} aria-hidden="true" />
          <BatteryFull size={18} aria-hidden="true" />
        </span>
      </div>
      {children}
      <div className="phone-home-indicator" aria-hidden="true" />
    </div>
  );
}

export function PhoneSessionActions({
  ended = false,
  disabled = false,
  onCancel,
}: {
  ended?: boolean;
  disabled?: boolean;
  onCancel: () => void;
}) {
  const { t } = useLocale();
  return (
    <div className="phone-session-actions">
      <FluentButton
        type="button"
        appearance="subtle"
        disabled={disabled}
        onClick={onCancel}
      >
        {t(ended ? "Done" : "Cancel preview")}
      </FluentButton>
    </div>
  );
}

export function PhoneDialPad({
  disabled,
  onKey,
}: {
  disabled: boolean;
  onKey: (key: string) => void;
}) {
  const { t } = useLocale();
  return (
    <div
      className="phone-dial-pad"
      role="group"
      aria-label={t("Phone dial pad")}
    >
      {dialKeys.map(([key, letters]) => (
        <FluentButton
          key={key}
          type="button"
          className="phone-dial-key"
          aria-label={
            key === "*"
              ? t("* Star")
              : key === "#"
                ? t("# Hash")
                : [key, letters].filter(Boolean).join(" ")
          }
          disabled={disabled}
          onClick={() => onKey(key)}
        >
          <span className="dial-digit" aria-hidden="true">
            {key}
          </span>
          <span className="dial-letters" aria-hidden="true">
            {letters || "\u00a0"}
          </span>
        </FluentButton>
      ))}
    </div>
  );
}

export function PhoneInput({
  value,
  label,
  sendLabel,
  disabled,
  placeholder,
  onChange,
  onSend,
  mode = "reply",
}: {
  value: string;
  label: string;
  sendLabel: string;
  disabled: boolean;
  placeholder?: string;
  onChange: (value: string) => void;
  onSend: () => void;
  mode?: "call" | "reply";
}) {
  const { t } = useLocale();
  const id = useId();
  return (
    <form
      className={`phone-input${mode === "call" ? " phone-dial-form" : ""}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled) onSend();
      }}
    >
      <Label htmlFor={id} className="sr-only">
        {label}
      </Label>
      <div className="phone-entry">
        <Input
          id={id}
          value={value}
          placeholder={placeholder ?? t("Type a reply")}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          autoComplete="off"
          inputMode={mode === "call" ? "tel" : undefined}
        />
        <FluentButton
          type="button"
          appearance="subtle"
          className="phone-backspace"
          aria-label={t("Delete last input character")}
          disabled={disabled || !value}
          onClick={() => onChange(Array.from(value).slice(0, -1).join(""))}
          icon={<Delete size={19} />}
        />
      </div>
      <FluentButton
        type="submit"
        className={`phone-send${mode === "call" ? " phone-dial-call" : ""}`}
        aria-label={sendLabel}
        disabled={disabled}
        icon={mode === "call" ? <Phone size={26} /> : <Send size={19} />}
      >
        <span className={mode === "call" ? "sr-only" : undefined}>
          {t(mode === "call" ? "Call" : "Send")}
        </span>
      </FluentButton>
    </form>
  );
}

export default function PhoneSimulator({
  menu,
  phoneOnly = false,
}: {
  menu: MenuConfig;
  phoneOnly?: boolean;
}) {
  const { t: ui } = useLocale();
  const [state, setState] = useState(idleSimulation);
  const [input, setInput] = useState("");
  useEffect(() => {
    setState(idleSimulation);
    setInput("");
  }, [menu]);
  const node = state.nodeId ? menu.nodes[state.nodeId] : null;
  const names = resourceLabels(menu.nodes, ui("Unnamed node"));
  const send = (value: string) => {
    setState((current) => simulate(menu, current, value));
    setInput("");
  };
  return (
    <section className="simulator-panel">
      {!phoneOnly && (
        <div className="section-heading">
          <Button
            className="icon-button"
            title={ui("Reset simulator")}
            aria-label={ui("Reset simulator")}
            onClick={() => {
              setState(idleSimulation);
              setInput("");
            }}
          >
            <RotateCcw size={16} />
          </Button>
        </div>
      )}
      <PhoneChrome active={!!node}>
        <div
          className="phone-screen"
          role="region"
          aria-label={ui("Simulated USSD response")}
          aria-live="polite"
          tabIndex={0}
        >
          {!node && (
            <div className="phone-idle">
              <Smartphone size={34} />
              <strong>{ui("Ready to test")}</strong>
              <p>
                {ui(
                  "Start the preview, then use the dial pad or type an option.",
                )}
              </p>
            </div>
          )}
          {node && (
            <>
              <TemplateText text={node.title} variables={menu.variables} />
              {!node.end_of_session && (
                <div className="phone-choices">
                  {node.choices.map((choice, i) => (
                    <div key={i} className="phone-choice">
                      <span>{choice.input}</span>
                      <TemplateText
                        text={choice.label}
                        variables={menu.variables}
                      />
                    </div>
                  ))}
                  {hasAutomaticReturn(menu, state.nodeId!) && (
                    <div className="phone-choice">
                      <span>0</span>
                      <TemplateText
                        text={menu.return_label ?? "Return"}
                        variables={menu.variables}
                      />
                    </div>
                  )}
                </div>
              )}
              {state.status === "terminal" && (
                <>
                  <div className="phone-closing">
                    <TemplateText
                      text={menu.closing_text}
                      variables={menu.variables}
                    />
                  </div>
                  <div className="technical">
                    {ui("Session ended. Reset to start again.")}
                  </div>
                </>
              )}
            </>
          )}
          {state.status === "invalid" && menu.invalid_choice_text !== "" && (
            <div className="phone-invalid">
              <TemplateText
                text={menu.invalid_choice_text}
                variables={menu.variables}
              />
            </div>
          )}
          {state.status === "invalid" && (
            <div className="technical">
              {ui("Invalid input · Current node unchanged.")}
            </div>
          )}
          {state.status === "unsupported" && (
            <div className="technical warning">
              {ui(
                "Unsupported local navigation: the route is unverified or requires application actions or conditional data. No connector was called and no action result is invented. This is a simulator notice, not an upstream USSD response.",
              )}
            </div>
          )}
          {menu.on_session_end?.length || node?.on_end?.length ? (
            <div className="technical">
              {ui(
                "Completion hooks are configured but will not execute in this local simulator.",
              )}
            </div>
          ) : null}
        </div>
        <PhoneInput
          label={ui("USSD input")}
          sendLabel={ui(node ? "Send USSD input" : "Start preview")}
          mode={node ? "reply" : "call"}
          value={input}
          placeholder={node ? ui("Enter option") : ui("Preview keypad")}
          onChange={setInput}
          disabled={state.status === "terminal"}
          onSend={() => send(node ? input : "")}
        />
        {node && (
          <PhoneSessionActions
            ended={state.status === "terminal"}
            onCancel={() => {
              setState(idleSimulation);
              setInput("");
            }}
          />
        )}
        <PhoneDialPad
          disabled={state.status === "terminal"}
          onKey={(key) => setInput((current) => current + key)}
        />
      </PhoneChrome>
      {!phoneOnly && (
        <div className="simulator-location">
          {state.nodeId ? (
            <>
              <span className="dot green" /> {names[state.nodeId]}
            </>
          ) : (
            ui("Awaiting an empty input")
          )}
        </div>
      )}
    </section>
  );
}

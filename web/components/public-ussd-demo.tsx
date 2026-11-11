"use client";

import { Button } from "@fluentui/react-components";
import {
  Battery,
  Delete,
  Phone,
  PhoneOff,
  Signal,
  Smartphone,
  Wifi,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "../lib/i18n";
import styles from "./public-ussd-demo.module.css";

type Stage = "dial" | "menu" | "answer";
const demoCode = "*123#";
const keypad = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];
const keypadLetters = [
  "",
  "ABC",
  "DEF",
  "GHI",
  "JKL",
  "MNO",
  "PQRS",
  "TUV",
  "WXYZ",
  "",
  "+",
  "",
];

export default function PublicUssdDemo() {
  const { t } = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<Stage>("dial");
  const [pending, setPending] = useState<Stage | null>(null);
  const [input, setInput] = useState(demoCode);
  const [choice, setChoice] = useState("1");
  const [error, setError] = useState("");
  const [clock, setClock] = useState("");
  const answers: Record<string, string> = {
    "1": t(
      "Build workflows and test in a free Sandbox. No payment details required.",
    ),
    "2": t(
      "Test supported provider APIs with isolated Sandbox credentials and usage limits.",
    ),
    "3": t(
      "Agree your workspace plan. A Servinexa operator activates your qualified Production release.",
    ),
  };
  useEffect(() => {
    const surface = dialog.current;
    if (open && surface && !surface.open) surface.showModal();
    else if (!open && surface?.open) surface.close();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const format = new Intl.DateTimeFormat(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    let timer: number | undefined;
    const update = () => {
      window.clearTimeout(timer);
      setClock(format.format(new Date()));
      timer = window.setTimeout(update, 60000 - (Date.now() % 60000));
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [open]);
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => {
      setStage(pending);
      setPending(null);
      setInput("");
    }, 650);
    return () => window.clearTimeout(timer);
  }, [pending]);
  function reset() {
    setStage("dial");
    setPending(null);
    setInput(demoCode);
    setError("");
  }
  function send() {
    if (pending) return;
    setError("");
    if (stage === "dial") {
      if (input !== demoCode) return setError(t("Use the demo code *123#."));
      setPending("menu");
    } else if (stage === "menu") {
      if (!answers[input])
        return setError(t("Choose 1, 2 or 3, then press Send."));
      setChoice(input);
      setPending("answer");
    } else {
      if (input !== "0") return setError(t("Enter 0 to return to the menu."));
      setPending("menu");
    }
  }
  return (
    <>
      <Button
        ref={trigger}
        appearance="primary"
        icon={<Smartphone aria-hidden="true" size={18} />}
        onClick={() => setOpen(true)}
      >
        {t("Try USSD")}
      </Button>
      <dialog
        ref={dialog}
        className={styles.surface}
        aria-label={t("USSD phone demo")}
        onCancel={() => setOpen(false)}
        onClose={() => {
          setOpen(false);
          reset();
          trigger.current?.focus();
        }}
      >
        <Button
          className={styles.close}
          appearance="subtle"
          aria-label={t("Close phone demo")}
          icon={<X aria-hidden="true" />}
          onClick={() => setOpen(false)}
        />
        <div className={styles.phone}>
          <div className={styles.phoneTop} aria-hidden="true">
            <time className={styles.time} dateTime={clock || undefined}>
              {clock || "--:--"}
            </time>
            <span className={styles.island} />
            <span className={styles.statusIcons}>
              <Signal size={14} />
              <Wifi size={14} />
              <Battery size={18} />
            </span>
          </div>
          <div
            className={`${styles.screen} ${stage === "dial" && !pending ? styles.dialScreen : ""}`}
            role="status"
            aria-label={t("USSD demo screen")}
            aria-live="polite"
            tabIndex={0}
          >
            {pending ? (
              <p className={styles.connecting}>
                {t("Processing demo request…")}
              </p>
            ) : stage === "dial" ? (
              <span className={styles.appTitle}>{t("Phone")}</span>
            ) : stage === "menu" ? (
              <>
                <strong>{t("Welcome to Servinexa")}</strong>
                <ol className={styles.menu}>
                  <li>{t("Explore Sandbox")}</li>
                  <li>{t("Connect an API")}</li>
                  <li>{t("Go live")}</li>
                </ol>
              </>
            ) : (
              <>
                <p>{answers[choice]}</p>
                <p className={styles.backHint}>{t("0. Back to menu")}</p>
              </>
            )}
          </div>
          <div className={styles.inputRow}>
            <input
              aria-label={t("USSD input")}
              aria-describedby={error ? "ussd-demo-error" : undefined}
              aria-invalid={Boolean(error)}
              inputMode="tel"
              maxLength={stage === "dial" ? 8 : 1}
              disabled={pending !== null}
              value={input}
              placeholder={stage === "dial" ? demoCode : t("Enter a number")}
              onChange={(event) => {
                const next = event.target.value;
                if ((stage === "dial" ? /^[0-9*#]*$/ : /^[0-9]*$/).test(next))
                  setInput(next);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  send();
                }
              }}
            />
            <Button
              appearance="subtle"
              aria-label={t("Delete last digit")}
              disabled={pending !== null || !input}
              icon={<Delete aria-hidden="true" size={18} />}
              onClick={() => setInput((value) => value.slice(0, -1))}
            />
          </div>
          {error && (
            <p className={styles.error} id="ussd-demo-error" role="alert">
              {error}
            </p>
          )}
          <div
            className={styles.keypad}
            role="group"
            aria-label={t("Phone keypad")}
          >
            {keypad.map((key, index) => (
              <Button
                key={key}
                aria-label={key}
                appearance="subtle"
                disabled={pending !== null}
                onClick={() =>
                  setInput((value) =>
                    (value + key).slice(0, stage === "dial" ? 8 : 1),
                  )
                }
              >
                <span className={styles.key}>
                  <span>{key}</span>
                  <small aria-hidden="true">{keypadLetters[index]}</small>
                </span>
              </Button>
            ))}
          </div>
          <div className={styles.phoneActions}>
            <Button
              className={styles.call}
              appearance="primary"
              aria-label={t(stage === "dial" ? "Call" : "Send")}
              disabled={pending !== null}
              icon={<Phone aria-hidden="true" size={24} />}
              onClick={send}
            />
            <Button
              className={styles.end}
              appearance="subtle"
              aria-label={t("End")}
              disabled={stage === "dial" && !pending}
              icon={<PhoneOff aria-hidden="true" size={22} />}
              onClick={reset}
            />
          </div>
          <div className={styles.homeIndicator} aria-hidden="true" />
        </div>
      </dialog>
    </>
  );
}

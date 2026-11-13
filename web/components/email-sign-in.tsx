"use client";

import { useEffect, useId, useRef, useState } from "react";
import { LoaderCircle, Mail } from "lucide-react";
import { useLocale } from "../lib/i18n";
import { ssoEndpoint } from "../lib/sso";
import type { ControlWorkspace } from "../lib/control-workspace";
import { Button, Input, Label, MessageBar, Modal } from "./ui";

type Operation = "start" | "verify";
type Request = (
  operation: Operation,
  body: Record<string, string>,
) => Promise<unknown>;
type Challenge = { id: string; expiresAt: number; retryAt: number };

async function requestCode(
  operation: Operation,
  body: Record<string, string>,
): Promise<unknown> {
  const response = await fetch(ssoEndpoint() + "/email/" + operation, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error("Email authentication was rejected.");
  return response.json();
}

export function EmailSignIn({
  intent,
  disabled = false,
  request = requestCode,
  onComplete,
  onBusyChange,
}: {
  intent: "login" | "signup" | "link";
  disabled?: boolean;
  request?: Request;
  onComplete: (token?: string) => Promise<void> | void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { t, language } = useLocale();
  const id = useId();
  const fieldset = useRef<HTMLFieldSetElement>(null);
  const mounted = useRef(true);
  const [open, setOpen] = useState(intent === "link");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (open) fieldset.current?.querySelector("input")?.focus();
  }, [open, challenge?.id]);
  useEffect(() => {
    if (!challenge) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [challenge]);
  const pending = working || disabled;
  const expired = challenge !== null && now >= challenge.expiresAt;
  const retryIn = challenge
    ? Math.max(0, Math.ceil((challenge.retryAt - now) / 1000))
    : 0;
  async function submit(operation: Operation) {
    if (pending) return;
    if (operation === "start") {
      if (challenge && retryIn > 0) return;
      const input = fieldset.current?.querySelector("input");
      if (!challenge && !input?.checkValidity()) {
        input?.reportValidity();
        return;
      }
    }
    if (
      operation === "verify" &&
      (!challenge || expired || !/^\d{8}$/.test(code))
    )
      return;
    setWorking(true);
    onBusyChange?.(true);
    setError("");
    try {
      const result = await request(
        operation,
        operation === "start"
          ? {
              email: email.trim().toLowerCase(),
              language,
              ...(intent !== "link" ? { intent } : {}),
            }
          : { challenge_id: challenge!.id, code },
      );
      if (!mounted.current) return;
      if (!result || typeof result !== "object")
        throw new Error("Invalid response.");
      if (operation === "start") {
        const value = result as Record<string, unknown>;
        if (
          typeof value.challenge_id !== "string" ||
          !/^[A-Za-z0-9_-]{32,128}$/.test(value.challenge_id) ||
          !Number.isInteger(value.expires_in) ||
          Number(value.expires_in) < 1 ||
          Number(value.expires_in) > 600 ||
          !Number.isInteger(value.retry_after) ||
          Number(value.retry_after) < 1 ||
          Number(value.retry_after) > 3600
        )
          throw new Error("Invalid challenge.");
        const time = Date.now();
        setNow(time);
        setCode("");
        setChallenge({
          id: value.challenge_id,
          expiresAt: time + Number(value.expires_in) * 1000,
          retryAt: time + Number(value.retry_after) * 1000,
        });
      } else if (intent === "link") {
        if ((result as Record<string, unknown>).linked !== true)
          throw new Error("Email link was rejected.");
        await onComplete();
      } else {
        const token = (result as Record<string, unknown>).token;
        if (
          typeof token !== "string" ||
          !/^svx_email_session_[A-Za-z0-9_-]{43}$/.test(token)
        )
          throw new Error("Invalid session.");
        await onComplete(token);
      }
    } catch {
      if (mounted.current)
        setError(
          t(
            operation === "start"
              ? "The code could not be sent. Check the email address, wait a minute and try again."
              : "The code could not be verified. Check it or request a new one.",
          ),
        );
    } finally {
      if (mounted.current) setWorking(false);
      onBusyChange?.(false);
    }
  }
  if (!open)
    return (
      <Button
        type="button"
        className="full email-sign-in-button"
        icon={<Mail />}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        {t("Continue with email")}
      </Button>
    );
  return (
    <fieldset
      ref={fieldset}
      className="email-sign-in"
      disabled={pending}
      aria-busy={working}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          void submit(challenge ? "verify" : "start");
        }
      }}
    >
      <legend className="sr-only">{t("Continue with email")}</legend>
      {challenge ? (
        <>
          <p id={`${id}-help`} role="status">
            {t(
              "If this address is eligible, an 8-digit code will arrive at {0}. It expires in 10 minutes.",
              { 0: email.trim() },
            )}
          </p>
          <Label htmlFor={`${id}-code`}>{t("Verification code")}</Label>
          <Input
            id={`${id}-code`}
            aria-describedby={`${id}-help`}
            value={code}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{8}"
            maxLength={8}
            required
            onChange={(event) =>
              setCode(event.target.value.replace(/\D/g, "").slice(0, 8))
            }
          />
          {expired && (
            <MessageBar role="status">
              {t("This code has expired. Request a new code.")}
            </MessageBar>
          )}
          <Button
            type="button"
            className="primary full"
            disabled={pending || expired || !/^\d{8}$/.test(code)}
            icon={working ? <LoaderCircle className="spin" /> : <Mail />}
            onClick={() => void submit("verify")}
          >
            {t(
              intent === "link"
                ? "Enable email sign-in"
                : "Verify and continue",
            )}
          </Button>
          <div className="email-code-actions">
            <Button
              type="button"
              disabled={pending || retryIn > 0}
              onClick={() => void submit("start")}
            >
              {retryIn
                ? t("Resend in {0}s", { 0: retryIn })
                : t("Send a new code")}
            </Button>
            <Button
              type="button"
              disabled={pending}
              onClick={() => {
                setChallenge(null);
                setCode("");
                setError("");
              }}
            >
              {t("Change email")}
            </Button>
          </div>
        </>
      ) : (
        <>
          <Label htmlFor={`${id}-email`}>{t("Email address")}</Label>
          <Input
            id={`${id}-email`}
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={254}
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <Button
            type="button"
            className="primary full"
            disabled={pending || !email.trim()}
            icon={working ? <LoaderCircle className="spin" /> : <Mail />}
            onClick={() => void submit("start")}
          >
            {t("Send verification code")}
          </Button>
        </>
      )}
      {error && <MessageBar role="alert">{error}</MessageBar>}
    </fieldset>
  );
}

export function EmailSignInSetup({ client }: { client: ControlWorkspace }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const [linked, setLinked] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button type="button" icon={<Mail />} onClick={() => setOpen(true)}>
        {t("Email sign-in")}
      </Button>
      {open && (
        <Modal
          busy={busy}
          title={t("Email sign-in")}
          onClose={() => {
            if (!busy) setOpen(false);
          }}
        >
          {linked ? (
            <MessageBar role="status">
              {t(
                "Email sign-in is enabled for your existing account and workspace.",
              )}
            </MessageBar>
          ) : (
            <>
              <p>
                {t(
                  "Enter the email address already registered on your account. This enables email sign-in without creating another workspace.",
                )}
              </p>
              <EmailSignIn
                intent="link"
                request={(operation, body) =>
                  client.emailAuthentication(operation, body)
                }
                onBusyChange={setBusy}
                onComplete={() => setLinked(true)}
              />
            </>
          )}
        </Modal>
      )}
    </>
  );
}

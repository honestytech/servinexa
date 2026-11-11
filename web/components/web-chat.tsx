"use client";

import { useEffect, useId, useMemo, useState } from "react";
import {
  Check,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  Send,
  X,
} from "lucide-react";
import type {
  ChannelConversation,
  ChannelInput,
  ChannelLocale,
} from "@servinexa/contracts";
import { Button, Input, Label, Select } from "./ui";

export interface WebChatTransport {
  start(
    binding: string,
    clientId: string,
    locale: ChannelLocale,
  ): Promise<ChannelConversation>;
  get(id: string): Promise<ChannelConversation>;
  send(
    id: string,
    messageId: string,
    sequence: number,
    input: ChannelInput,
  ): Promise<ChannelConversation>;
}
const messages = {
  en: {
    title: "Web Chat",
    language: "Chat language",
    start: "Start chat",
    reconnect: "Reconnect chat",
    input: "Chat input",
    send: "Send chat input",
    confirm: "Confirm",
    decline: "Decline",
    retry: "Retry chat request",
    error: "The request failed. Retry the same request or reconnect.",
    invalid: "Invalid input. Please try again.",
    pending: "Processing. Unknown outcomes are not automatically retried.",
    complete: "Conversation complete",
    again: "New conversation",
    empty: "Start a conversation with this published experience.",
  },
  fr: {
    title: "Discussion Web",
    language: "Langue de discussion",
    start: "Démarrer la discussion",
    reconnect: "Reconnecter la discussion",
    input: "Saisie de discussion",
    send: "Envoyer la saisie",
    confirm: "Confirmer",
    decline: "Refuser",
    retry: "Réessayer la demande",
    error:
      "La demande a échoué. Réessayez la même demande ou reconnectez-vous.",
    invalid: "Saisie invalide. Veuillez réessayer.",
    pending:
      "Traitement en cours. Les résultats inconnus ne sont pas relancés automatiquement.",
    complete: "Discussion terminée",
    again: "Nouvelle discussion",
    empty: "Démarrez une discussion avec cette expérience publiée.",
  },
};
type Request = {
  id: string;
  messageId: string;
  sequence: number;
  input: ChannelInput;
};
export default function WebChat({
  bindingId,
  transport,
  initialLocale = "en",
  storageKey,
}: {
  bindingId: string;
  transport: WebChatTransport;
  initialLocale?: ChannelLocale;
  storageKey?: string;
}) {
  const id = useId();
  const [locale, setLocale] = useState(initialLocale),
    [view, setView] = useState<ChannelConversation | null>(null);
  const [text, setText] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  const [pending, setPending] = useState<Request | null>(null),
    [clientId, setClientId] = useState(() => crypto.randomUUID());
  const [history, setHistory] = useState<ChannelConversation[]>([]);
  const t = messages[locale];
  const key = useMemo(
    () => (storageKey ? storageKey + ":" + bindingId : null),
    [storageKey, bindingId],
  );
  function accept(next: ChannelConversation) {
    setView(next);
    setLocale(next.interaction.locale);
    setText("");
    setPending(null);
    setHistory((old) => [
      ...old.filter((item) => item.sequence !== next.sequence),
      next,
    ]);
    if (key) sessionStorage.setItem(key, next.id);
  }
  useEffect(() => {
    let active = true;
    const conversation = key ? sessionStorage.getItem(key) : null;
    if (conversation) {
      setBusy(true);
      void transport
        .get(conversation)
        .then((next) => {
          if (active) {
            setView(next);
            setLocale(next.interaction.locale);
            setHistory([next]);
          }
        })
        .catch(() => {
          if (active) setError(true);
        })
        .finally(() => {
          if (active) setBusy(false);
        });
    }
    return () => {
      active = false;
    };
  }, [key, transport]);
  async function run(work: () => Promise<ChannelConversation>) {
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      accept(await work());
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  function send(input: ChannelInput) {
    if (!view || busy || pending) return;
    const request = {
      id: view.id,
      messageId: crypto.randomUUID(),
      sequence: view.sequence + 1,
      input,
    };
    setPending(request);
    void run(() =>
      transport.send(
        request.id,
        request.messageId,
        request.sequence,
        request.input,
      ),
    );
  }
  const interaction = view?.interaction;
  return (
    <section className="web-chat" aria-labelledby={id + "-title"} lang={locale}>
      <h2 id={id + "-title"}>{t.title}</h2>
      {!view && (
        <>
          <Label htmlFor={id + "-locale"}>{t.language}</Label>
          <Select
            id={id + "-locale"}
            value={locale}
            disabled={busy}
            onChange={(event) => setLocale(event.target.value as ChannelLocale)}
          >
            <option value="en">English</option>
            <option value="fr">Français</option>
          </Select>
          <p>{t.empty}</p>
          <Button
            icon={<MessageCircle />}
            disabled={busy}
            onClick={() =>
              void run(() => transport.start(bindingId, clientId, locale))
            }
          >
            {t.start}
          </Button>
        </>
      )}
      {error && <p role="alert">{t.error}</p>}
      {pending && error && (
        <Button
          icon={<RefreshCw />}
          disabled={busy}
          onClick={() =>
            void run(() =>
              transport.send(
                pending.id,
                pending.messageId,
                pending.sequence,
                pending.input,
              ),
            )
          }
        >
          {t.retry}
        </Button>
      )}
      <div
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
        aria-label={t.title + " messages"}
      >
        {history.map((item) => (
          <article key={item.sequence}>
            <p>{item.interaction.message}</p>
            {item.invalid && <p>{t.invalid}</p>}
            {item.interaction.data && (
              <dl>
                {Object.entries(item.interaction.data).map(([name, value]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </article>
        ))}
      </div>
      {interaction?.type === "menu" && (
        <div className="button-row">
          {interaction.choices?.map((choice) => (
            <Button
              key={choice.id}
              disabled={busy || !!pending || !choice.enabled}
              onClick={() => send({ type: "selection", choice_id: choice.id })}
            >
              {choice.label}
            </Button>
          ))}
        </div>
      )}
      {interaction?.type === "collect" && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            send({ type: "text", text });
          }}
        >
          <Label htmlFor={id + "-input"}>{t.input}</Label>
          <Input
            id={id + "-input"}
            value={text}
            disabled={busy || !!pending}
            type={
              interaction.input_purpose === "otp"
                ? "password"
                : interaction.input_purpose === "phone_number"
                  ? "tel"
                  : "text"
            }
            autoComplete={
              interaction.input_purpose === "otp"
                ? "one-time-code"
                : interaction.input_purpose === "phone_number"
                  ? "tel"
                  : "off"
            }
            inputMode={
              interaction.input_purpose === "phone_number"
                ? "tel"
                : ["integer", "number"].includes(interaction.input_type ?? "")
                  ? "decimal"
                  : "text"
            }
            onChange={(event) => setText(event.target.value)}
          />
          <Button icon={<Send />} type="submit" disabled={busy || !!pending}>
            {t.send}
          </Button>
        </form>
      )}
      {interaction?.type === "confirmation" && (
        <div className="button-row">
          <Button
            icon={<Check />}
            disabled={busy || !!pending}
            onClick={() => send({ type: "confirmation", confirmed: true })}
          >
            {t.confirm}
          </Button>
          <Button
            icon={<X />}
            className="secondary"
            disabled={busy || !!pending}
            onClick={() => send({ type: "confirmation", confirmed: false })}
          >
            {t.decline}
          </Button>
        </div>
      )}
      {interaction?.type === "pending" && <p>{t.pending}</p>}
      {interaction?.type === "end" && (
        <>
          <p>{t.complete}</p>
          <Button
            icon={<RotateCcw />}
            disabled={busy}
            onClick={() => {
              if (key) sessionStorage.removeItem(key);
              setView(null);
              setHistory([]);
              setPending(null);
              setError(false);
              setClientId(crypto.randomUUID());
            }}
          >
            {t.again}
          </Button>
        </>
      )}
      {view && (
        <Button
          icon={<RefreshCw />}
          disabled={busy}
          onClick={() =>
            void run(() =>
              pending
                ? transport.send(
                    pending.id,
                    pending.messageId,
                    pending.sequence,
                    pending.input,
                  )
                : transport.get(view.id),
            )
          }
        >
          {t.reconnect}
        </Button>
      )}
    </section>
  );
}

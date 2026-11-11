"use client";

import { useState } from "react";
import type { ControlClient } from "@servinexa/api-client";
import type { PhoneVerificationTest } from "@servinexa/contracts";
import { Button, Input, Label, MessageBar } from "./ui";
import { useLocale } from "../lib/i18n";

export default function PhoneVerificationTestPanel({
  client,
  path,
}: {
  client: ControlClient;
  path: string;
}) {
  const fr = useLocale().language === "fr";
  const [id, setId] = useState(() => crypto.randomUUID().replaceAll("-", ""));
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [consent, setConsent] = useState(false);
  const [result, setResult] = useState<PhoneVerificationTest>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (command: object) => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      setResult(
        await client.request<PhoneVerificationTest>(
          path + "/tests/" + id,
          command,
        ),
      );
      setPhone("");
    } catch {
      setFailed(true);
    } finally {
      setCode("");
      setBusy(false);
    }
  };
  const messages = {
    invalid: fr ? "Numéro ou code incorrect." : "Invalid phone number or code.",
    unavailable: fr
      ? "Envoi ou vérification impossible. Vérifiez votre configuration Twilio."
      : "Could not send or verify. Check your Twilio configuration.",
    limited: fr
      ? "Limite atteinte. Attendez avant de réessayer ; renvoi après 60 secondes."
      : "Limit reached. Wait before retrying; resends have a 60-second cooldown.",
    expired: fr
      ? "Test expiré. Commencez un nouveau test."
      : "Test expired. Start a new test.",
  };
  return (
    <div className="stack">
      <h4>{fr ? "Tester un vrai SMS" : "Test a real SMS"}</h4>
      <p className="muted small">
        {fr
          ? "Utilise vos identifiants enregistrés et peut être facturé par Twilio. Ne soumet aucune demande au service client et n’authentifie aucune conversation."
          : "Uses your saved credentials and may incur Twilio charges. Does not submit a customer-service request or authenticate any conversation."}
      </p>
      {failed && (
        <MessageBar role="status">
          {fr
            ? "Test indisponible. Réessayez sans changer de test pour éviter un double envoi."
            : "Test unavailable. Retry the same test to avoid a duplicate SMS."}
        </MessageBar>
      )}
      {result?.error && (
        <MessageBar role="status">{messages[result.error]}</MessageBar>
      )}
      {result?.status === "approved" && (
        <MessageBar role="status">
          {fr
            ? "Numéro vérifié par Twilio pour ce test uniquement."
            : "Phone verified by Twilio for this test only."}
        </MessageBar>
      )}
      <fieldset disabled={busy}>
        {!result && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (consent)
                void run({ operation: "send", phone, consent: true });
            }}
          >
            <Label>
              {fr ? "Numéro de téléphone de test" : "Test phone number"}
              <Input
                type="tel"
                autoComplete="tel"
                inputMode="tel"
                required
                pattern="\+[1-9][0-9]{7,14}"
                maxLength={16}
                placeholder="+243…"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            </Label>
            <Label>
              <Input
                type="checkbox"
                required
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
              />
              {fr
                ? "Je suis autorisé à vérifier ce numéro et j’accepte les frais SMS Twilio."
                : "I am authorized to verify this number and accept Twilio SMS charges."}
            </Label>
            <Button type="submit" disabled={!consent}>
              {fr ? "Envoyer un SMS de test" : "Send test SMS"}
            </Button>
          </form>
        )}
        {result?.status === "code" && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void run({ operation: "check", code });
            }}
          >
            <Label>
              {fr ? "Code SMS de test" : "Test SMS code"}
              <Input
                type="password"
                autoComplete="one-time-code"
                inputMode="numeric"
                required
                pattern="[0-9]{4,10}"
                maxLength={10}
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
            </Label>
            <Button type="submit">
              {fr ? "Vérifier le code" : "Verify code"}
            </Button>
            <Button
              type="button"
              onClick={() => void run({ operation: "resend", consent: true })}
            >
              {fr ? "Renvoyer (délai de 60 s)" : "Resend (60s cooldown)"}
            </Button>
            <Button
              type="button"
              onClick={() => void run({ operation: "cancel" })}
            >
              {fr ? "Annuler le test" : "Cancel test"}
            </Button>
          </form>
        )}
        {result && (
          <Button
            type="button"
            onClick={() => {
              setId(crypto.randomUUID().replaceAll("-", ""));
              setPhone("");
              setCode("");
              setConsent(false);
              setFailed(false);
              setResult(undefined);
            }}
          >
            {fr ? "Nouveau test" : "New test"}
          </Button>
        )}
      </fieldset>
    </div>
  );
}

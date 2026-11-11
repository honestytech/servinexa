"use client";

import { useEffect, useRef, useState } from "react";
import type { ControlClient } from "@servinexa/api-client";
import type { PhoneVerificationSettings } from "@servinexa/contracts";
import { Button, Input, Label, MessageBar } from "./ui";
import { useLocale } from "../lib/i18n";
import PhoneVerificationTestPanel from "./phone-verification-test";

export default function PhoneVerificationSettingsPanel({
  client,
  appId,
  editable,
}: {
  client: ControlClient;
  appId: string;
  editable: boolean;
}) {
  const { language } = useLocale();
  const fr = language === "fr";
  const [settings, setSettings] = useState<PhoneVerificationSettings>();
  const [account, setAccount] = useState("");
  const [service, setService] = useState("");
  const [token, setToken] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const path = `/connect/apps/${appId}/phone-verification`;
  useEffect(() => {
    let active = true;
    generation.current++;
    setSettings(undefined);
    setBusy(false);
    setAccount("");
    setService("");
    setToken("");
    setNotice("");
    setEnabled(false);
    void client.request<PhoneVerificationSettings>(path).then(
      (next) => {
        if (!active) return;
        setSettings(next);
        setAccount(next.account_sid);
        setService(next.service_sid);
        setEnabled(next.enabled);
      },
      () => {
        if (active)
          setNotice(
            fr ? "Configuration indisponible." : "Configuration unavailable.",
          );
      },
    );
    return () => {
      active = false;
      generation.current++;
    };
  }, [client, path]);
  return (
    <details className="canvas-options-section">
      <summary>
        {fr
          ? "Vérification du téléphone · Twilio"
          : "Phone verification · Twilio"}
      </summary>
      <p className="muted small">
        {fr
          ? "Vérification SMS implicite juste avant l’appel du service client. USSD authentifié et WhatsApp avec numéro vérifié sont exemptés. Les simulations n’envoient pas de SMS."
          : "Implicit SMS verification immediately before the customer-service call. Trusted USSD and phone-verified WhatsApp are exempt. Simulations do not send SMS."}
      </p>
      {notice && <MessageBar role="status">{notice}</MessageBar>}
      {settings && !settings.available && (
        <p className="muted small">
          {fr
            ? "Twilio Verify n’est pas activé sur ce déploiement."
            : "Twilio Verify is not enabled on this deployment."}
        </p>
      )}
      {settings?.available && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (busy) return;
            const current = generation.current;
            setBusy(true);
            setNotice("");
            void client
              .request<PhoneVerificationSettings>(
                path,
                {
                  revision: settings.revision,
                  enabled,
                  account_sid: account,
                  service_sid: service,
                  ...(token ? { auth_token: token } : {}),
                },
                "PUT",
              )
              .then(
                (next) => {
                  if (current !== generation.current) return;
                  setSettings(next);
                  setNotice(
                    fr ? "Configuration enregistrée." : "Configuration saved.",
                  );
                },
                () => {
                  if (current === generation.current)
                    setNotice(
                      fr
                        ? "Enregistrement impossible. Actualisez avant de réessayer."
                        : "Could not save. Refresh before retrying.",
                    );
                },
              )
              .finally(() => {
                if (current === generation.current) {
                  setToken("");
                  setBusy(false);
                }
              });
          }}
        >
          <fieldset disabled={!editable || busy}>
            <Label>
              <Input
                type="checkbox"
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              {fr
                ? "Activer mon service Twilio Verify"
                : "Enable my Twilio Verify service"}
            </Label>
            <Label>
              Account SID
              <Input
                aria-label="Twilio Account SID"
                required
                pattern="AC[a-fA-F0-9]{32}"
                maxLength={34}
                value={account}
                onChange={(event) => setAccount(event.target.value)}
              />
            </Label>
            <Label>
              Verify Service SID
              <Input
                aria-label="Twilio Verify Service SID"
                required
                pattern="VA[a-fA-F0-9]{32}"
                maxLength={34}
                value={service}
                onChange={(event) => setService(event.target.value)}
              />
            </Label>
            <Label>
              Auth Token
              <Input
                aria-label="Twilio Auth Token"
                type="password"
                autoComplete="new-password"
                pattern="[a-fA-F0-9]{32}"
                maxLength={32}
                required={!settings.credential_configured}
                value={token}
                onChange={(event) => setToken(event.target.value)}
              />
            </Label>
            <p className="muted small">
              {fr
                ? "Secret chiffré, jamais renvoyé. Laissez vide pour conserver le secret enregistré. Les frais Twilio sont facturés sur votre compte."
                : "Encrypted and never returned. Leave blank to retain the saved token. Twilio charges apply to your account."}
            </p>
            <Button type="submit">
              {fr ? "Enregistrer Twilio Verify" : "Save Twilio Verify"}
            </Button>
          </fieldset>
        </form>
      )}
      {editable &&
        settings?.available &&
        settings.enabled &&
        settings.credential_configured && (
          <PhoneVerificationTestPanel
            key={appId + ":" + settings.revision}
            client={client}
            path={path}
          />
        )}
    </details>
  );
}

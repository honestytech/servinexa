"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Card,
  Field,
  Input,
  MessageBar,
  MessageBarBody,
  Spinner,
} from "@fluentui/react-components";
import OperatorHeader from "../../components/operator-header";
import { Badge } from "../../../web/components/ui";
import { useLocale } from "../../../web/lib/i18n";
import WhatsAppReviewScreen from "../../components/whatsapp-review";
import { metaReviewApi } from "../../lib/meta-review-api";
import styles from "./reviewer.module.css";

interface Session {
  authenticated: true;
  sandbox: {
    label: string;
    descriptor: { synthetic: true; read_only: true; record: string };
  };
}
export default function MetaReviewPage() {
  const { language } = useLocale();
  const text = (en: string, fr: string) => (language === "fr" ? fr : en);
  const [session, setSession] = useState<Session | null>(null);
  const [username, setUsername] = useState(""),
    [password, setPassword] = useState("");
  const [busy, setBusy] = useState(true),
    [error, setError] = useState<"login" | "logout" | null>(null);
  const epoch = useRef(0);
  const loginInput = useRef<HTMLInputElement>(null);
  const reset = useCallback(() => {
    epoch.current++;
    setSession(null);
    setUsername("");
    setPassword("");
  }, []);
  const api = useMemo(() => metaReviewApi(reset), [reset]);
  useEffect(() => {
    let active = true;
    const version = epoch.current;
    void api
      .request<Session>("/meta-review/session")
      .then((result) => {
        if (active && version === epoch.current) setSession(result);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [api]);
  useEffect(() => {
    if (!session && !busy) loginInput.current?.focus();
  }, [session, busy]);
  async function login(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.request("/meta-review/login", { username, password });
      setPassword("");
      setUsername("");
      setSession(await api.request<Session>("/meta-review/session"));
    } catch {
      setPassword("");
      setError("login");
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    if (busy) return;
    setBusy(true);
    setError(null);
    reset();
    try {
      await api.request("/meta-review/logout", {});
    } catch {
      setError("logout");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="operator-page">
      <OperatorHeader
        context={text("Dedicated reviewer", "Examinateur dédié")}
      />
      <main id="main-content" className={styles.page} tabIndex={-1}>
        <header className={styles.header}>
          <h1>
            {text(
              "Meta App Review · Dedicated reviewer",
              "Examen de l’application Meta · Examinateur dédié",
            )}
          </h1>
        </header>
        {busy && <Spinner label={text("Processing…", "Traitement…")} />}
        {error && (
          <MessageBar intent="error">
            <MessageBarBody>
              {error === "login"
                ? text(
                    "Login unavailable. Check the dedicated reviewer credentials or try again later.",
                    "Connexion indisponible. Vérifiez les identifiants dédiés ou réessayez plus tard.",
                  )
                : text(
                    "Server logout could not be verified. Local review state was cleared; do not reuse this browser until the owner revokes the session.",
                    "La déconnexion serveur n’a pas pu être vérifiée. L’état local a été effacé ; n’utilisez plus ce navigateur avant la révocation par le propriétaire.",
                  )}
            </MessageBarBody>
          </MessageBar>
        )}
        {!session ? (
          <Card className={styles.login}>
            <Badge color="warning" shape="rounded" className={styles.chip}>
              {text(
                "Synthetic review sandbox",
                "Bac à sable d’examen synthétique",
              )}
            </Badge>
            <h2>
              {text(
                "Dedicated reviewer login",
                "Connexion dédiée à l’examinateur",
              )}
            </h2>
            <p>
              {text(
                "Use the reviewer username and password supplied securely by the owner. This login needs no Google account or owner verification code and grants no customer or general Operator permissions.",
                "Utilisez le nom d’utilisateur et le mot de passe fournis de manière sécurisée par le propriétaire. Aucun compte Google ni code de vérification du propriétaire n’est requis. Aucun droit client ou Opérateur général n’est accordé.",
              )}
            </p>
            <form onSubmit={login} className={styles.form}>
              <Field
                label={text(
                  "Reviewer username",
                  "Nom d’utilisateur de l’examinateur",
                )}
                required
              >
                <Input
                  ref={loginInput}
                  autoComplete="username"
                  value={username}
                  maxLength={39}
                  disabled={busy}
                  onChange={(_, data) => setUsername(data.value)}
                />
              </Field>
              <Field
                label={text(
                  "Reviewer password",
                  "Mot de passe de l’examinateur",
                )}
                required
              >
                <Input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  maxLength={256}
                  disabled={busy}
                  onChange={(_, data) => setPassword(data.value)}
                />
              </Field>
              <Button
                type="submit"
                appearance="primary"
                disabled={busy || !username || !password}
              >
                {text(
                  "Sign in to review sandbox",
                  "Se connecter au bac à sable d’examen",
                )}
              </Button>
            </form>
          </Card>
        ) : (
          <>
            <section aria-labelledby="review-sandbox-title">
              <h2 id="review-sandbox-title">
                {text(
                  "Synthetic Meta review sandbox",
                  "Bac à sable synthétique pour l’examen Meta",
                )}
              </h2>
              <p>
                {text(
                  "Read-only synthetic test record",
                  "Donnée de test synthétique en lecture seule",
                )}
                : {session.sandbox.descriptor.record}
              </p>
              <Button disabled={busy} onClick={() => void logout()}>
                {text(
                  "Sign out of review sandbox",
                  "Se déconnecter du bac à sable d’examen",
                )}
              </Button>
            </section>
            <WhatsAppReviewScreen
              api={api}
              root="/meta-review"
              context="meta-review"
            />
          </>
        )}
      </main>
    </div>
  );
}

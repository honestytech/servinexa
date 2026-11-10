"use client";

import { useEffect, useState } from "react";
import type { ControlClient } from "@servinexa/api-client";
import type { SandboxUsage } from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { sandboxUsageChanged } from "../lib/sandbox-usage-events";
import { Button, Card } from "./ui";
import styles from "./commercial.module.css";

export default function SandboxUsageView({
  client,
}: {
  client: Pick<ControlClient, "sandboxUsage">;
}) {
  const { t, number, date } = useLocale();
  const [revision, refresh] = useState(0);
  const [state, setState] = useState<{
    client: typeof client;
    revision: number;
    value?: SandboxUsage | null;
    error?: boolean;
  }>();
  const current =
    state?.client === client && state.revision === revision ? state : undefined;
  useEffect(() => {
    const changed = (event: Event) => {
      if ((event as CustomEvent).detail === client)
        refresh((value) => value + 1);
    };
    window.addEventListener(sandboxUsageChanged, changed);
    return () => window.removeEventListener(sandboxUsageChanged, changed);
  }, [client]);
  useEffect(() => {
    let active = true;
    void client.sandboxUsage().then(
      (value) => {
        if (active) setState({ client, revision, value });
      },
      () => {
        if (active) setState({ client, revision, error: true });
      },
    );
    return () => {
      active = false;
    };
  }, [client, revision]);
  const usage = current?.value;
  return (
    <Card
      as="section"
      className={`card ${styles.view}`}
      aria-label={t("Sandbox usage & limits")}
    >
      <div className="card-heading">
        <h2>{t("Sandbox usage & limits")}</h2>
        <Button
          className="secondary"
          onClick={() => refresh((value) => value + 1)}
        >
          {t("Refresh Sandbox usage")}
        </Button>
      </div>
      <p>
        {t(
          "Workspace-wide testing quotas, separate from subscription charges and AI credits. The server checks every admission; these counters do not grant capacity.",
        )}
      </p>
      {!current && <p role="status">{t("Loading Sandbox usage…")}</p>}
      {current?.error && (
        <p role="alert">
          {t(
            "Sandbox usage is unavailable. Refresh to retry; server limits still apply.",
          )}
        </p>
      )}
      {current && !current.error && !usage?.limits && (
        <p role="status">
          {t(
            "No Sandbox limits are configured in this environment. No quota counters are displayed.",
          )}
        </p>
      )}
      {usage?.limits && (
        <>
          <dl className={styles.facts}>
            <div>
              <dt>{t("Sandbox apps, including archived")}</dt>
              <dd>
                {number(usage.applications)} /{" "}
                {number(usage.limits.applications)}
              </dd>
            </div>
            <div>
              <dt>{t("Preview starts today")}</dt>
              <dd>
                {number(usage.preview_starts)} /{" "}
                {number(usage.limits.preview_starts_per_day)}
              </dd>
            </div>
            <div>
              <dt>{t("Admitted preview mutations this minute")}</dt>
              <dd>
                {number(usage.preview_requests)} /{" "}
                {number(usage.limits.preview_requests_per_minute)}
              </dd>
            </div>
            <div>
              <dt>{t("Authoring metadata storage (bytes)")}</dt>
              <dd>
                {number(usage.storage_bytes)} /{" "}
                {number(usage.limits.storage_bytes)}
              </dd>
            </div>
            <div>
              <dt>{t("Unpublished drafts allowed per app")}</dt>
              <dd>{number(usage.limits.drafts_per_application)}</dd>
            </div>
            <div>
              <dt>{t("Daily preview allowance resets")}</dt>
              <dd>{date(usage.day_resets_at)}</dd>
            </div>
            <div>
              <dt>{t("Preview request allowance resets")}</dt>
              <dd>{date(usage.minute_resets_at)}</dd>
            </div>
          </dl>
          <p>
            {t(
              "Storage covers authoring metadata, not all Runtime journals or customer data. Archiving an app does not free an app slot. Reuse an existing app, remove unused unpublished drafts, or request a reviewed increase.",
            )}
          </p>
          <p>
            {t(
              "At the daily limit, wait until the displayed reset before starting another preview. Admitted previews can continue; minute throttling still applies. Your unsaved canvas is not discarded.",
            )}
          </p>
        </>
      )}
    </Card>
  );
}

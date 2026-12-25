"use client";

import type { ReactNode } from "react";
import { ArrowRight, Check, CircleHelp } from "lucide-react";
import { useLocale } from "../lib/i18n";
import type { Audit, MenuConfig, Overview } from "../lib/menu";
import { Button } from "./ui";

/** Plain-language label for an audit action such as "draft.saved". */
export function auditActionLabel(action: string) {
  const known: Record<string, string> = {
    "draft.saved": "Draft saved",
    "draft.deleted": "Draft deleted",
    "application.created": "App created",
    "application.updated": "App updated",
    "version.published": "Version published",
    "menu.published": "Version published",
    "version.restored": "Version restored",
    "draft.published": "Draft published",
    "application.promoted": "App promoted",
    "simulation.requested": "Simulation requested",
    "simulation.created": "Simulation created",
    "profile.updated": "Profile updated",
    "integration.configured": "Integration configured",
    "onboarding.submitted": "Onboarding submitted",
    "member.invited": "Member invited",
    "member.removed": "Member removed",
    "member.role_changed": "Member role changed",
    "website_chat.configured": "Website chat configured",
    "phone_verification.configured": "Phone verification configured",
  };
  if (known[action]) return known[action];
  const words = action.replace(/[._]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export default function WorkspaceOverview({
  canonical,
  overview,
  menu,
  variableCount,
  baseVersion,
  issues,
  audit,
  loadState,
  auditState,
  onOpenStudio,
  onOpenHistory,
}: {
  canonical: boolean;
  overview: Overview | null;
  menu: MenuConfig;
  variableCount: number;
  baseVersion: number;
  issues: string[];
  audit: Audit[] | null;
  loadState: ReactNode;
  auditState: ReactNode;
  onOpenStudio: () => void;
  onOpenHistory: () => void;
}) {
  const { t: ui, number: uiNumber, date: uiDate } = useLocale();
  const unconfigured =
    canonical && overview?.ussd_configured === false
      ? ui("USSD is not configured")
      : undefined;
  const steps = Object.entries(menu.nodes);
  const choiceInputs = (node: MenuConfig["nodes"][string]) =>
    node.choices
      .filter((choice) => choice.enabled)
      .map((choice) => choice.input)
      .join(" ");
  const showChoices = steps.some(([, node]) => choiceInputs(node));
  const metrics: Array<{
    label: string;
    value: number | undefined;
    note?: string;
    scope?: string;
    tone?: "brand" | "ok" | "warn";
    format?: (value: number) => string;
  }> = [
    {
      label: canonical ? "Local USSD requests" : "Total requests",
      value: overview?.requests_total,
      note: unconfigured,
      scope: canonical ? "Selected app only" : "Current worker · all apps",
    },
    {
      label: canonical ? "USSD sessions" : "Active sessions",
      value: canonical ? overview?.sessions_total : overview?.active_sessions,
      note: unconfigured,
      scope: "Selected app only",
    },
    {
      label: "Total errors",
      value: overview?.errors_total,
      tone: overview?.errors_total ? "warn" : undefined,
      scope: "Current worker · all apps",
    },
    {
      label: "Published version",
      value: overview?.published_version,
      tone: "brand",
      scope: "Selected app only",
    },
    { label: "Steps", value: steps.length },
    {
      label: "Checks",
      value: issues.length,
      tone: issues.length ? "warn" : "ok",
      format: (value) => (value ? ui("{0} to fix", { 0: value }) : ui("Pass")),
    },
  ];
  return (
    <div className="console-overview">
      {loadState}
      <section
        className="console-metrics"
        aria-label={ui("Live service metrics")}
      >
        {metrics.map((metric) => (
          <article className="console-metric" key={metric.label}>
            <span className="console-metric-label">{ui(metric.label)}</span>
            <strong className={metric.tone ? `tone-${metric.tone}` : undefined}>
              {metric.value === undefined
                ? "—"
                : metric.format
                  ? metric.format(metric.value)
                  : uiNumber(metric.value)}
            </strong>
            {metric.value === undefined ? (
              <small>{metric.note ?? ui("Live data unavailable")}</small>
            ) : (
              metric.scope && <small>{ui(metric.scope)}</small>
            )}
          </article>
        ))}
      </section>

      <div className="console-grid">
        <section className="console-panel console-span-2">
          <div className="console-panel-header">
            <h2>{ui("Menu steps")}</h2>
            <Button className="text-button" onClick={onOpenStudio}>
              {ui("Open Menu Studio")}
              <ArrowRight size={14} />
            </Button>
          </div>
          <div
            className="console-table-wrap"
            role="region"
            aria-label={ui("Menu steps")}
            tabIndex={0}
          >
            <table className="console-table">
              <thead>
                <tr>
                  <th scope="col">{ui("Step")}</th>
                  <th scope="col">{ui("Type")}</th>
                  <th scope="col">{ui("Prompt")}</th>
                  {showChoices && <th scope="col">{ui("Choices")}</th>}
                </tr>
              </thead>
              <tbody>
                {steps.map(([id, node]) => (
                  <tr key={id}>
                    <td>
                      <code>{node.name || id}</code>
                    </td>
                    <td>
                      {ui(node.end_of_session ? "End" : "Menu")}
                      {id === menu.start && (
                        <span className="console-tag">{ui("Entry")}</span>
                      )}
                    </td>
                    <td className="console-muted" title={node.title}>
                      {node.title}
                    </td>
                    {showChoices && (
                      <td>
                        <code>{choiceInputs(node) || "—"}</code>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="console-panel">
          <div className="console-panel-header">
            <h2>{ui("Configuration")}</h2>
          </div>
          <dl className="console-list">
            <div>
              <dt>{ui("Entry menu")}</dt>
              <dd>
                <code>{menu.start}</code>
              </dd>
            </div>
            <div>
              <dt>{ui("Shared variables")}</dt>
              <dd>{uiNumber(variableCount)}</dd>
            </div>
            <div>
              <dt>{ui("Working base version")}</dt>
              <dd>v{baseVersion}</dd>
            </div>
            <div>
              <dt>{ui("Database")}</dt>
              <dd>{overview?.database_kind ?? ui("Unavailable")}</dd>
            </div>
            {!canonical && (
              <div>
                <dt>{ui("Redis")}</dt>
                <dd>
                  {overview
                    ? overview.redis_enabled
                      ? ui("Enabled")
                      : ui("Disabled")
                    : ui("Unavailable")}
                </dd>
              </div>
            )}
          </dl>
          <p className={`console-check ${issues.length ? "warn" : "ok"}`}>
            {issues.length ? (
              <>
                <CircleHelp size={14} aria-hidden="true" />
                {ui("{0} configuration issue(s) to review", {
                  0: issues.length,
                })}
              </>
            ) : (
              <>
                <Check size={14} aria-hidden="true" />
                {ui("Local graph checks passed")}
              </>
            )}
          </p>
        </section>

        <section className="console-panel console-span-3">
          <div className="console-panel-header">
            <h2>{ui("Recent activity")}</h2>
            <Button className="text-button" onClick={onOpenHistory}>
              {ui("View all")}
              <ArrowRight size={14} />
            </Button>
          </div>
          {auditState}
          {!!audit?.length && (
            <ul className="console-activity">
              {audit.slice(0, 5).map((item) => (
                <li key={item.id}>
                  <span>{ui(auditActionLabel(item.action))}</span>
                  <span className="console-muted">
                    {item.actor}
                    {item.version !== null &&
                      ui(" · v{0}", { 0: item.version })}
                  </span>
                  <time className="console-muted">
                    {uiDate(item.created_at)}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

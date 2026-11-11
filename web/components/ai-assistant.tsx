"use client";

import { useLocale } from "../lib/i18n";
import {
  Check,
  CircleHelp,
  LoaderCircle,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  Label,
  MessageBar,
  StatusBadge,
  Textarea,
} from "./ui";
import { type Identity, type Proposal, type compareMenus } from "../lib/menu";

const printable = (value: unknown) =>
  value === undefined ? "(not present)" : JSON.stringify(value, null, 2);

export default function AiAssistant({
  identity,
  editable,
  busy,
  aiConfirmed,
  baseVersion,
  instruction,
  setInstruction,
  issues,
  hasJsonErrors,
  propose,
  proposal,
  changes,
  staleProposal,
  proposalIssues,
  onDismiss,
  applyProposal,
  question,
  setQuestion,
  explain,
  answer,
}: {
  identity: Identity;
  editable: boolean;
  busy: string | null;
  aiConfirmed: boolean;
  baseVersion: number;
  instruction: string;
  setInstruction: (value: string) => void;
  issues: string[];
  hasJsonErrors: boolean;
  propose: () => void;
  proposal: Proposal | null;
  changes: ReturnType<typeof compareMenus>;
  staleProposal: boolean;
  proposalIssues: string[];
  onDismiss: () => void;
  applyProposal: () => void;
  question: string;
  setQuestion: (value: string) => void;
  explain: () => void;
  answer: string;
}) {
  const { t: ui, number: uiNumber } = useLocale();
  return (
    <div className="ai-grid">
      <section className="ai-main">
        <div className="ai-intro">
          <span className="ai-icon">
            <Sparkles size={25} />
          </span>
          <div>
            <h2>{ui("Your intent, a reviewed proposal.")}</h2>
            <p>
              {ui(
                "AI works against your current menu. Nothing is applied or published without your decision.",
              )}
            </p>
          </div>
          <StatusBadge
            className="model-badge"
            status={
              identity.ai_configured
                ? aiConfirmed
                  ? "succeeded"
                  : "unverified"
                : "unconfigured"
            }
          >
            {identity.ai_configured
              ? aiConfirmed
                ? ui("AI responded successfully")
                : ui("AI configured · availability unverified")
              : ui("AI unavailable · not configured")}
          </StatusBadge>
        </div>
        <div className="catalogue-note" role="status">
          <ShieldCheck size={18} />
          <p>
            <strong>
              {uiNumber(identity.ai_credits ?? 0)} {ui(" AI credits available")}
            </strong>{" "}
            {ui(
              " · Credits are reserved before calls and settled against reported token usage. Uncertain usage remains reserved for operator reconciliation. ",
            )}
            {identity.ai_provider === "openai"
              ? ui(
                  "OpenAI receives your menu and instructions; no KYC documents or credentials are sent.",
                )
              : ui("The selected provider is private Ollama.")}
          </p>
        </div>
        {!identity.ai_configured && (
          <MessageBar className="alert warning" role="status">
            {ui(
              "AI unavailable. Configure OpenAI or a running Ollama model on the backend. No simulated AI response is provided.",
            )}
          </MessageBar>
        )}
        {!editable && (
          <div className="read-only">
            {ui(
              "Read-only access: explanations are available when AI is configured; generating and applying proposals requires write permission.",
            )}
          </div>
        )}
        <Card as="section" className="card ai-compose">
          <div className="card-heading">
            <h2>
              <Sparkles size={18} /> {ui(" Describe a change")}
            </h2>
            <Badge className="pill">
              {ui("Base v")}
              {baseVersion}
            </Badge>
          </div>
          <Label>
            {ui("Natural-language instructions")}
            <Textarea
              rows={5}
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              placeholder={ui(
                "Describe exactly how you want to change your existing configuration…",
              )}
              disabled={!editable || !!busy || !identity.ai_configured}
            />
          </Label>
          <div className="compose-footer">
            <span>
              <ShieldCheck size={14} />{" "}
              {ui(" Validated proposal, never automatic publication")}
            </span>
            <Button
              className="primary"
              disabled={
                !editable ||
                !!busy ||
                !identity.ai_configured ||
                !instruction.trim() ||
                !!issues.length ||
                hasJsonErrors
              }
              onClick={propose}
            >
              {busy === "propose" ? (
                <LoaderCircle className="spin" size={16} />
              ) : (
                <Sparkles size={16} />
              )}
              {ui("Generate proposal")}
            </Button>
          </div>
          {!!issues.length && (
            <p className="inline-error">
              {ui("Resolve the working menu’s ")}
              {uiNumber(issues.length)}{" "}
              {ui(" validation issue(s) in Menu Studio first.")}
            </p>
          )}
        </Card>
        {proposal && (
          <Card as="section" className="card proposal-card">
            <div className="card-heading">
              <h2>{ui("Review proposed changes")}</h2>
              <Badge className="pill">
                {uiNumber(changes.length)} {ui(" changed field(s)")}
              </Badge>
            </div>
            <p className="exact-text proposal-explanation">
              {proposal.explanation}
            </p>
            <p className="muted small">
              {ui("Backend proposal draft: ")}
              <code>{proposal.draft_id}</code>
              {ui(". Applying updates only your local working copy.")}
            </p>
            {staleProposal && (
              <MessageBar className="alert warning">
                {ui(
                  "Your working menu changed after this proposal. Generate a fresh proposal before applying.",
                )}
              </MessageBar>
            )}
            {proposalIssues.length > 0 && (
              <MessageBar className="alert error" role="alert">
                <strong>{ui("Proposal rejected by local validation.")}</strong>
                <ul>
                  {proposalIssues.map((issue) => (
                    <li key={issue}>{ui(issue)}</li>
                  ))}
                </ul>
              </MessageBar>
            )}
            {!changes.length && (
              <div className="empty-state">
                {ui("No configuration changes proposed.")}
              </div>
            )}
            <div
              className="diff-list"
              role="region"
              aria-label={ui("Proposed field changes")}
              tabIndex={0}
            >
              {changes.map((change) => (
                <div className="diff-item" key={change.field}>
                  <h3>{change.field || "menu"}</h3>
                  <div className="diff-columns">
                    <div>
                      <span>{ui("BEFORE")}</span>
                      <pre>{printable(change.before)}</pre>
                    </div>
                    <div>
                      <span>{ui("PROPOSED")}</span>
                      <pre>{printable(change.after)}</pre>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <details className="raw-proposal">
              <summary>{ui("Inspect complete proposed JSON")}</summary>
              <pre tabIndex={0} aria-label={ui("Complete proposed menu JSON")}>
                {printable(proposal.menu)}
              </pre>
            </details>
            <div className="dialog-actions">
              <Button
                icon={<X />}
                className="secondary"
                disabled={!!busy}
                onClick={() => {
                  onDismiss();
                }}
              >
                {ui("Dismiss proposal")}
              </Button>
              <Button
                className="primary"
                disabled={
                  !editable ||
                  !!busy ||
                  !!proposalIssues.length ||
                  staleProposal ||
                  !changes.length
                }
                onClick={applyProposal}
              >
                <Check size={16} /> {ui(" Apply proposal locally")}
              </Button>
            </div>
          </Card>
        )}
        <Card as="section" className="card ai-explain">
          <div className="card-heading">
            <h2>
              <CircleHelp size={19} /> {ui(" Understand your configuration")}
            </h2>
          </div>
          <Label>
            {ui("Question")}
            <Textarea
              rows={3}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder={ui("Ask a question about the current menu…")}
              disabled={!!busy || !identity.ai_configured}
            />
          </Label>
          <Button
            className="secondary"
            disabled={!!busy || !identity.ai_configured || !question.trim()}
            onClick={explain}
          >
            {busy === "explain" ? (
              <LoaderCircle className="spin" size={16} />
            ) : (
              <CircleHelp size={16} />
            )}{" "}
            {ui(" Explain menu")}
          </Button>
          {answer && (
            <div className="ai-answer exact-text" aria-live="polite">
              {answer}
            </div>
          )}
        </Card>
      </section>
      <Card as="aside" className="ai-guide card">
        <span className="eyebrow">{ui("A DELIBERATE WORKFLOW")}</span>
        <h2>{ui("You stay in control.")}</h2>
        {[
          [
            "01",
            ui("Describe"),
            ui(
              "Tell the assistant your intended change using natural language.",
            ),
          ],
          [
            "02",
            ui("Compare"),
            ui("Inspect exact before-and-after values and graph validation."),
          ],
          [
            "03",
            ui("Apply locally"),
            ui("Only your reviewed proposal changes the working copy."),
          ],
          [
            "04",
            ui("Save & publish"),
            ui("Save a draft. Publication requires explicit confirmation from the workspace’s developer account."),
          ],
        ].map(([number, title, detail]) => (
          <div className="guide-step" key={number}>
            <span>{number}</span>
            <div>
              <strong>{title}</strong>
              <p>{detail}</p>
            </div>
          </div>
        ))}
        <div className="guide-note">
          <ShieldCheck size={20} />
          <p>
            {ui(
              "All configured menu text stays exactly as received until you explicitly edit or apply a reviewed change.",
            )}
          </p>
        </div>
      </Card>
    </div>
  );
}

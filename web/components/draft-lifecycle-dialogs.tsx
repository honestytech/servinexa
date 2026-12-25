"use client";

import { LoaderCircle, RefreshCw, Rocket, Save, Trash2, X } from "lucide-react";
import { useLocale } from "../lib/i18n";
import type { Draft } from "../lib/menu";
import type { ApplicationEnvironment } from "@servinexa/contracts";
import { EnvironmentBadge } from "./application-environment";
import { Button, Input, Label, Modal } from "./ui";

export function PublishDialog({
  canonical = false,
  version,
  appName,
  environment,
  steps,
  draft,
  busy,
  error,
  conflict = false,
  onReload,
  onClose,
  onConfirm,
}: {
  canonical?: boolean;
  version: number;
  /** Optional summary rows (approved canvas): app, environment and step count. */
  appName?: string;
  environment?: ApplicationEnvironment;
  steps?: number;
  draft: Draft | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
  error: string;
  /** The base version is no longer current: offer Reload live menu. */
  conflict?: boolean;
  onReload?: () => void;
}) {
  const { t: ui, number: uiNumber } = useLocale();
  return (
    <Modal
      busy={busy}
      onClose={onClose}
      className="publish-dialog"
      aria-labelledby="publish-title"
      aria-describedby="publish-description"
    >
      <div className="dialog-icon">
        <Rocket size={24} />
      </div>
      <h2 id="publish-title">{ui("Publish this configuration?")}</h2>
      <p id="publish-description">
        {ui(
          canonical
            ? "Creates an immutable publication. Channel bindings and production remain unchanged. Requires base version "
            : "This will replace the live menu. Publication is explicit and requires base version ",
        )}
        <strong>{version}</strong> {ui(" to still be current.")}
      </p>
      {appName && (
        <dl className="details-list publish-summary">
          <div>
            <dt>{ui("App")}</dt>
            <dd>{appName}</dd>
          </div>
          {environment && (
            <div>
              <dt>{ui("Environment")}</dt>
              <dd>
                <EnvironmentBadge environment={environment} />
              </dd>
            </div>
          )}
          <div>
            <dt>{ui("Base version")}</dt>
            <dd>
              <code>
                v{version} → v{version + 1}
              </code>
            </dd>
          </div>
          {steps !== undefined && (
            <div>
              <dt>{ui("Checks")}</dt>
              <dd className="publish-checks">
                {ui("{0} steps · no issues", { 0: uiNumber(steps) })}
              </dd>
            </div>
          )}
        </dl>
      )}
      {draft && (
        <p>
          {ui("Saved draft: ")}
          <strong>{draft.title}</strong>
        </p>
      )}
      <p className="muted small">
        {ui(
          "Saving, restoring a version and applying AI proposals never publish automatically.",
        )}
      </p>
      {error && (
        <div className="inline-error" role="alert">
          {ui("Publication did not complete. ")}
          {ui(error)}
        </div>
      )}
      <div className="dialog-actions">
        <Button
          icon={<X />}
          className="secondary"
          disabled={busy}
          onClick={onClose}
        >
          {ui("Cancel")}
        </Button>
        {conflict && onReload ? (
          <Button
            className="primary"
            icon={<RefreshCw />}
            disabled={busy}
            onClick={onReload}
          >
            {ui("Reload live menu")}
          </Button>
        ) : (
          <Button className="primary" disabled={busy} onClick={onConfirm}>
            {busy ? (
              <LoaderCircle className="spin" size={16} />
            ) : (
              <Rocket size={16} />
            )}{" "}
            {ui(" Confirm publication")}
          </Button>
        )}
      </div>
    </Modal>
  );
}

export function SaveDraftDialog({
  title,
  onTitleChange,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  title: string;
  onTitleChange: (title: string) => void;
  busy: boolean;
  error: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t: ui } = useLocale();
  return (
    <Modal
      busy={busy}
      onClose={onClose}
      className="publish-dialog"
      aria-labelledby="save-draft-title"
      aria-describedby="save-draft-description"
    >
      <div className="dialog-icon">
        <Save size={24} />
      </div>
      <h2 id="save-draft-title">{ui("Save menu draft")}</h2>
      <p id="save-draft-description">
        {ui(
          "Save all working menu changes, including this node. The published USSD menu will not change.",
        )}
      </p>
      <Label>
        {ui("Draft name")}
        <Input
          value={title}
          placeholder={ui("Name your draft")}
          onChange={(event) =>
            // The draft API accepts 200 characters (code points, not UTF-16).
            onTitleChange(Array.from(event.target.value).slice(0, 200).join(""))
          }
        />
      </Label>
      {error && (
        <div className="inline-error" role="alert">
          {ui("Draft was not saved. ")}
          {ui(error)}
        </div>
      )}
      <div className="dialog-actions">
        <Button
          icon={<X />}
          className="secondary"
          disabled={busy}
          onClick={onClose}
        >
          {ui("Cancel")}
        </Button>
        <Button
          className="primary"
          disabled={busy || !title.trim()}
          onClick={onConfirm}
        >
          {busy ? (
            <LoaderCircle className="spin" size={16} />
          ) : (
            <Save size={16} />
          )}{" "}
          {ui(" Save draft")}
        </Button>
      </div>
    </Modal>
  );
}

export function DeleteDraftDialog({
  draft,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  draft: Draft;
  busy: boolean;
  error: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t: ui } = useLocale();
  return (
    <Modal
      busy={busy}
      onClose={onClose}
      className="publish-dialog"
      aria-labelledby="delete-draft-title"
      aria-describedby="delete-draft-description"
    >
      <div className="dialog-icon">
        <Trash2 size={24} />
      </div>
      <h2 id="delete-draft-title">{ui("Delete saved draft?")}</h2>
      <p id="delete-draft-description">
        {ui("Permanently delete ")}
        <strong>{draft.title}</strong>
        {ui("? Your working configuration and published menu will not change.")}
      </p>
      {error && (
        <div className="inline-error" role="alert">
          {ui(error)}
        </div>
      )}
      <div className="dialog-actions">
        <Button
          icon={<X />}
          className="secondary"
          disabled={busy}
          onClick={onClose}
        >
          {ui("Cancel")}
        </Button>
        <Button
          className="secondary danger"
          disabled={busy}
          onClick={onConfirm}
        >
          {busy ? (
            <LoaderCircle className="spin" size={16} />
          ) : (
            <Trash2 size={16} />
          )}{" "}
          {ui(" Delete draft")}
        </Button>
      </div>
    </Modal>
  );
}

"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  parseExperience,
  parseJson,
  type ExperienceDocument,
} from "@servinexa/contracts";
import { Download, FileUp, X } from "lucide-react";
import {
  Button,
  DialogButton,
  FileUpload,
  Input,
  Label,
  MessageBar,
  Modal,
} from "./ui";
import { useLocale } from "../lib/i18n";
import { readStudioFile, studioFileLimit } from "../lib/studio-file";

export default function StudioFileActions({
  editable,
  disabled,
  importDisabled,
  exportDisabled,
  hasUnsavedChanges,
  error,
  onClearError,
  onImport,
  onExport,
}: {
  editable: boolean;
  disabled: boolean;
  importDisabled?: boolean;
  exportDisabled: boolean;
  hasUnsavedChanges: boolean;
  error: string;
  onClearError: () => void;
  onImport: (document: ExperienceDocument, title: string) => Promise<boolean>;
  onExport: () => void;
}) {
  const { t } = useLocale();
  const id = useId();
  const sequence = useRef(0);
  const [open, setOpen] = useState(false);
  const [document, setDocument] = useState<ExperienceDocument>();
  const [title, setTitle] = useState("");
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [dragging, setDragging] = useState(false);
  useEffect(
    () => () => {
      sequence.current++;
    },
    [],
  );
  function close() {
    sequence.current++;
    setOpen(false);
    setDocument(undefined);
    setTitle("");
    setFileError("");
    setConfirmed(false);
    setReading(false);
    onClearError();
  }
  const busy = disabled || reading;
  return (
    <>
      <div className="studio-file-actions">
        <DialogButton
          type="button"
          className="secondary"
          icon={<FileUp size={16} />}
          disabled={!editable || disabled || importDisabled}
          onClick={() => {
            onClearError();
            setOpen(true);
          }}
        >
          {t("Import menu")}
        </DialogButton>
        <Button
          type="button"
          className="secondary"
          icon={<Download size={16} />}
          disabled={disabled || exportDisabled}
          onClick={onExport}
        >
          {t("Export menu")}
        </Button>
      </div>
      {open && (
        <Modal
          busy={busy}
          onClose={close}
          className="studio-file-dialog"
          aria-labelledby={id + "-title"}
          aria-describedby={id + "-description"}
        >
          <div className="card-heading">
            <h2 id={id + "-title"}>{t("Import menu")}</h2>
            <Button
              type="button"
              iconOnly
              aria-label={t("Close import")}
              disabled={busy}
              onClick={close}
            >
              <X size={18} />
            </Button>
          </div>
          <p id={id + "-description"}>
            {t(
              "Choose a .studio.json file (up to 800 KB). Import creates a new saved draft in this app. Nothing is published or executed.",
            )}
          </p>
          <div
            className={`studio-drop-zone${dragging ? " dragging" : ""}`}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes("Files")) return;
              // Always accept file drags so onDrop can stop the browser from
              // opening the file; while busy the drop is refused visibly.
              event.preventDefault();
              event.dataTransfer.dropEffect = busy ? "none" : "copy";
              setDragging(!busy);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node))
                setDragging(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              const input =
                event.currentTarget.querySelector<HTMLInputElement>(
                  'input[type="file"]',
                );
              if (busy || !input || !event.dataTransfer.files.length) return;
              // The dropped file goes through the same input and checks as
              // a chosen one.
              const files = new DataTransfer();
              files.items.add(event.dataTransfer.files[0]!);
              input.files = files.files;
              input.dispatchEvent(new Event("change", { bubbles: true }));
            }}
          >
            <p className="studio-drop-title" aria-hidden="true">
              {t("Drop a Studio file here")}
            </p>
            <p className="studio-drop-or" aria-hidden="true">
              {t("or")}
            </p>
            <FileUpload
              label={t("Studio file")}
              accept=".studio.json,application/json"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                const current = ++sequence.current;
                setReading(false);
                onClearError();
                setDocument(undefined);
                setTitle("");
                setFileError("");
                setConfirmed(false);
                if (!file) return;
                if (!file.name.toLowerCase().endsWith(".studio.json")) {
                  setFileError("Choose a .studio.json file.");
                  return;
                }
                if (file.size > studioFileLimit) {
                  setFileError("The Studio file must be at most 800 KB.");
                  return;
                }
                setReading(true);
                void file
                  .arrayBuffer()
                  .then((bytes) => {
                    if (sequence.current !== current) return;
                    let source: string;
                    try {
                      source = new TextDecoder("utf-8", { fatal: true }).decode(
                        bytes,
                      );
                    } catch {
                      throw new Error(
                        "Choose a valid .studio.json experience document.",
                      );
                    }
                    const parsed = readStudioFile(source);
                    setDocument(parsed);
                    setTitle(
                      parseExperience(parseJson(parsed.definition)).name,
                    );
                  })
                  .catch((cause) => {
                    if (sequence.current === current)
                      setFileError(
                        cause instanceof Error
                          ? cause.message
                          : "Choose a valid .studio.json experience document.",
                      );
                  })
                  .finally(() => {
                    if (sequence.current === current) setReading(false);
                  });
              }}
            />
          </div>
          <Label>
            {t("Draft title")}
            <Input
              value={title}
              disabled={busy}
              onChange={(event) =>
                setTitle(Array.from(event.target.value).slice(0, 200).join(""))
              }
            />
          </Label>
          {hasUnsavedChanges && (
            <Label>
              <Input
                type="checkbox"
                checked={confirmed}
                disabled={busy}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              {t(
                "Replace my unsaved menu changes after the new draft is saved",
              )}
            </Label>
          )}
          {(fileError || error) && (
            <MessageBar intent="error" role="alert">
              {t(fileError || error)}
            </MessageBar>
          )}
          <div className="dialog-actions">
            <Button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={close}
            >
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              className="primary"
              disabled={
                !editable ||
                importDisabled ||
                busy ||
                !document ||
                !title.trim() ||
                (hasUnsavedChanges && !confirmed)
              }
              onClick={() => {
                if (!document) return;
                const current = sequence.current;
                void onImport(document, title.trim()).then((saved) => {
                  if (saved && sequence.current === current) close();
                });
              }}
            >
              {t("Validate and save draft")}
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}

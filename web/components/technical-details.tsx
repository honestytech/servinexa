"use client";

import { useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { useLocale } from "../lib/i18n";
import { Button, Input, Label } from "./ui";

export default function TechnicalDetails({
  id,
  label,
  name,
}: {
  id: string;
  label: string;
  name: string;
}) {
  const { t: ui } = useLocale();
  const [message, setMessage] = useState("");
  useEffect(() => {
    setMessage("");
  }, [id]);
  return (
    <details className="technical-details">
      <summary
        aria-label={ui("Technical details for {0}: {1}", { 0: label, 1: name })}
      >
        {ui("Technical details")}
      </summary>
      <div className="technical-reference">
        <Label>
          {label}
          <Input aria-label={label} value={id} readOnly spellCheck={false} />
        </Label>
        <Button
          type="button"
          iconOnly
          icon={<Copy />}
          aria-label={ui("Copy {0} for {1}", { 0: label, 1: name })}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(id);
              setMessage("ID copied.");
            } catch {
              setMessage("Copy unavailable. Select and copy the ID.");
            }
          }}
        >
          {ui("Copy ID")}
        </Button>
      </div>
      {message && (
        <p className="muted small" role="status">
          {ui(message)}
        </p>
      )}
    </details>
  );
}

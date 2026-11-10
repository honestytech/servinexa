"use client";

import { useLocale } from "../lib/i18n";
import { Button } from "./ui";

import { useEffect, useRef, useState } from "react";
import { FileJson, LoaderCircle } from "lucide-react";
import { errorMessage, type JsonApi } from "../lib/api";
import type { MenuConfig } from "../lib/menu";

export default function TrustedPreview({
  api,
  menu,
  node,
}: {
  api: JsonApi;
  menu: MenuConfig;
  node: string;
}) {
  const { t: ui } = useLocale();
  const [result, setResult] = useState<unknown>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    generation.current++;
    setResult(undefined);
    setError("");
    setBusy(false);
    return () => {
      generation.current++;
    };
  }, [menu, node]);
  async function render() {
    setBusy(true);
    setError("");
    const current = generation.current;
    try {
      const response = await api.request<unknown>("/preview", {
        menu,
        node,
        variables: menu.variables,
      });
      if (current === generation.current) setResult(response);
    } catch (err) {
      if (current === generation.current) setError(errorMessage(err));
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  return (
    <details className="trusted-preview card">
      <summary>{ui("Trusted backend rendering preview")}</summary>
      <p className="muted small">
        {ui(
          "Requests /preview for the selected node with configured shared variables. This is rendering only, not a session or connector execution. The backend returns its USSD struct unchanged.",
        )}
      </p>
      <Button
        className="secondary"
        disabled={busy || !menu.nodes[node]}
        onClick={render}
      >
        {busy ? (
          <LoaderCircle className="spin" size={16} />
        ) : (
          <FileJson size={16} />
        )}{" "}
        {ui(" Render selected node")}
      </Button>
      {error && (
        <p className="inline-error" role="alert">
          {ui(error)}
        </p>
      )}
      {result !== undefined && (
        <pre aria-live="polite">{JSON.stringify(result, null, 2)}</pre>
      )}
    </details>
  );
}

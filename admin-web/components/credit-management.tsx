"use client";

import { useLocale } from "../../web/lib/i18n";
import { useEffect, useState } from "react";
import type { JsonApi } from "../../web/lib/api";
import type { VerificationCase } from "../../web/lib/onboarding";
import {
  Button,
  Card,
  Input,
  Label,
  Select,
  Scale,
  Coins,
  ListOrdered,
} from "../../web/components/ui";

interface PendingRequest {
  id: string;
  state: string;
  reserved: number;
  created_at: number;
}
interface LedgerEntry {
  id: string;
  action: string;
  delta: number;
  reason: string;
  created_at: number;
}
type Operation = (action: () => Promise<void>) => Promise<void>;

function ReconcileCredits({
  api,
  customerId,
  request,
  busy,
  run,
  onResolved,
}: {
  api: JsonApi;
  customerId: string;
  request: PendingRequest;
  busy: boolean;
  run: Operation;
  onResolved: () => Promise<void>;
}) {
  const { t: ui, number: uiNumber } = useLocale();
  const [input, setInput] = useState(0),
    [output, setOutput] = useState(0),
    [cached, setCached] = useState(0),
    [reason, setReason] = useState("");
  return (
    <article className="document-row">
      <h3>{ui("Reserved credits awaiting reconciliation")}</h3>
      <p>
        {uiNumber(request.reserved)} {ui(" credits · ")}
        {ui(request.state.replace(/_/g, " "))} ·{" "}
        <code className="integration-id">{request.id}</code>
      </p>
      <p>
        {ui(
          "Use verified provider usage. Enter zero only when evidence confirms no billable usage. This decision is audited.",
        )}
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (
            !window.confirm(
              ui("Settle this reservation using the verified token counts?"),
            )
          )
            return;
          void run(async () => {
            await api.request(
              `/customers/${customerId}/credits/${request.id}/reconcile`,
              {
                input_tokens: input,
                output_tokens: output,
                cached_tokens: cached,
                reason,
              },
            );
            await onResolved();
          });
        }}
      >
        <fieldset disabled={busy}>
          <Label>
            {ui("Verified input tokens")}
            <Input
              type="number"
              min={0}
              step={1}
              required
              value={input}
              onChange={(event) => setInput(Number(event.target.value))}
            />
          </Label>
          <Label>
            {ui("Verified output tokens")}
            <Input
              type="number"
              min={0}
              step={1}
              required
              value={output}
              onChange={(event) => setOutput(Number(event.target.value))}
            />
          </Label>
          <Label>
            {ui("Cached input tokens")}
            <Input
              type="number"
              min={0}
              max={input}
              step={1}
              required
              value={cached}
              onChange={(event) => setCached(Number(event.target.value))}
            />
          </Label>
          <Label>
            {ui("Evidence reference and reason")}
            <Input
              maxLength={2000}
              required
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </Label>
          <Button
            icon={<Scale />}
            className="secondary"
            disabled={!reason.trim()}
          >
            {ui("Reconcile reserved credits")}
          </Button>
        </fieldset>
      </form>
    </article>
  );
}

export default function CreditManagement({
  api,
  record,
  busy,
  run,
  onNotice,
  unavailable = false,
}: {
  api: JsonApi;
  record: Pick<VerificationCase, "customer_id" | "members">;
  unavailable?: boolean;
  busy: boolean;
  run: Operation;
  onNotice: (message: string) => void;
}) {
  const { t: ui, language: interfaceLanguage, number: uiNumber } = useLocale();
  const [member, setMember] = useState(""),
    [credits, setCredits] = useState(100),
    [reason, setReason] = useState("");
  const [ledger, setLedger] = useState<LedgerEntry[]>([]),
    [pending, setPending] = useState<PendingRequest[]>([]);
  const [balance, setBalance] = useState<number | null>(null),
    [historyLoaded, setHistoryLoaded] = useState(false);
  useEffect(() => {
    setMember("");
    setReason("");
    setLedger([]);
    setPending([]);
    setBalance(null);
    setHistoryLoaded(false);
  }, [record]);
  const actor = member.startsWith("legacy:") ? member : "member:" + member;
  async function creditHistory() {
    if (!member) return;
    const result = await api.request<{
      balance: number;
      items: LedgerEntry[];
      pending: PendingRequest[];
    }>(
      `/customers/${record.customer_id}/credits?actor=${encodeURIComponent(actor)}`,
    );
    setLedger(result.items);
    setPending(result.pending);
    setBalance(result.balance);
    setHistoryLoaded(true);
    onNotice(`Available balance: ${result.balance} credits.`);
  }
  return (
    <Card as="section" className="card">
      <h2>{ui("Individual AI credits")}</h2>
      {unavailable && (
        <p>
          {ui(
            "Paid credit grants, balances, ledgers and reconciliation are unavailable in the canonical API. No credit data is displayed or changed.",
          )}
        </p>
      )}
      {!unavailable && (
        <p>
          {ui(
            "New users start with zero credits. Record a payment reference or an explicit promotional reason when granting credits; this is not a payment collection screen.",
          )}
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const result = await api.request<{ balance: number }>(
              `/customers/${record.customer_id}/credits`,
              { actor, credits, reason },
            );
            setReason("");
            setBalance(result.balance);
            setLedger([]);
            setPending([]);
            setHistoryLoaded(false);
            onNotice(`Credits granted. Available balance: ${result.balance}.`);
          });
        }}
      >
        <fieldset disabled={busy || unavailable}>
          <Label>
            {ui("Customer user")}
            <Select
              required
              value={member}
              onChange={(event) => {
                setMember(event.target.value);
                setReason("");
                setLedger([]);
                setPending([]);
                setBalance(null);
                setHistoryLoaded(false);
              }}
            >
              <option value="">{ui("Choose a user")}</option>
              {record.members.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.email} · {ui(item.role)}
                </option>
              ))}
            </Select>
          </Label>
          <Label>
            {ui("Credits to grant")}
            <Input
              type="number"
              min={1}
              max={1000000}
              step={1}
              required
              value={unavailable ? "" : credits}
              onChange={(event) => setCredits(Number(event.target.value))}
            />
          </Label>
          <Label>
            {ui("Payment reference or promotional reason")}
            <Input
              maxLength={2000}
              required
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </Label>
          <Button
            icon={<Coins />}
            className="primary"
            disabled={!member || !reason.trim()}
          >
            {ui("Grant audited AI credits")}
          </Button>
        </fieldset>
      </form>
      {!unavailable && !record.members.length && (
        <p className="muted small">
          {ui("No customer users are available for credit management.")}
        </p>
      )}
      {balance !== null && (
        <p role="status">
          <strong>
            {ui("Available balance: ")}
            {uiNumber(balance)} {ui(" credits.")}
          </strong>
        </p>
      )}
      <Button
        icon={<ListOrdered />}
        className="secondary"
        disabled={busy || unavailable || !member}
        onClick={() => void run(creditHistory)}
      >
        {ui("View user credit ledger")}
      </Button>
      {historyLoaded && !ledger.length && !pending.length && (
        <p className="empty-state">
          {ui("No credit activity recorded for this user.")}
        </p>
      )}
      {pending.map((request) => (
        <ReconcileCredits
          key={request.id}
          api={api}
          customerId={record.customer_id}
          request={request}
          busy={busy}
          run={run}
          onResolved={creditHistory}
        />
      ))}
      {ledger.map((item) => (
        <article className="document-row" key={item.id}>
          <strong>
            {item.action} · {item.delta > 0 ? "+" : ""}
            {uiNumber(item.delta)} {ui(" credits")}
          </strong>
          <p>{item.reason}</p>
          <small>
            {new Date(item.created_at * 1000).toLocaleString(
              interfaceLanguage === "fr" ? "fr-CD" : "en-US",
            )}
          </small>
        </article>
      ))}
    </Card>
  );
}

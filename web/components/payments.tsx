"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { makeStyles, mergeClasses, tokens } from "@fluentui/react-components";
import { ApiError, type ControlClient } from "@servinexa/api-client";
import {
  isMakutaPaymentReason,
  isPaymentPhoneNumber,
  isPaymentReceiptReference,
  type CreatePayment,
  type PaymentAmount,
  type PaymentConnectionView,
  type PaymentPage,
  type PaymentStatus,
  type PaymentView,
} from "@servinexa/contracts";
import {
  Badge,
  Button,
  Input,
  Label,
  Link,
  MessageBar,
  Modal,
  Select,
} from "./ui";
import { useLocale } from "../lib/i18n";
import PaymentCreationEvidence from "./payment-creation-evidence";
import {
  makutaCaseGuidance,
  makutaCaseOperator,
  makutaDevCases,
} from "../lib/makuta-dev-cases";

const HISTORY_AUTO_REFRESH_LIMIT = 12;

const useStyles = makeStyles({
  panel: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gap: tokens.spacingVerticalM,
    width: "100%",
    maxWidth: "560px",
    boxSizing: "border-box",
    marginInline: "auto",
    padding: tokens.spacingHorizontalL,
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusXLarge,
    boxShadow: tokens.shadow4,
    minWidth: 0,
    overflowWrap: "anywhere",
    "& button, & select, & input, & a": { minHeight: "44px" },
    "& button": { whiteSpace: "normal", height: "auto", maxWidth: "100%" },
    "& .action-tooltip-target, & .fui-Select, & .fui-Input": {
      minWidth: 0,
      maxWidth: "100%",
    },
    "& select": { minWidth: 0, maxWidth: "100%" },
    "& a": { display: "inline-flex", alignItems: "center", maxWidth: "100%" },
    "& summary": { minHeight: "44px", cursor: "pointer" },
    "& label": { marginBottom: 0 },
    "& p, & h3, & h4, & h5": { marginTop: 0, marginBottom: 0 },
    "@media (max-width: 640px)": {
      padding: tokens.spacingHorizontalM,
    },
  },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: tokens.spacingHorizontalM,
    "& h3": {
      fontSize: tokens.fontSizeBase500,
      lineHeight: tokens.lineHeightBase500,
      fontWeight: tokens.fontWeightSemibold,
    },
  },
  muted: {
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
  },
  field: {
    display: "grid",
    gap: tokens.spacingVerticalXS,
    minWidth: 0,
    alignContent: "start",
    "& > .fui-Input, & > .fui-Select": { width: "100%" },
    "& > label.fui-Label:not(.checkbox-label)": {
      display: "flex",
      flexDirection: "row",
      alignItems: "center",
      gap: tokens.spacingHorizontalXS,
    },
  },
  connectionField: {
    gridTemplateColumns: "auto minmax(0, 1fr)",
    alignItems: "center",
    columnGap: tokens.spacingHorizontalM,
  },
  fullWidth: {
    gridColumn: "1 / -1",
  },
  form: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gap: tokens.spacingVerticalM,
    minWidth: 0,
    "& legend": { padding: 0 },
  },
  visuallyHidden: {
    position: "absolute",
    width: "1px",
    height: "1px",
    padding: 0,
    margin: "-1px",
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
    border: 0,
  },
  history: {
    display: "grid",
    gap: tokens.spacingVerticalS,
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    paddingTop: tokens.spacingVerticalL,
    "& h4": { fontSize: tokens.fontSizeBase300 },
  },
  historyHeader: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: tokens.spacingHorizontalS,
  },
  details: {
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase300,
    "& summary": {
      display: "list-item",
      alignContent: "center",
      fontWeight: tokens.fontWeightMedium,
    },
    "&[open]": { paddingBottom: tokens.spacingVerticalS },
    "& p": { marginBottom: tokens.spacingVerticalS },
  },
  fields: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gap: tokens.spacingVerticalM,
    border: 0,
    padding: 0,
    minWidth: 0,
    "& label": { display: "grid", gap: tokens.spacingVerticalXS },
  },
  actions: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
  },
  record: {
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    paddingTop: tokens.spacingVerticalM,
    paddingBottom: tokens.spacingVerticalM,
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gap: tokens.spacingVerticalS,
    minWidth: 0,
    "& > .fui-Badge": { justifySelf: "start" },
  },
  testFields: {
    gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
    alignItems: "start",
    "& > p, & > button": { gridColumn: "1 / -1" },
    "@media (max-width: 640px)": {
      "& > div:nth-of-type(n + 3)": { gridColumn: "1 / -1" },
    },
  },
});

function operatorLabel(
  operator: string,
  mode: PaymentConnectionView["mode"],
  fr: boolean,
): string {
  if (mode !== "servinexa_makuta") return operator;
  const native: Record<string, readonly [string, string]> = {
    DRC_MPESA: ["M-Pesa", "M-Pesa"],
    DRC_AIRTEL_MONEY: ["Airtel Money", "Airtel Money"],
    DRC_ORANGE_MONEY: ["Orange Money", "Orange Money"],
    DRC_AFRIMONEY: ["AfriMoney", "AfriMoney"],
    DRC_RAKKACASH: ["RakkaCash", "RakkaCash"],
    DRC_FIRSTBANK: ["FirstBank", "FirstBank"],
    DRC_ECOBANKPAY: ["Ecobank Pay", "Ecobank Pay"],
    DRC_VISA_CP: ["Visa (card present)", "Visa (carte présente)"],
    DRC_VISA_CNP: ["Visa (card not present)", "Visa (paiement à distance)"],
    DRC_FINCA: ["FINCA", "FINCA"],
  };
  return native[operator]?.[fr ? 1 : 0] ?? operator;
}

function minorUnits(value: string, exponent: number): string | null {
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > 6) return null;
  const match = /^(0|[1-9][0-9]*)(?:[.,]([0-9]+))?$/.exec(value);
  if (!match || (match[2]?.length ?? 0) > exponent) return null;
  const minor = (match[1] + (match[2] ?? "").padEnd(exponent, "0")).replace(
    /^0+/,
    "",
  );
  return minor.length > 0 && minor.length <= 18 ? minor : null;
}

function decimal(amount: PaymentAmount, fr: boolean): string {
  const digits = amount.amount_minor.padStart(
    amount.minor_unit_exponent + 1,
    "0",
  );
  return amount.minor_unit_exponent
    ? `${digits.slice(0, -amount.minor_unit_exponent)}${fr ? "," : "."}${digits.slice(-amount.minor_unit_exponent)}`
    : digits;
}

type Draft = {
  requestId: string;
  retryOf?: string;
  reference: string;
  amount: string;
  currency: string;
  operator: string;
  phone: string;
  reason: string;
  reasonValidated?: boolean;
  email: string;
  testCase?: string;
  frozen?: CreatePayment;
};
type Confirmation = { kind: "create"; body: CreatePayment };

async function boundedRequest<T>(
  controller: AbortController,
  milliseconds: number,
  request: () => Promise<T>,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new DOMException(
        "Payment request deadline exceeded",
        "TimeoutError",
      );
      controller.abort(error);
      reject(error);
    }, milliseconds);
  });
  try {
    // Aborting fetch alone cannot settle a wrapper stalled before fetch.
    return await Promise.race([Promise.resolve().then(request), deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function requestTimedOut(controller: AbortController): boolean {
  return (
    controller.signal.reason instanceof DOMException &&
    controller.signal.reason.name === "TimeoutError"
  );
}

function awaitingConfirmation(payment: PaymentView): boolean {
  return payment.state === "unknown" || payment.state === "pending";
}

function awaitingCallback(payment: PaymentView): boolean {
  return (
    payment.mode === "servinexa_makuta" &&
    payment.state !== "not_sent" &&
    !payment.callback_received
  );
}

export default function Payments(props: {
  client: ControlClient;
  appId: string;
  admin: boolean;
  active: boolean;
  onActivityChange?: (active: boolean) => void;
}) {
  const [visitedApp, setVisitedApp] = useState<string>();
  useEffect(() => {
    setVisitedApp((previous) =>
      props.active
        ? props.appId
        : previous === props.appId
          ? previous
          : undefined,
    );
  }, [props.active, props.appId]);
  return props.active || visitedApp === props.appId ? (
    <PaymentSession key={props.appId} {...props} />
  ) : null;
}

function PaymentSession({
  client,
  appId,
  admin,
  active,
  onActivityChange,
}: {
  client: ControlClient;
  appId: string;
  admin: boolean;
  active: boolean;
  onActivityChange?: (active: boolean) => void;
}) {
  const styles = useStyles();
  const id = useId();
  const { language, date, number } = useLocale();
  const fr = language === "fr";
  const text = (en: string, french: string) => (fr ? french : en);
  const [status, setStatus] = useState<PaymentStatus>();
  const [selected, setSelected] = useState("");
  const [page, setPage] = useState<PaymentPage>();
  const [recoveryRecords, setRecoveryRecords] = useState<
    Record<string, PaymentView>
  >({});
  const recoveryRecordsList = Object.values(recoveryRecords);
  const [stoppingTracking, setStoppingTracking] = useState<string>();
  const [older, setOlder] = useState(false);
  const [statusError, setStatusError] = useState(false);
  const [policyStale, setPolicyStale] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [recoveryError, setRecoveryError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [automaticRefreshes, setAutomaticRefreshes] = useState(0);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const selectedCase = draft?.testCase ?? "";
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [notice, setNotice] = useState<
    | "uncertain"
    | "recorded"
    | "not_sent"
    | "request_timeout"
    | "tracking_stopped"
    | "invalid"
    | "options_unavailable"
    | "copied"
    | "copy_failed"
    | "reference_exists"
    | "input_invalid"
    | "invalid_reason"
    | "invalid_receipt_reference"
    | "fee_policy_changed"
    | "test_limit"
    | "route_expired"
    | "route_not_active"
    | "application_unavailable"
    | "not_dispatched"
    | "retry_unavailable"
    | "invalid_email"
    | "invalid_phone"
  >();
  const [reload, setReload] = useState(0);
  const [now, setNow] = useState(Date.now);
  const generation = useRef(0);
  const historyGeneration = useRef(0);
  const historyRead = useRef<AbortController>(undefined);
  const statusRead = useRef<AbortController>(undefined);
  const pollPosition = useRef(0);
  const noticeRequest = useRef<string>(undefined);
  const createCall = useRef<AbortController>(undefined);
  const historyCursor = useRef<string>(undefined);
  const [documentVisible, setDocumentVisible] = useState(
    () => document.visibilityState === "visible",
  );
  const visible = active && documentVisible;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const sending = useRef(false);
  const focusAdd = useRef(false);
  const connection = status?.connections.find((item) => item.id === selected);
  const watchingNativeCallbacks = connection?.mode === "servinexa_makuta";
  const workbookCase = makutaDevCases.find((item) => item[0] === selectedCase);
  const [caseExpectation, caseAnnotation] = workbookCase
    ? makutaCaseGuidance(workbookCase, fr)
    : ["", ""];
  const path = `/payments/apps/${encodeURIComponent(appId)}`;
  const paymentPath = connection
    ? `${path}/connections/${encodeURIComponent(connection.id)}/payments`
    : "";
  const expired =
    !!connection && connection.expires_at * 1000 <= Math.max(now, Date.now());
  const notYetActive =
    !!connection &&
    connection.approved_at !== undefined &&
    connection.approved_at * 1000 > Math.max(now, Date.now());
  const canCall =
    admin &&
    status?.enabled &&
    !!connection &&
    !expired &&
    !notYetActive &&
    !policyStale;
  const protectsExit = !!draft || busy || !!confirmation;
  const unavailableDraft =
    !!draft && !draft.frozen && !busy && (!status?.enabled || !connection);
  const canStopTracking =
    !!draft?.frozen &&
    ![...(page?.items ?? []), ...recoveryRecordsList].some(
      (payment) =>
        payment.request_id === draft.frozen!.request_id &&
        payment.connection_id === selected,
    );
  const rememberRecord = useCallback(
    (requestId: string, record: PaymentView) => {
      setRecoveryRecords((previous) => ({
        ...Object.fromEntries(
          Object.entries(previous).filter(
            ([, payment]) =>
              awaitingConfirmation(payment) || awaitingCallback(payment),
          ),
        ),
        [requestId]: record,
      }));
    },
    [],
  );

  const readHistory = useCallback(
    async (
      cursor?: string,
      replacePage = false,
      originalRequest?: string,
      originalConnection = selected,
    ) => {
      if (!paymentPath || !visibleRef.current) return;
      historyRead.current?.abort();
      const current = ++historyGeneration.current;
      const controller = new AbortController();
      historyRead.current = controller;
      if (replacePage) setPage(undefined);
      setLoading(true);
      setHistoryError(false);
      setRecoveryError(false);
      try {
        if (originalRequest) {
          const recoveryController = new AbortController();
          const abortRecovery = () =>
            recoveryController.abort(controller.signal.reason);
          controller.signal.addEventListener("abort", abortRecovery, {
            once: true,
          });
          try {
            const recovery = await boundedRequest(
              recoveryController,
              8_000,
              () =>
                client.request<PaymentPage>(
                  `${path}/connections/${encodeURIComponent(originalConnection)}/payments?request_id=${encodeURIComponent(originalRequest)}`,
                  undefined,
                  "GET",
                  recoveryController.signal,
                ),
            );
            if (
              current !== historyGeneration.current ||
              controller.signal.aborted ||
              !visibleRef.current
            )
              return;
            const found = recovery.items.find(
              (payment) =>
                payment.request_id === originalRequest &&
                payment.connection_id === originalConnection,
            );
            if (found) rememberRecord(originalRequest, found);
          } catch {
            if (
              current !== historyGeneration.current ||
              controller.signal.aborted ||
              !visibleRef.current
            )
              return;
            setRecoveryError(true);
          } finally {
            controller.signal.removeEventListener("abort", abortRecovery);
          }
        }
        await boundedRequest(controller, 8_000, async () => {
          const next = await client.request<PaymentPage>(
            paymentPath +
              (cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""),
            undefined,
            "GET",
            controller.signal,
          );
          if (
            current !== historyGeneration.current ||
            controller.signal.aborted ||
            !visibleRef.current
          )
            return;
          historyCursor.current = cursor;
          setPage(next);
          setOlder(!!cursor);
          setRecoveryRecords((previous) => {
            const records = { ...previous };
            for (const payment of next.items) {
              const requestId =
                payment.request_id ??
                Object.keys(previous).find(
                  (key) =>
                    previous[key]!.id === payment.id &&
                    previous[key]!.connection_id === payment.connection_id,
                );
              if (
                requestId &&
                (records[requestId] || awaitingConfirmation(payment))
              )
                records[requestId] = payment;
            }
            return records;
          });
        });
      } catch {
        if (
          current === historyGeneration.current &&
          (!controller.signal.aborted || requestTimedOut(controller))
        )
          setHistoryError(true);
      } finally {
        if (current === historyGeneration.current) {
          historyRead.current = undefined;
          setLoading(false);
        }
      }
    },
    [client, path, paymentPath, selected, rememberRecord],
  );

  useEffect(() => {
    const change = () =>
      setDocumentVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, []);

  useEffect(() => {
    onActivityChange?.(protectsExit);
  }, [onActivityChange, protectsExit]);
  useEffect(() => {
    if (!unavailableDraft) return;
    const restoreFocus = () =>
      document.getElementById(`${id}-cancel-unavailable`)?.focus();
    restoreFocus();
    // Keep recovery focused after the confirmation restores its removed opener.
    queueMicrotask(restoreFocus);
  }, [id, unavailableDraft]);
  useEffect(() => () => onActivityChange?.(false), [onActivityChange]);

  useEffect(() => {
    if (!connection) return;
    const remaining = Math.min(
      ...[connection.approved_at, connection.expires_at]
        .filter(
          (boundary): boundary is number =>
            boundary !== undefined && boundary * 1000 > Date.now(),
        )
        .map((boundary) => boundary * 1000 - Date.now()),
    );
    if (!Number.isFinite(remaining)) return;
    if (remaining <= 0) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(remaining, 2_147_483_647),
    );
    return () => clearTimeout(timer);
  }, [connection, now]);

  useEffect(() => {
    if ((expired || notYetActive) && confirmation && !busy) {
      setConfirmation(undefined);
      setNotice(expired ? "route_expired" : "route_not_active");
    }
  }, [expired, notYetActive, confirmation, busy]);

  useEffect(() => {
    const current = ++generation.current;
    ++historyGeneration.current;
    sending.current = false;
    focusAdd.current = false;
    setStatus(undefined);
    setSelected("");
    setPage(undefined);
    setDraft(undefined);
    setConfirmation(undefined);
    setNotice(undefined);
    setBusy(false);
    setStatusError(false);
    setPolicyStale(false);
    const controller = new AbortController();
    statusRead.current = controller;
    void boundedRequest(controller, 8_000, () =>
      client.request<PaymentStatus>(
        `${path}/status`,
        undefined,
        "GET",
        controller.signal,
      ),
    ).then(
      (next) => {
        if (generation.current !== current || controller.signal.aborted) return;
        setStatus(next);
        setSelected(next.enabled ? (next.connections[0]?.id ?? "") : "");
      },
      () => {
        if (
          generation.current === current &&
          (!controller.signal.aborted || requestTimedOut(controller))
        )
          setStatusError(true);
      },
    );
    return () => {
      controller.abort();
      statusRead.current?.abort();
      createCall.current?.abort();
      ++generation.current;
      ++historyGeneration.current;
    };
  }, [client, path, reload]);

  useEffect(() => {
    setRecoveryRecords({});
    setAutomaticRefreshes(0);
    pollPosition.current = 0;
    noticeRequest.current = undefined;
  }, [client, path]);

  useEffect(() => {
    setPage(undefined);
    setOlder(false);
    historyCursor.current = undefined;
    setHistoryError(false);
    setRecoveryError(false);
  }, [client, paymentPath]);

  useEffect(() => {
    if (visible) void readHistory(historyCursor.current);
    else {
      statusRead.current?.abort();
      setLoading(false);
    }
    return () => {
      historyRead.current?.abort();
      ++historyGeneration.current;
    };
  }, [readHistory, visible]);

  useEffect(() => {
    if (
      visible &&
      !status &&
      !statusError &&
      statusRead.current?.signal.aborted
    )
      setReload((previous) => previous + 1);
  }, [visible, status, statusError]);

  const awaitingUpdate = (payment: PaymentView) =>
    awaitingConfirmation(payment) ||
    (watchingNativeCallbacks && awaitingCallback(payment));
  const recoveredPending = recoveryRecordsList.some(awaitingUpdate);
  const hasUnconfirmed = recoveredPending || !!page?.items.some(awaitingUpdate);
  const recoveringRequest = draft?.frozen?.request_id;
  useEffect(() => {
    if (stoppingTracking !== recoveringRequest) setStoppingTracking(undefined);
  }, [stoppingTracking, recoveringRequest]);
  const outstanding = Object.entries(recoveryRecords)
    .filter(([, payment]) => awaitingUpdate(payment))
    .map(([requestId, payment]) => ({
      requestId,
      connectionId: payment.connection_id,
    }));
  if (
    recoveringRequest &&
    !outstanding.some((item) => item.requestId === recoveringRequest)
  )
    outstanding.push({ requestId: recoveringRequest, connectionId: selected });
  const trackedRequest = outstanding.length > 0;
  useEffect(() => {
    if (
      noticeRequest.current &&
      recoveryRecords[noticeRequest.current]?.state === "not_sent"
    )
      setNotice((previous) =>
        previous === "recorded" ? "not_sent" : previous,
      );
  }, [recoveryRecords]);
  useEffect(() => {
    const requestId = draft?.frozen?.request_id;
    const recorded = [
      ...(page?.items ?? []),
      ...Object.values(recoveryRecords),
    ].find(
      (payment) =>
        payment.connection_id === selected && payment.request_id === requestId,
    );
    if (!requestId || busy || !recorded) return;
    noticeRequest.current = requestId;
    focusAdd.current = !!document
      .getElementById(`${id}-amount`)
      ?.closest("form")
      ?.contains(document.activeElement);
    setDraft((previous) =>
      previous?.frozen?.request_id === requestId ? undefined : previous,
    );
    setConfirmation((previous) =>
      previous?.body.request_id === requestId ? undefined : previous,
    );
    setNotice(recorded.state === "not_sent" ? "not_sent" : "recorded");
  }, [draft?.frozen, busy, page, recoveryRecords, selected, id]);

  useEffect(() => {
    if (
      !visible ||
      (!hasUnconfirmed && !trackedRequest) ||
      loading ||
      busy ||
      automaticRefreshes >= HISTORY_AUTO_REFRESH_LIMIT
    )
      return;
    const timer = setTimeout(() => {
      setAutomaticRefreshes((previous) => previous + 1);
      const target = outstanding[pollPosition.current % outstanding.length];
      if (target) ++pollPosition.current;
      void readHistory(
        historyCursor.current,
        false,
        target?.requestId,
        target?.connectionId,
      );
    }, 10_000);
    return () => clearTimeout(timer);
  }, [
    visible,
    hasUnconfirmed,
    trackedRequest,
    loading,
    busy,
    automaticRefreshes,
    page,
    recoveryRecords,
    recoveringRequest,
    selected,
    watchingNativeCallbacks,
    readHistory,
  ]);

  useEffect(() => {
    if (draft && !draft.frozen && !draft.testCase)
      document.getElementById(`${id}-reference`)?.focus();
    else if (!draft && focusAdd.current) {
      focusAdd.current = false;
      const restoreFocus = () => {
        const add = document.getElementById(`${id}-add`);
        const target =
          add && !add.matches(":disabled, [aria-disabled='true']")
            ? add
            : document.getElementById(`${id}-heading`);
        target?.focus();
      };
      restoreFocus();
      // Run again after a closing dialog restores its removed opener.
      queueMicrotask(restoreFocus);
    }
  }, [draft?.requestId, draft?.frozen]);

  async function history(
    cursor?: string,
    afterMutation = false,
    originalRequest?: string,
  ) {
    if ((!afterMutation && (loading || busy)) || !paymentPath) return;
    const target =
      !cursor && !afterMutation && !originalRequest
        ? outstanding[pollPosition.current % outstanding.length]
        : undefined;
    if (target) ++pollPosition.current;
    await readHistory(
      cursor,
      afterMutation,
      originalRequest ?? target?.requestId,
      target?.connectionId,
    );
  }

  async function copy(value: string) {
    const current = generation.current;
    try {
      await navigator.clipboard.writeText(value);
      if (current === generation.current) setNotice("copied");
    } catch {
      if (current === generation.current) setNotice("copy_failed");
    }
  }

  async function refreshFeePolicy(current: number) {
    const controller = new AbortController();
    statusRead.current?.abort();
    statusRead.current = controller;
    setStatusError(false);
    try {
      const next = await boundedRequest(controller, 8_000, () =>
        client.request<PaymentStatus>(
          `${path}/status`,
          undefined,
          "GET",
          controller.signal,
        ),
      );
      if (current !== generation.current || controller.signal.aborted) return;
      setStatus(next);
      setPolicyStale(false);
      return next;
    } catch {
      if (current === generation.current) setStatusError(true);
    }
  }

  async function send() {
    if (connection && connection.expires_at <= Date.now() / 1000) {
      setNow(Date.now());
      setConfirmation(undefined);
      setNotice("route_expired");
      return;
    }
    if (
      connection?.approved_at !== undefined &&
      connection.approved_at > Date.now() / 1000
    ) {
      setNow(Date.now());
      setConfirmation(undefined);
      setNotice("route_not_active");
      return;
    }
    if (
      !confirmation ||
      !!draft?.frozen ||
      !canCall ||
      sending.current ||
      !active ||
      !connection ||
      connection.expires_at <= Date.now() / 1000
    )
      return;
    const command = confirmation;
    const current = generation.current;
    const controller = new AbortController();
    createCall.current = controller;
    sending.current = true;
    setAutomaticRefreshes(0);
    setBusy(true);
    setNotice(undefined);
    historyRead.current?.abort();
    ++historyGeneration.current;
    setLoading(false);
    try {
      const next = await refreshFeePolicy(current);
      if (current !== generation.current) return;
      if (!next) {
        setPolicyStale(true);
        setConfirmation(undefined);
        return;
      }
      const latest = next.connections.find((item) => item.id === selected);
      if (!next.enabled || !latest) {
        setConfirmation(undefined);
        setNotice("options_unavailable");
        return;
      }
      if (
        (latest.fee_mode ?? "DEDUCT") !== (command.body.fee_mode ?? "DEDUCT")
      ) {
        setConfirmation(undefined);
        setNotice("fee_policy_changed");
        return;
      }
      if (
        latest.receipt_reference_required &&
        !isPaymentReceiptReference(command.body.business_reference)
      ) {
        setConfirmation(undefined);
        setNotice("invalid_receipt_reference");
        return;
      }
      if (latest.expires_at <= Date.now() / 1000) {
        setConfirmation(undefined);
        setNotice("route_expired");
        return;
      }
      if (
        latest.approved_at !== undefined &&
        latest.approved_at > Date.now() / 1000
      ) {
        setConfirmation(undefined);
        setNotice("route_not_active");
        return;
      }
      setDraft((previous) => previous && { ...previous, frozen: command.body });
      const result = await boundedRequest(
        controller,
        ((latest.create_timeout_seconds ?? 15) + 15) * 1000,
        () =>
          client.request<PaymentView>(
            paymentPath,
            command.body,
            "POST",
            controller.signal,
          ),
      );
      if (current !== generation.current) return;
      setDraft(undefined);
      setConfirmation(undefined);
      if (
        result.connection_id === selected &&
        (!result.request_id || result.request_id === command.body.request_id)
      )
        rememberRecord(command.body.request_id, result);
      noticeRequest.current = command.body.request_id;
      setNotice(result.state === "not_sent" ? "not_sent" : "recorded");
      await readHistory(undefined, true);
    } catch (error) {
      if (current === generation.current) {
        const deadlineExpired = requestTimedOut(controller);
        const rejection =
          !deadlineExpired && error instanceof ApiError
            ? error.status === 422 &&
              error.message === "PAYMENT_FEE_POLICY_CHANGED"
              ? "fee_policy_changed"
              : error.status === 409 &&
                  error.message === "PAYMENT_REFERENCE_EXISTS"
                ? "reference_exists"
                : error.status === 409 &&
                    error.message === "PAYMENT_RETRY_UNAVAILABLE"
                  ? "retry_unavailable"
                  : error.status === 422 &&
                      error.message === "PAYMENT_INPUT_INVALID"
                    ? "input_invalid"
                    : error.status === 429 &&
                        error.message === "PAYMENT_TEST_LIMIT"
                      ? "test_limit"
                      : error.status === 403 &&
                          error.message === "PAYMENT_ROUTE_NOT_ACTIVE"
                        ? "route_not_active"
                        : error.status === 403 &&
                            error.message === "PAYMENT_ROUTE_EXPIRED"
                          ? "route_expired"
                          : error.status === 409 &&
                              error.message ===
                                "PAYMENT_APPLICATION_UNAVAILABLE"
                            ? "application_unavailable"
                            : error.status === 503 &&
                                error.message === "PAYMENT_NOT_DISPATCHED"
                              ? "not_dispatched"
                              : undefined
            : undefined;
        if (rejection) {
          setDraft(
            (previous) => previous && { ...previous, frozen: undefined },
          );
          setConfirmation(undefined);
          setNotice(rejection);
          if (rejection === "fee_policy_changed") {
            setPolicyStale(true);
            await refreshFeePolicy(current);
          }
        } else {
          setNotice(deadlineExpired ? "request_timeout" : "uncertain");
          setConfirmation(undefined);
          setBusy(false);
          sending.current = false;
          void readHistory(undefined, true, command.body.request_id);
        }
        if (
          rejection &&
          ["application_unavailable", "not_dispatched"].includes(rejection)
        )
          await history(undefined, true);
      }
    } finally {
      if (createCall.current === controller) createCall.current = undefined;
      if (current === generation.current) {
        sending.current = false;
        setBusy(false);
      }
    }
  }

  const route = (mode: PaymentConnectionView["mode"]) =>
    mode === "servinexa_makuta"
      ? text(
          "Servinexa’s own MAKUTA account",
          "Compte MAKUTA propre à Servinexa",
        )
      : text(
          "Merchant-owned API (not customer MAKUTA credentials)",
          "API du marchand (sans identifiants MAKUTA du client)",
        );
  const feeDescription = (mode: CreatePayment["fee_mode"]) =>
    mode === "ADD"
      ? text(
          "Fees are added to the customer's payment. The customer pays the entered amount plus provider fees; the merchant receives the entered amount.",
          "Les frais s’ajoutent au paiement du client. Le client paie le montant saisi plus les frais du prestataire ; le marchand reçoit le montant saisi.",
        )
      : text(
          "Fees are deducted from the merchant's proceeds. The customer pays only the entered amount; the merchant receives that amount minus provider fees.",
          "Les frais sont déduits du montant reçu par le marchand. Le client paie uniquement le montant saisi ; le marchand reçoit ce montant moins les frais du prestataire.",
        );
  function retry(payment: PaymentView) {
    if (
      !canCall ||
      !connection ||
      busy ||
      draft ||
      confirmation ||
      payment.state !== "not_sent" ||
      payment.retry_eligible !== true ||
      payment.connection_id !== connection.id
    )
      return;
    setNotice(undefined);
    setDraft({
      requestId: crypto.randomUUID().replaceAll("-", ""),
      retryOf: payment.id,
      reference: payment.business_reference,
      amount: decimal(payment, fr),
      currency: payment.currency,
      operator: payment.operator,
      phone: "",
      reason: "",
      email: "",
    });
  }
  function renderRecord(payment: PaymentView) {
    return (
      <PaymentRecord
        key={payment.id}
        payment={payment}
        route={route(payment.mode)}
        canCall={
          !!canCall && !busy && !draft && payment.connection_id === selected
        }
        onCopy={copy}
        onRetry={() => retry(payment)}
      />
    );
  }
  const messages = {
    tracking_stopped: text(
      "Local tracking stopped. This did not cancel the payment: its outcome remains unknown and it may still process. Do not start a replacement payment. Server-side duplicate protections remain.",
      "Le suivi local est arrêté. Ceci n’a pas annulé le paiement : son résultat reste inconnu et il peut encore être traité. Ne lancez pas de paiement de remplacement. Les protections contre les doublons côté serveur restent en place.",
    ),
    not_sent: text(
      "This request was not sent to the provider. No payment confirmation is pending for this attempt. If Retry is available, review a new request and explicitly confirm initiation; nothing is resent automatically.",
      "Cette demande n’a pas été envoyée au prestataire. Aucune confirmation de paiement n’est attendue pour cette tentative. Si Réessayer est disponible, examinez une nouvelle demande et confirmez explicitement son lancement ; aucun renvoi n’est automatique.",
    ),
    request_timeout: text(
      "The initiation response timed out. The outcome is unknown, not a cancelled or failed payment. The original request stays protected while the platform recovers it automatically through read-only records. Do not start a replacement payment.",
      "Le délai de réponse du lancement est dépassé. Le résultat est inconnu, ce qui ne signifie pas un paiement annulé ou échoué. La demande d’origine reste protégée pendant sa récupération automatique à partir des enregistrements en lecture seule. Ne lancez pas de paiement de remplacement.",
    ),
    input_invalid: text(
      "This request was rejected before contacting the provider. Correct the test inputs and review again, or cancel.",
      "Cette demande a été rejetée avant tout contact avec le prestataire. Corrigez les données de test et examinez-la à nouveau, ou annulez.",
    ),
    invalid_receipt_reference: text(
      "Enter the receiver-issued charge UUID. This receipt-enabled connection requires it as the business reference; do not generate or invent one.",
      "Saisissez l’UUID de la charge émis par le destinataire. Cette connexion avec reçu l’exige comme référence métier ; ne le générez pas et n’en inventez pas.",
    ),
    fee_policy_changed: text(
      "The fee policy changed. This request was not sent. Review the updated fee policy and confirm again.",
      "La politique de frais a changé. Cette demande n’a pas été envoyée. Examinez la nouvelle politique de frais et confirmez à nouveau.",
    ),
    test_limit: text(
      "A UAT initiation limit was reached before a provider call. Minute/day initiation limits reset with their windows; the retained-payment cap does not reset. Contact the workspace operator for this permanent cap: waiting will not clear it. Automatic status checks have separate quotas and do not consume initiation limits. Cancel or review only after the applicable limit allows it.",
      "Une limite de lancement UAT a été atteinte avant tout appel au prestataire. Les limites de lancement par minute/jour se réinitialisent à la fin de leur période ; le plafond de paiements conservés ne se réinitialise pas. Contactez l’opérateur de l’espace pour ce plafond permanent : attendre ne le lèvera pas. Les contrôles automatiques du statut ont des quotas séparés et ne consomment pas les limites de lancement. Annulez ou réexaminez uniquement lorsque la limite applicable le permet.",
    ),
    route_expired: text(
      "UAT approval expired. Provider calls are unavailable. Keep any unresolved request unchanged and ask the workspace operator to renew the route before testing again; otherwise cancel the unsent draft.",
      "L’approbation UAT a expiré. Les appels au prestataire sont indisponibles. Conservez toute demande non résolue sans la modifier et demandez à l’opérateur de l’espace de renouveler la connexion avant un nouveau test ; sinon, annulez le brouillon non envoyé.",
    ),
    route_not_active: text(
      "UAT approval is not active yet. Payment initiation is unavailable until its approved start time. Keep your draft and wait, or cancel the unsent draft; existing payments continue automatic confirmation.",
      "L’approbation UAT n’est pas encore active. Le lancement d’un paiement est indisponible jusqu’à sa date de début approuvée. Conservez votre brouillon et patientez, ou annulez le brouillon non envoyé ; la confirmation automatique des paiements existants se poursuit.",
    ),
    application_unavailable: text(
      "The application is unavailable; this new request was not sent. Cancel and ask the workspace operator to restore application access before testing again.",
      "L’application est indisponible ; cette nouvelle demande n’a pas été envoyée. Annulez et demandez à l’opérateur de l’espace de rétablir l’accès à l’application avant un nouveau test.",
    ),
    not_dispatched: text(
      "This new request was rejected before dispatch. Correct the test inputs and review again, or cancel and ask the workspace operator to check the payment connection.",
      "Cette nouvelle demande a été rejetée avant son envoi. Corrigez les données de test et examinez-la à nouveau, ou annulez et demandez à l’opérateur de l’espace de contrôler la connexion de paiement.",
    ),
    retry_unavailable: text(
      "This retry was rejected before a provider call. The original payment is no longer eligible. Cancel and follow its automatic confirmation in history; do not create a replacement.",
      "Ce nouvel essai a été rejeté avant tout appel au prestataire. Le paiement d’origine n’est plus admissible. Annulez et suivez sa confirmation automatique dans l’historique ; ne créez pas de remplacement.",
    ),
    invalid_email: text(
      "Enter a valid test email with a dotted domain, for example user@example.test.",
      "Saisissez un e-mail de test valide avec un domaine contenant un point, par exemple user@example.test.",
    ),
    invalid_phone: text(
      "Enter a valid approved test phone number. Ambiguous card-like numbers, PANs, card numbers and PINs are not allowed.",
      "Saisissez un téléphone de test approuvé valide. Les numéros ambigus ressemblant à une carte, les PAN, les numéros de carte et les codes PIN sont interdits.",
    ),
    invalid_reason: text(
      "MAKUTA payment reasons must contain only letters A-Z, a-z and digits 0-9, with no spaces or special characters (1-160 characters).",
      "Les motifs de paiement MAKUTA doivent contenir uniquement les lettres A-Z, a-z et les chiffres 0-9, sans espaces ni caractères spéciaux (1 à 160 caractères).",
    ),
    reference_exists: text(
      "This business reference already belongs to a payment. This new request was not sent. Inspect history; edit the reference only for a genuinely different payment, or cancel.",
      "Cette référence métier appartient déjà à un paiement. Cette nouvelle demande n’a pas été envoyée. Consultez l’historique ; modifiez la référence uniquement pour un paiement réellement différent, ou annulez.",
    ),
    uncertain: text(
      "Outcome uncertain. Do not create a replacement payment. Confirmation is automatic when the provider transaction can be identified. Recovery reads only the original request record; financial creates are never resent.",
      "Résultat incertain. Ne créez pas de paiement de remplacement. La confirmation est automatique lorsque la transaction du prestataire peut être identifiée. La récupération consulte uniquement l’enregistrement de la demande d’origine ; aucun paiement n’est renvoyé.",
    ),
    recorded: text(
      "Request recorded. The platform confirms the provider outcome automatically. Pending, unknown or a callback alone is not proof of payment; do not create a replacement.",
      "Demande enregistrée. La plateforme confirme automatiquement le résultat auprès du prestataire. Un statut en attente ou inconnu, ou une notification seule, ne prouve pas le paiement ; ne créez pas de remplacement.",
    ),
    invalid: text(
      "Enter a positive exact amount using the configured currency precision.",
      "Saisissez un montant positif exact selon la précision de la devise configurée.",
    ),
    options_unavailable: text(
      "Select an available currency and payment operator before reviewing.",
      "Sélectionnez une devise et un opérateur de paiement disponibles avant de vérifier.",
    ),
    copied: text("ID copied.", "Identifiant copié."),
    copy_failed: text(
      "Copy unavailable. Select the ID to copy it.",
      "Copie indisponible. Sélectionnez l’identifiant pour le copier.",
    ),
  };

  const connectionSelector = status && status.connections.length > 0 && (
    <div className={mergeClasses(styles.field, styles.connectionField)}>
      <Label htmlFor={`${id}-connection`}>
        {text("Connection", "Connexion")}
      </Label>
      <Select
        id={`${id}-connection`}
        aria-label={text("UAT payment connection", "Connexion de paiement UAT")}
        value={selected}
        disabled={busy || !!draft || !!confirmation}
        onChange={(event) => {
          setSelected(event.target.value);
          setNotice(undefined);
        }}
      >
        {status.connections.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </Select>
    </div>
  );
  const connectionDetails = connection && (
    <div className={styles.fields}>
      {status?.connections.length === 1 && connectionSelector}
      <details>
        <summary>
          {text(
            "Connection technical details",
            "Détails techniques de la connexion",
          )}
        </summary>
        <p>
          {text("Account route: ", "Acheminement : ")}
          {route(connection.mode)}
        </p>
        <p>
          {text("UAT approval expires: ", "Expiration de l’approbation UAT : ")}
          {date(connection.expires_at)}
        </p>
        <p>
          {text("Connection ID: ", "Identifiant de connexion : ")}
          <code>{connection.id}</code>
        </p>
        <Button type="button" onClick={() => void copy(connection.id)}>
          {text("Copy connection ID", "Copier l’identifiant de connexion")}
        </Button>
      </details>
      <details>
        <summary>
          {text("How results update", "Actualisation des résultats")}
        </summary>
        <p>
          {text(
            "For pending or unknown payments, provider confirmation runs automatically on the platform. While visible, recorded history refreshes every 10 seconds for up to 12 refreshes, then pauses until you confirm another UAT payment. Manual refresh remains available. Outstanding requests are checked one at a time in rotation. Refreshing records never calls a provider or resends a payment. Recovery follows the connection policy: merchant APIs may use daily read-only checks; paused Servinexa MAKUTA checks may resume on a fresh matching provider callback. Delays never prove payment success or failure.",
            "Pour les paiements en attente ou inconnus, la confirmation auprès du prestataire s’effectue automatiquement sur la plateforme. Lorsque cette vue est visible, l’historique enregistré est actualisé toutes les 10 secondes, jusqu’à 12 actualisations, puis s’arrête jusqu’à ce que vous confirmiez un autre paiement UAT. L’actualisation manuelle reste disponible. Les demandes en attente sont consultées une par une, à tour de rôle. Actualiser les enregistrements n’appelle jamais un prestataire et ne renvoie aucun paiement. La reprise suit la politique de connexion : les API des marchands peuvent faire l’objet de contrôles quotidiens en lecture seule ; les contrôles Servinexa MAKUTA suspendus peuvent reprendre après une nouvelle notification correspondante du prestataire. Un délai ne prouve ni la réussite ni l’échec du paiement.",
          )}
        </p>
      </details>
    </div>
  );
  const emailRequired =
    connection?.mode === "servinexa_makuta" &&
    draft?.operator === "DRC_VISA_CNP";
  const reasonInvalid =
    connection?.mode === "servinexa_makuta" &&
    draft?.reasonValidated === true &&
    !isMakutaPaymentReason(draft.reason);
  const emailField = draft && connection && (
    <div className={styles.field}>
      <Label htmlFor={`${id}-email`} required={emailRequired}>
        {text("Email", "E-mail")}
      </Label>
      <Input
        id={`${id}-email`}
        aria-label={text(
          connection.mode === "servinexa_makuta"
            ? "Test email (required for card checkout)"
            : "Test email (optional)",
          connection.mode === "servinexa_makuta"
            ? "E-mail de test (obligatoire pour le paiement par carte)"
            : "E-mail de test (facultatif)",
        )}
        aria-describedby={`${id}-email-help`}
        type="email"
        pattern={"[^\\s@]+@[^\\s@]+\\.[^\\s@]+"}
        title={messages.invalid_email}
        aria-invalid={notice === "invalid_email"}
        required={emailRequired}
        disabled={!canCall || busy || !!draft.frozen}
        maxLength={254}
        autoComplete="off"
        value={draft.email}
        onChange={(event) => setDraft({ ...draft, email: event.target.value })}
      />
      <span id={`${id}-email-help`} className={styles.visuallyHidden}>
        {emailRequired
          ? text(
              "Required for card checkout",
              "Obligatoire pour le paiement par carte",
            )
          : text("Optional", "Facultatif")}
      </span>
    </div>
  );

  const panel = (
    <section
      className={mergeClasses(styles.panel, "payment-test-panel")}
      aria-labelledby={`${id}-heading`}
    >
      <header className={mergeClasses(styles.header, "payment-test-header")}>
        <h3 id={`${id}-heading`} tabIndex={-1}>
          {text("Test a payment", "Tester un paiement")}
        </h3>
        <Badge>{text("UAT only", "UAT uniquement")}</Badge>
      </header>
      {!admin && (
        <p>
          {text(
            "Read-only. Only a workspace Developer (admin) may make provider calls.",
            "Lecture seule. Seul le Développeur de l’espace (admin) peut appeler le prestataire.",
          )}
        </p>
      )}
      {statusError && (
        <MessageBar intent="error" role="status">
          {text(
            "Payment settings unavailable.",
            "Configuration des paiements indisponible.",
          )}
        </MessageBar>
      )}
      {statusError && (
        <Button
          type="button"
          onClick={() =>
            policyStale
              ? void refreshFeePolicy(generation.current)
              : setReload((value) => value + 1)
          }
        >
          {text(
            "Reload payment settings",
            "Recharger la configuration des paiements",
          )}
        </Button>
      )}
      {!status && !statusError && (
        <p role="status">
          {text(
            "Loading payment settings…",
            "Chargement de la configuration des paiements…",
          )}
        </p>
      )}
      {status && !status.enabled && (
        <p role="status">
          {text(
            "Payments are disabled on this deployment.",
            "Les paiements sont désactivés sur ce déploiement.",
          )}
        </p>
      )}
      {status?.enabled && status.connections.length === 0 && (
        <p>
          {text(
            "No UAT payment connection has been approved.",
            "Aucune connexion de paiement UAT n’a été approuvée.",
          )}
        </p>
      )}
      {status?.enabled && status.connections.length > 0 && (
        <>
          {status.connections.length > 1 && connectionSelector}
          {connection && (
            <>
              {expired && (
                <MessageBar intent="warning">
                  {text(
                    "UAT approval expired. Provider calls are unavailable.",
                    "L’approbation UAT a expiré. Les appels au prestataire sont indisponibles.",
                  )}
                </MessageBar>
              )}
              {notYetActive && !expired && (
                <MessageBar intent="warning" role="status">
                  {messages.route_not_active}
                  {text(" Approved start: ", " Début approuvé : ")}
                  {date(connection.approved_at!)}
                </MessageBar>
              )}
              {connection.mode === "servinexa_makuta" && (
                <section
                  className={styles.fields}
                  aria-labelledby={`${id}-dev-heading`}
                >
                  <h4
                    id={`${id}-dev-heading`}
                    className={styles.visuallyHidden}
                  >
                    {text("MAKUTA DEV test", "Test MAKUTA DEV")}
                  </h4>
                  <div className={styles.field}>
                    <Label htmlFor={`${id}-workbook-case`}>
                      {text("Test scenario", "Scénario de test")}
                    </Label>
                    <Select
                      id={`${id}-workbook-case`}
                      value={selectedCase}
                      disabled={
                        !canCall ||
                        busy ||
                        !!confirmation ||
                        (!!draft && (!draft.testCase || !!draft.frozen))
                      }
                      onChange={(event) => {
                        const chosen = makutaDevCases.find(
                          (item) => item[0] === event.target.value,
                        );
                        if (
                          !canCall ||
                          busy ||
                          (draft && (!draft.testCase || draft.frozen)) ||
                          confirmation ||
                          !chosen ||
                          !connection.operators.includes(
                            makutaCaseOperator(chosen[0]),
                          ) ||
                          !connection.currencies.length
                        )
                          return;
                        const requestId = crypto
                          .randomUUID()
                          .replaceAll("-", "");
                        setNotice(undefined);
                        setDraft({
                          requestId,
                          testCase: chosen[0],
                          reference: connection.receipt_reference_required
                            ? (draft?.reference ?? "")
                            : `MAKUTA-${chosen[0]}-${requestId}`,
                          reason: `MAKUTADEV${chosen[0].replace(/[^A-Za-z0-9]/g, "")}`,
                          amount: draft?.amount ?? "",
                          phone: draft?.phone ?? "",
                          email: draft?.email ?? "",
                          currency:
                            draft?.currency ?? connection.currencies[0]!.code,
                          operator: makutaCaseOperator(chosen[0]),
                        });
                      }}
                    >
                      <option value="">
                        {text("Choose a scenario", "Choisissez un scénario")}
                      </option>
                      {makutaDevCases.map(([caseId, label]) => (
                        <option
                          key={caseId}
                          value={caseId}
                          disabled={
                            !connection.operators.includes(
                              makutaCaseOperator(caseId),
                            )
                          }
                        >
                          {caseId} · {label}
                        </option>
                      ))}
                    </Select>
                  </div>
                  {workbookCase && (
                    <>
                      {caseAnnotation && (
                        <MessageBar intent="warning">
                          {caseAnnotation}
                        </MessageBar>
                      )}
                    </>
                  )}
                </section>
              )}
              {!workbookCase && (
                <Button
                  id={`${id}-add`}
                  type="button"
                  disabled={
                    !canCall ||
                    busy ||
                    !!draft ||
                    !!confirmation ||
                    connection.currencies.length === 0 ||
                    connection.operators.length === 0
                  }
                  onClick={() => {
                    setNotice(undefined);
                    setDraft({
                      requestId: crypto.randomUUID().replaceAll("-", ""),
                      reference: "",
                      amount: "",
                      phone: "",
                      reason: "",
                      email: "",
                      currency: connection.currencies[0]!.code,
                      operator: connection.operators[0]!,
                    });
                  }}
                >
                  {text("Add UAT payment", "Ajouter un paiement UAT")}
                </Button>
              )}
              {draft && (
                <form
                  className={styles.form}
                  onInvalidCapture={(event) => {
                    if (event.target instanceof HTMLInputElement) {
                      const details = event.target.closest("details");
                      if (details) details.open = true;
                    }
                    if (
                      event.target instanceof HTMLInputElement &&
                      event.target.id === `${id}-reference` &&
                      connection.receipt_reference_required
                    )
                      setNotice("invalid_receipt_reference");
                    if (
                      event.target instanceof HTMLInputElement &&
                      event.target.id === `${id}-email`
                    )
                      setNotice("invalid_email");
                    if (
                      event.target instanceof HTMLInputElement &&
                      event.target.id === `${id}-reason` &&
                      connection.mode === "servinexa_makuta"
                    ) {
                      setDraft(
                        (previous) =>
                          previous && { ...previous, reasonValidated: true },
                      );
                      setNotice("invalid_reason");
                    }
                  }}
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!canCall || busy || draft.frozen) return;
                    if (
                      connection.receipt_reference_required &&
                      !isPaymentReceiptReference(draft.reference)
                    ) {
                      setNotice("invalid_receipt_reference");
                      return;
                    }
                    const currency = connection.currencies.find(
                      (item) => item.code === draft.currency,
                    );
                    if (
                      !currency ||
                      !connection.operators.includes(draft.operator)
                    ) {
                      setNotice("options_unavailable");
                      return;
                    }
                    const minor = minorUnits(
                      draft.amount,
                      currency.minor_unit_exponent,
                    );
                    if (!minor) {
                      setNotice("invalid");
                      return;
                    }
                    if (
                      draft.email &&
                      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email)
                    ) {
                      setNotice("invalid_email");
                      return;
                    }
                    if (!isPaymentPhoneNumber(draft.phone)) {
                      setNotice("invalid_phone");
                      return;
                    }
                    if (
                      connection.mode === "servinexa_makuta" &&
                      !isMakutaPaymentReason(draft.reason)
                    ) {
                      setDraft({ ...draft, reasonValidated: true });
                      setNotice("invalid_reason");
                      return;
                    }
                    setNotice(undefined);
                    setConfirmation({
                      kind: "create",
                      body: {
                        request_id: draft.requestId,
                        ...(draft.retryOf ? { retry_of: draft.retryOf } : {}),
                        business_reference: draft.reference,
                        amount_minor: minor,
                        currency: currency.code,
                        minor_unit_exponent: currency.minor_unit_exponent,
                        ...(connection.fee_mode === "ADD"
                          ? { fee_mode: "ADD" as const }
                          : {}),
                        operator: draft.operator,
                        account_number: draft.phone,
                        reason: draft.reason,
                        ...(draft.email ? { email: draft.email } : {}),
                        confirmProviderCalls: true,
                      },
                    });
                  }}
                >
                  <fieldset
                    className={mergeClasses(
                      styles.fields,
                      draft.testCase ? styles.testFields : undefined,
                    )}
                    disabled={!canCall || busy || !!draft.frozen}
                  >
                    <legend
                      className={
                        draft.testCase ? styles.visuallyHidden : undefined
                      }
                    >
                      {draft.retryOf
                        ? text(
                            "Retry proven-not-sent UAT payment",
                            "Réessayer un paiement UAT dont le non-envoi est confirmé",
                          )
                        : draft.testCase
                          ? text("Test details", "Données de test")
                          : text("New UAT payment", "Nouveau paiement UAT")}
                    </legend>
                    {draft.retryOf && (
                      <p>
                        {text(
                          "This is a new request for a proven-not-sent payment. Original history is retained. The business reference is fixed; enter the phone number and reason again.",
                          "Ceci est une nouvelle demande pour un paiement dont le non-envoi est confirmé. L’historique d’origine est conservé. La référence métier est fixe ; saisissez à nouveau le téléphone et le motif.",
                        )}
                      </p>
                    )}
                    {(!draft.testCase ||
                      connection.receipt_reference_required) && (
                      <>
                        <Label htmlFor={`${id}-reference`}>
                          {connection.receipt_reference_required
                            ? text(
                                "Receiver-issued charge UUID",
                                "UUID de la charge émis par le destinataire",
                              )
                            : text("Business reference", "Référence métier")}
                        </Label>
                        <Input
                          id={`${id}-reference`}
                          required
                          readOnly={!!draft.retryOf}
                          maxLength={
                            connection.receipt_reference_required ? 36 : 128
                          }
                          pattern={
                            connection.receipt_reference_required
                              ? "[A-Fa-f0-9]{8}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{12}"
                              : "[A-Za-z0-9][A-Za-z0-9_.:\\-]*"
                          }
                          aria-invalid={notice === "invalid_receipt_reference"}
                          aria-describedby={
                            connection.receipt_reference_required
                              ? `${id}-reference-help`
                              : undefined
                          }
                          value={draft.reference}
                          onChange={(event) => {
                            setDraft({
                              ...draft,
                              reference: event.target.value,
                            });
                            if (
                              notice === "invalid_receipt_reference" &&
                              isPaymentReceiptReference(event.target.value)
                            )
                              setNotice(undefined);
                          }}
                        />
                        {connection.receipt_reference_required && (
                          <p
                            id={`${id}-reference-help`}
                            className={styles.muted}
                          >
                            {text(
                              "Required: use the existing charge UUID supplied by the receipt receiver as the business reference. Studio does not create charges or generate charge UUIDs.",
                              "Obligatoire : utilisez comme référence métier l’UUID d’une charge existante fourni par le destinataire du reçu. Studio ne crée pas de charges et ne génère pas d’UUID de charge.",
                            )}
                          </p>
                        )}
                      </>
                    )}
                    <div className={styles.field}>
                      <Label htmlFor={`${id}-amount`}>
                        {text("Amount", "Montant")}
                      </Label>
                      <Input
                        id={`${id}-amount`}
                        aria-label={text(
                          "Amount (decimal, no grouping)",
                          "Montant (décimal, sans séparateur de milliers)",
                        )}
                        aria-describedby={`${id}-amount-help`}
                        inputMode="decimal"
                        required
                        maxLength={25}
                        value={draft.amount}
                        onChange={(event) =>
                          setDraft({ ...draft, amount: event.target.value })
                        }
                      />
                      <span
                        id={`${id}-amount-help`}
                        className={styles.visuallyHidden}
                      >
                        {text("Decimal places: ", "Décimales : ")}
                        {
                          connection.currencies.find(
                            (item) => item.code === draft.currency,
                          )?.minor_unit_exponent
                        }
                      </span>
                    </div>
                    <div className={styles.field}>
                      <Label htmlFor={`${id}-currency`}>
                        {text("Currency", "Devise")}
                      </Label>
                      <Select
                        id={`${id}-currency`}
                        value={draft.currency}
                        onChange={(event) =>
                          setDraft({ ...draft, currency: event.target.value })
                        }
                      >
                        {!connection.currencies.some(
                          (item) => item.code === draft.currency,
                        ) && (
                          <option value={draft.currency} disabled>
                            {draft.currency}{" "}
                            {text("(unavailable)", "(indisponible)")}
                          </option>
                        )}
                        {connection.currencies.map((item) => (
                          <option key={item.code} value={item.code}>
                            {item.code}
                          </option>
                        ))}
                      </Select>
                    </div>
                    {!draft.testCase && (
                      <>
                        <Label htmlFor={`${id}-operator`}>
                          {text("Payment operator", "Opérateur de paiement")}
                        </Label>
                        <Select
                          id={`${id}-operator`}
                          value={draft.operator}
                          disabled={!!draft.testCase}
                          onChange={(event) =>
                            setDraft({ ...draft, operator: event.target.value })
                          }
                        >
                          {!connection.operators.includes(draft.operator) && (
                            <option value={draft.operator} disabled>
                              {operatorLabel(
                                draft.operator,
                                connection.mode,
                                fr,
                              )}{" "}
                              {text("(unavailable)", "(indisponible)")}
                            </option>
                          )}
                          {connection.operators.map((operator) => (
                            <option key={operator} value={operator}>
                              {operatorLabel(operator, connection.mode, fr)}
                            </option>
                          ))}
                        </Select>
                      </>
                    )}
                    <div
                      className={mergeClasses(
                        styles.field,
                        draft.testCase && !emailRequired
                          ? styles.fullWidth
                          : undefined,
                      )}
                    >
                      <Label htmlFor={`${id}-phone`}>
                        {text("Phone", "Téléphone")}
                      </Label>
                      <Input
                        id={`${id}-phone`}
                        aria-label={text(
                          "Test phone number (not a card number / PAN or PIN)",
                          "Téléphone de test (ni numéro de carte / PAN ni code PIN)",
                        )}
                        type="tel"
                        required
                        maxLength={16}
                        pattern="\+?[1-9][0-9]{7,14}"
                        aria-invalid={notice === "invalid_phone"}
                        aria-describedby={`${id}-phone-help`}
                        autoComplete="off"
                        value={draft.phone}
                        onChange={(event) =>
                          setDraft({ ...draft, phone: event.target.value })
                        }
                      />
                    </div>
                    {!draft.testCase && (
                      <>
                        <Label htmlFor={`${id}-reason`}>
                          {text("Payment reason", "Motif du paiement")}
                        </Label>
                        <Input
                          id={`${id}-reason`}
                          required
                          maxLength={160}
                          pattern={
                            connection.mode === "servinexa_makuta"
                              ? "[A-Za-z0-9]{1,160}"
                              : undefined
                          }
                          aria-invalid={reasonInvalid}
                          aria-describedby={
                            connection.mode === "servinexa_makuta"
                              ? `${id}-reason-help`
                              : undefined
                          }
                          value={draft.reason}
                          onChange={(event) => {
                            const reason = event.target.value;
                            setDraft({
                              ...draft,
                              reason,
                              reasonValidated: true,
                            });
                            if (
                              notice === "invalid_reason" &&
                              isMakutaPaymentReason(reason)
                            )
                              setNotice(undefined);
                          }}
                        />
                        {connection.mode === "servinexa_makuta" && (
                          <p id={`${id}-reason-help`} className={styles.muted}>
                            {text(
                              "Use 1-160 ASCII letters or digits only, without spaces or punctuation.",
                              "Utilisez uniquement 1 à 160 lettres ASCII ou chiffres, sans espaces ni ponctuation.",
                            )}
                          </p>
                        )}
                      </>
                    )}
                    {(!draft.testCase || emailRequired) && emailField}
                  </fieldset>
                  <p id={`${id}-phone-help`} className={styles.visuallyHidden}>
                    {text(
                      "Approved test contacts only. Never enter card numbers or PINs here.",
                      "Contacts de test approuvés uniquement. Ne saisissez jamais de numéro de carte ni de PIN ici.",
                    )}
                  </p>
                  {(!draft.testCase ||
                    (draft.frozen
                      ? draft.frozen.fee_mode
                      : connection.fee_mode) === "ADD") && (
                    <p className={styles.muted}>
                      {feeDescription(
                        draft.frozen
                          ? draft.frozen.fee_mode
                          : connection.fee_mode,
                      )}
                    </p>
                  )}
                  <div className={styles.actions}>
                    <Button
                      type="submit"
                      className="primary"
                      disabled={!canCall || busy || !!draft.frozen}
                    >
                      {text("Review UAT payment", "Examiner le paiement UAT")}
                    </Button>
                    {draft.frozen ? (
                      <>
                        <Button
                          type="button"
                          disabled={!visible || busy || loading}
                          onClick={() =>
                            void history(
                              undefined,
                              false,
                              draft.frozen!.request_id,
                            )
                          }
                        >
                          {text(
                            "Refresh original request (no provider call)",
                            "Actualiser la demande d’origine (sans appel au prestataire)",
                          )}
                        </Button>
                        {canStopTracking && (
                          <Button
                            type="button"
                            disabled={!visible || busy}
                            onClick={() =>
                              setStoppingTracking(draft.frozen!.request_id)
                            }
                          >
                            {text(
                              "Stop tracking this request",
                              "Arrêter le suivi de cette demande",
                            )}
                          </Button>
                        )}
                      </>
                    ) : (
                      <Button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          focusAdd.current = true;
                          setDraft(undefined);
                          setNotice(undefined);
                        }}
                      >
                        {text("Cancel payment", "Annuler le paiement")}
                      </Button>
                    )}
                  </div>
                  <details className={styles.details}>
                    <summary>{text("Details", "Détails")}</summary>
                    {draft.testCase && !emailRequired && emailField}
                    {draft.testCase &&
                      (draft.frozen
                        ? draft.frozen.fee_mode
                        : connection.fee_mode) !== "ADD" && (
                        <p>
                          {feeDescription(
                            draft.frozen
                              ? draft.frozen.fee_mode
                              : connection.fee_mode,
                          )}
                        </p>
                      )}
                    {workbookCase && (
                      <p>
                        {text(
                          "Workbook expectation: ",
                          "Résultat attendu dans le fichier : ",
                        )}
                        {caseExpectation}
                      </p>
                    )}
                    {draft.testCase && (
                      <>
                        <p>
                          {text("Business reference: ", "Référence métier : ")}
                          {draft.reference}
                        </p>
                        <p>
                          {text("Payment reason: ", "Motif du paiement : ")}
                          {draft.reason}
                        </p>
                      </>
                    )}
                    <p>
                      {text("Request ID: ", "Identifiant de demande : ")}
                      <code>{draft.requestId}</code>
                    </p>
                    {draft.retryOf && (
                      <p>
                        {text(
                          "Original payment ID: ",
                          "Identifiant du paiement d’origine : ",
                        )}
                        <code>{draft.retryOf}</code>
                      </p>
                    )}
                    <Button
                      type="button"
                      onClick={() => void copy(draft.requestId)}
                    >
                      {text(
                        "Copy request ID",
                        "Copier l’identifiant de demande",
                      )}
                    </Button>
                    {connectionDetails}
                  </details>
                </form>
              )}
              {notice && (
                <MessageBar
                  role="status"
                  intent={
                    ["copied", "copy_failed", "recorded"].includes(notice)
                      ? "info"
                      : "warning"
                  }
                >
                  {messages[notice]}
                </MessageBar>
              )}
              {recoveryRecordsList.some(
                (record) =>
                  !page?.items.some((payment) => payment.id === record.id),
              ) && (
                <section
                  className={styles.fields}
                  aria-labelledby={`${id}-tracked-heading`}
                >
                  <h4 id={`${id}-tracked-heading`}>
                    {text(
                      recoveryRecordsList.length > 1
                        ? "Tracked UAT payments"
                        : "Tracked UAT payment",
                      recoveryRecordsList.length > 1
                        ? "Paiements UAT suivis"
                        : "Paiement UAT suivi",
                    )}
                  </h4>
                  {recoveryRecordsList
                    .filter(
                      (record) =>
                        !page?.items.some(
                          (payment) => payment.id === record.id,
                        ),
                    )
                    .map((record) => (
                      <div key={record.id} className={styles.fields}>
                        <p>
                          {text("Connection: ", "Connexion : ")}
                          {status.connections.find(
                            (item) => item.id === record.connection_id,
                          )?.name ??
                            text("Previous connection", "Connexion précédente")}
                        </p>
                        <p>
                          {record.state === "not_sent"
                            ? text(
                                "This unsent attempt is shown separately from paginated history. Any eligible Retry requires a new request and explicit initiation confirmation.",
                                "Cette tentative non envoyée est affichée séparément de l’historique paginé. Tout nouvel essai admissible nécessite une nouvelle demande et une confirmation explicite de son lancement.",
                              )
                            : text(
                                "This request is tracked separately from paginated history. Its recorded status updates during bounded automatic refresh or when you refresh history manually, without resending the payment.",
                                "Cette demande est suivie séparément de l’historique paginé. Son statut enregistré s’actualise pendant l’actualisation automatique limitée ou lorsque vous actualisez l’historique manuellement, sans renvoyer le paiement.",
                              )}
                        </p>
                        {renderRecord(record)}
                      </div>
                    ))}
                </section>
              )}
              <details
                className={mergeClasses(styles.history, styles.details)}
                open={
                  !!page?.items.length ||
                  historyError ||
                  recoveryError ||
                  (automaticRefreshes >= HISTORY_AUTO_REFRESH_LIMIT &&
                    (hasUnconfirmed || !!trackedRequest))
                }
              >
                <summary>
                  <span>{text("History", "Historique")}</span>
                  {page ? ` (${number(page.total)})` : ""}
                </summary>
                <section
                  className={styles.fields}
                  aria-labelledby={`${id}-history-heading`}
                >
                  <div className={styles.historyHeader}>
                    <h4
                      id={`${id}-history-heading`}
                      className={styles.visuallyHidden}
                    >
                      {text(
                        "UAT payment history",
                        "Historique des paiements UAT",
                      )}
                    </h4>
                    {!loading &&
                      automaticRefreshes >= HISTORY_AUTO_REFRESH_LIMIT &&
                      (hasUnconfirmed || trackedRequest) && (
                        <MessageBar intent="info" role="status">
                          {text(
                            "Automatic history refresh is paused. Use Refresh history to load the latest recorded status.",
                            "L’actualisation automatique de l’historique est en pause. Utilisez Actualiser l’historique pour consulter le dernier statut enregistré.",
                          )}
                        </MessageBar>
                      )}
                    {page && (
                      <p className={styles.muted}>
                        {text(
                          "Total recorded payments: ",
                          "Total des paiements enregistrés : ",
                        )}
                        {number(page.total)}
                      </p>
                    )}
                    <div className={styles.actions}>
                      <Button
                        type="button"
                        disabled={loading || busy}
                        aria-label={text(
                          older
                            ? "Back to latest payments"
                            : "Refresh history (no provider call)",
                          older
                            ? "Retour aux derniers paiements"
                            : "Actualiser l’historique (sans appel au prestataire)",
                        )}
                        onClick={() => void history()}
                      >
                        {text(
                          older ? "Latest" : "Refresh",
                          older ? "Derniers paiements" : "Actualiser",
                        )}
                      </Button>
                      {page?.next_cursor && (
                        <Button
                          type="button"
                          disabled={loading || busy}
                          onClick={() => void history(page.next_cursor!)}
                        >
                          {text(
                            "Next payment page",
                            "Page suivante des paiements",
                          )}
                        </Button>
                      )}
                    </div>
                  </div>
                  {loading && (
                    <p role="status">
                      {text(
                        "Loading payment history…",
                        "Chargement de l’historique des paiements…",
                      )}
                    </p>
                  )}
                  {recoveryError && (
                    <MessageBar intent="warning" role="status">
                      {text(
                        "A tracked request could not be refreshed. Existing receipts and request IDs are retained. Refresh history to retry without a provider call.",
                        "Une demande suivie n’a pas pu être actualisée. Les reçus et identifiants de demande existants sont conservés. Actualisez l’historique pour réessayer sans appel au prestataire.",
                      )}
                    </MessageBar>
                  )}
                  {historyError && (
                    <MessageBar intent="error" role="status">
                      {text(
                        "History unavailable. Refresh history to retry without a provider call.",
                        "Historique indisponible. Actualisez-le pour réessayer sans appel au prestataire.",
                      )}
                    </MessageBar>
                  )}
                  {page?.items.length === 0 && (
                    <p className={styles.muted}>
                      {text(
                        "No recorded UAT payments.",
                        "Aucun paiement UAT enregistré.",
                      )}
                    </p>
                  )}
                  {page?.items.slice(0, 100).map(renderRecord)}
                </section>
              </details>
              {!draft && (
                <details className={styles.details}>
                  <summary>{text("Details", "Détails")}</summary>
                  {connectionDetails}
                </details>
              )}
            </>
          )}
        </>
      )}
      {unavailableDraft && (
        <Button
          type="button"
          id={`${id}-cancel-unavailable`}
          onClick={() => {
            focusAdd.current = true;
            setSelected(
              status?.enabled ? (status.connections[0]?.id ?? "") : "",
            );
            setDraft(undefined);
            setConfirmation(undefined);
            setNotice(undefined);
          }}
        >
          {text("Cancel payment", "Annuler le paiement")}
        </Button>
      )}
      {confirmation && (
        <Modal
          frame={false}
          className={styles.panel}
          busy={busy}
          aria-labelledby={`${id}-confirm`}
          onClose={() => setConfirmation(undefined)}
        >
          <h3 id={`${id}-confirm`}>
            {text(
              "Confirm UAT payment and automatic status checks",
              "Confirmer le paiement UAT et les contrôles automatiques du statut",
            )}
          </h3>
          <p>
            {text(
              "This authorizes real UAT payment initiation and automatic provider status checks, not a simulation. Confirm only for your authorized test data. The platform never automatically resends a financial create.",
              "Ceci autorise le lancement réel du paiement UAT et les contrôles automatiques de son statut auprès du prestataire, pas une simulation. Confirmez uniquement pour vos données de test autorisées. La plateforme ne renvoie jamais automatiquement une demande de paiement.",
            )}
          </p>
          <p>{route(connection!.mode)}</p>
          <p>{feeDescription(confirmation.body.fee_mode)}</p>
          <p>
            {`${confirmation.body.business_reference} · ${decimal(confirmation.body, fr)} ${confirmation.body.currency}`}
          </p>
          {draft?.testCase && (
            <p>
              {text("MAKUTA DEV case: ", "Cas MAKUTA DEV : ")}
              <strong>{draft.testCase}</strong>
              {" · "}
              {operatorLabel(
                confirmation.body.operator,
                "servinexa_makuta",
                fr,
              )}
            </p>
          )}
          {notice === "uncertain" && (
            <MessageBar intent="warning" role="status">
              {messages[notice]}
            </MessageBar>
          )}
          <div className={styles.actions}>
            <Button
              type="button"
              disabled={busy}
              onClick={() => setConfirmation(undefined)}
            >
              {text("Cancel", "Annuler")}
            </Button>
            <Button
              type="button"
              className="primary"
              disabled={!canCall || busy || !active}
              onClick={() => void send()}
            >
              {text("Confirm UAT payment", "Confirmer le paiement UAT")}
            </Button>
          </div>
        </Modal>
      )}
      {stoppingTracking && stoppingTracking === draft?.frozen?.request_id && (
        <Modal
          frame={false}
          className={styles.panel}
          busy={false}
          aria-labelledby={`${id}-stop-tracking`}
          onClose={() => setStoppingTracking(undefined)}
        >
          <h3 id={`${id}-stop-tracking`}>
            {text(
              "Stop tracking this request?",
              "Arrêter le suivi de cette demande ?",
            )}
          </h3>
          <p>
            {text(
              "Stopping tracking only dismisses this local payment draft and its exit protection. It does not cancel the payment: the outcome remains unknown and the payment may still process, even if a recovery read was empty or failed. No payment is resent, no business reference is generated, and server-side duplicate protections remain. Do not start a replacement payment.",
              "Arrêter le suivi ferme uniquement ce brouillon de paiement local et retire sa protection de sortie. Cela n’annule pas le paiement : son résultat reste inconnu et il peut encore être traité, même si une lecture de récupération était vide ou a échoué. Aucun paiement n’est renvoyé, aucune référence métier n’est générée et les protections contre les doublons côté serveur restent en place. Ne lancez pas de paiement de remplacement.",
            )}
          </p>
          <div className={styles.actions}>
            <Button
              type="button"
              onClick={() => setStoppingTracking(undefined)}
            >
              {text("Keep tracking", "Continuer le suivi")}
            </Button>
            <Button
              type="button"
              disabled={!canStopTracking || !visible || busy}
              onClick={() => {
                if (!canStopTracking || !visible || busy) return;
                historyRead.current?.abort();
                ++historyGeneration.current;
                setLoading(false);
                focusAdd.current = true;
                setDraft((previous) =>
                  previous?.frozen?.request_id === stoppingTracking
                    ? undefined
                    : previous,
                );
                setConfirmation((previous) =>
                  previous?.body.request_id === stoppingTracking
                    ? undefined
                    : previous,
                );
                setStoppingTracking(undefined);
                setNotice("tracking_stopped");
              }}
            >
              {text("Confirm stop tracking", "Confirmer l’arrêt du suivi")}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
  return panel;
}

function PaymentRecord({
  payment,
  route,
  canCall,
  onCopy,
  onRetry,
}: {
  payment: PaymentView;
  route: string;
  canCall: boolean;
  onCopy: (value: string) => Promise<void>;
  onRetry: () => void;
}) {
  const styles = useStyles();
  const { language, date } = useLocale();
  const fr = language === "fr";
  const text = (en: string, french: string) => (fr ? french : en);
  const unsignedCallbackResult = payment.result_source === "unsigned_callback";
  const state = {
    unknown: text(
      "Unknown — awaiting automatic confirmation",
      "Inconnu — en attente de confirmation automatique",
    ),
    not_sent: text("Not sent", "Non envoyé"),
    pending: text("Pending", "En attente"),
    paid: text("Paid (UAT only)", "Payé (UAT uniquement)"),
    failed: text("Failed", "Échec"),
  };
  return (
    <article
      className={styles.record}
      aria-label={`${text("UAT payment", "Paiement UAT")} ${payment.business_reference}`}
    >
      <h5>{payment.business_reference}</h5>
      <Badge
        color={
          payment.state === "paid"
            ? "success"
            : payment.state === "failed"
              ? "danger"
              : payment.state === "pending"
                ? "warning"
                : "subtle"
        }
      >
        {state[payment.state]}
      </Badge>
      {payment.mode === "servinexa_makuta" && (
        <p
          className={styles.muted}
          role="status"
          aria-label={text(
            "MAKUTA callback status",
            "Statut de la notification MAKUTA",
          )}
        >
          {payment.state === "not_sent"
            ? text(
                "Not sent: no callback is expected for this attempt.",
                "Non envoyé : aucune notification n’est attendue pour cette tentative.",
              )
            : unsignedCallbackResult
              ? text(
                  "Payment result recorded from an unsigned callback. It has not been independently verified with the provider; the callback does not establish its sender or prove MAKUTA delivery.",
                  "Résultat du paiement enregistré à partir d’une notification non signée. Il n’a pas été vérifié indépendamment auprès du prestataire ; la notification ne prouve ni son origine ni sa livraison par MAKUTA.",
                )
              : payment.callback_received
                ? text(
                    "Unverified callback hint received. This flag does not establish its sender or independently verify the payment result; MAKUTA delivery requires provider-side evidence.",
                    "Signal de notification non vérifié reçu. Cet indicateur ne prouve pas son origine et ne vérifie pas indépendamment le résultat du paiement ; la livraison par MAKUTA nécessite une preuve côté prestataire.",
                  )
                : text(
                    "No callback hint recorded yet. Callback receipt and payment-result verification are separate.",
                    "Aucun signal de notification enregistré pour le moment. La réception d’une notification et la vérification du résultat du paiement sont distinctes.",
                  )}
        </p>
      )}
      <p>
        <strong>
          {decimal(payment, fr)} {payment.currency}
        </strong>{" "}
        · {operatorLabel(payment.operator, payment.mode, fr)}
      </p>
      <p className={styles.muted}>{route}</p>
      <p className={styles.muted}>
        {text("Created: ", "Créé le : ")}
        {date(payment.created_at)} ·{" "}
        {unsignedCallbackResult
          ? text(
              "Callback result recorded: ",
              "Résultat de notification enregistré le : ",
            )
          : text("Last verified: ", "Dernière vérification : ")}
        {date(payment.checked_at)}
      </p>
      {(payment.state === "unknown" || payment.state === "pending") && (
        <p>
          {text(
            "The platform confirms the provider outcome automatically; no manual status check is needed. Pending, unknown or a callback alone is not proof of payment. Financial creates are never automatically resent; do not create a replacement.",
            "La plateforme confirme automatiquement le résultat auprès du prestataire ; aucun contrôle manuel du statut n’est nécessaire. Un statut en attente ou inconnu, ou une notification seule, ne prouve pas le paiement. Aucun paiement n’est renvoyé automatiquement ; ne créez pas de remplacement.",
          )}
        </p>
      )}
      {payment.mode === "servinexa_makuta" &&
        payment.operator === "DRC_VISA_CNP" &&
        awaitingConfirmation(payment) && (
          <p>
            {payment.checkout_url
              ? text(
                  "Continue on MAKUTA’s hosted checkout to complete card authentication. Your bank may authenticate without a challenge or ask you to complete one there. Returning here does not confirm payment.",
                  "Poursuivez sur la page de paiement hébergée par MAKUTA pour terminer l’authentification de la carte. Votre banque peut vous authentifier sans défi ou vous demander d’en effectuer un sur cette page. Le retour ici ne confirme pas le paiement.",
                )
              : text(
                  "No approved card checkout link is available yet. Do not start another payment; status confirmation continues automatically.",
                  "Aucun lien de paiement par carte approuvé n’est disponible pour le moment. Ne lancez pas un autre paiement ; la confirmation du statut se poursuit automatiquement.",
                )}
          </p>
        )}
      <div className={styles.actions}>
        {payment.checkout_url && awaitingConfirmation(payment) && (
          <Link
            href={payment.checkout_url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {text("Open UAT checkout for", "Ouvrir le paiement UAT pour")}{" "}
            {payment.business_reference}
          </Link>
        )}
        {payment.state === "not_sent" && payment.retry_eligible === true && (
          <Button
            type="button"
            disabled={!canCall}
            onClick={onRetry}
            aria-label={`${text("Retry not-sent payment", "Réessayer le paiement non envoyé")} · ${payment.business_reference}`}
          >
            {text("Retry not-sent payment", "Réessayer le paiement non envoyé")}
          </Button>
        )}
      </div>
      {!payment.provider_transaction_id && payment.state !== "not_sent" && (
        <p>
          {text(
            "No provider transaction ID is recorded yet. Automatic confirmation may remain unresolved until the platform can safely identify the transaction. No customer status check or replacement payment is needed.",
            "Aucun identifiant de transaction du prestataire n’est encore enregistré. La confirmation automatique peut rester non résolue tant que la plateforme ne peut pas identifier la transaction de façon sûre. Aucun contrôle du statut ni paiement de remplacement n’est demandé au client.",
          )}
        </p>
      )}
      {payment.state === "not_sent" && (
        <p>
          {payment.retry_eligible === true
            ? text(
                "This payment was not dispatched. Retry opens a new request for review and explicit initiation confirmation; it never resends automatically.",
                "Ce paiement n’a pas été envoyé. Réessayer ouvre une nouvelle demande à examiner et dont le lancement doit être confirmé explicitement ; aucun renvoi automatique.",
              )
            : text(
                "This payment was not dispatched and this record is not eligible for retry. Follow the current payment’s automatic confirmation in history; do not create a replacement.",
                "Ce paiement n’a pas été envoyé et cet enregistrement n’est pas admissible à un nouvel essai. Suivez la confirmation automatique du paiement actuel dans l’historique ; ne créez pas de remplacement.",
              )}
        </p>
      )}
      <details>
        <summary>
          {text("Payment technical details", "Détails techniques du paiement")}
        </summary>
        <p>
          {text("Operator code: ", "Code de l’opérateur : ")}
          <code>{payment.operator}</code>
        </p>
        {[
          [text("Payment ID", "Identifiant de paiement"), payment.id],
          [
            text("Connection ID", "Identifiant de connexion"),
            payment.connection_id,
          ],
          [
            text("Provider reference", "Référence du prestataire"),
            payment.provider_reference,
          ],
          [
            text(
              "Provider transaction ID",
              "Identifiant de transaction du prestataire",
            ),
            payment.provider_transaction_id,
          ],
        ].map(
          ([label, value]) =>
            value && (
              <div key={label}>
                <p>
                  {label}: <code>{value}</code>
                </p>
                <Button
                  type="button"
                  onClick={() => void onCopy(value)}
                  aria-label={`${text("Copy ID", "Copier l’identifiant")} · ${label} · ${payment.business_reference}`}
                >
                  {text("Copy ID", "Copier l’identifiant")}
                </Button>
              </div>
            ),
        )}
        <PaymentCreationEvidence payment={payment} onCopy={onCopy} />
      </details>
    </article>
  );
}

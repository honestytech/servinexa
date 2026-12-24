import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type ControlClient } from "@servinexa/api-client";
import type {
  PaymentConnectionView,
  PaymentPage,
  PaymentView,
} from "@servinexa/contracts";
import Payments from "../components/payments";
import ApplicationsActions from "../components/applications-actions";
import LanguageSwitcher from "../components/language-switcher";
import { render } from "./render";
import { WorkspaceControlClient } from "../lib/sandbox-usage-events";
import { makutaCaseOperator, makutaDevCases } from "../lib/makuta-dev-cases";

const connection: PaymentConnectionView = {
  id: "c".repeat(32),
  name: "Synthetic approved account",
  environment: "uat",
  mode: "servinexa_makuta",
  operators: ["TEST_MOBILE", "DRC_VISA_CNP"],
  currencies: [
    { code: "USD", minor_unit_exponent: 2 },
    { code: "JPY", minor_unit_exponent: 0 },
    { code: "BHD", minor_unit_exponent: 3 },
  ],
  expires_at: 4_000_000_000,
};
const payment: PaymentView = {
  id: "a".repeat(32),
  connection_id: connection.id,
  mode: "servinexa_makuta",
  business_reference: "Authored-Order-7",
  provider_reference: "synthetic-provider-reference",
  provider_transaction_id: null,
  operator: "TEST_MOBILE",
  state: "unknown",
  checkout_url: "https://checkout.example.test/uat",
  created_at: 1_700_000_000,
  checked_at: null,
  callback_received: false,
  amount_minor: "9007199254740993",
  currency: "USD",
  minor_unit_exponent: 2,
};
function fixture(
  options: {
    enabled?: boolean;
    connections?: PaymentConnectionView[];
    page?: PaymentPage;
  } = {},
) {
  let items = options.page?.items ?? [];
  const request = vi.fn(
    async (_path: string, body?: unknown): Promise<unknown> => {
      if (body) {
        items = [payment, ...items.filter((item) => item.id !== payment.id)];
        return payment;
      }
      if (_path.endsWith("/status"))
        return {
          enabled: options.enabled ?? true,
          connections: options.connections ?? [connection],
        };
      return {
        items,
        total: options.page?.total ?? items.length,
        next_cursor: options.page?.next_cursor ?? null,
      };
    },
  );
  return { request, client: { request } as unknown as ControlClient };
}
const posts = (request: ReturnType<typeof fixture>["request"]) =>
  request.mock.calls.filter(([, body]) => body !== undefined);
async function add(amount = "90071992547409.93") {
  fireEvent.click(
    await screen.findByRole("button", { name: "Add UAT payment" }),
  );
  fireEvent.change(screen.getByLabelText("Business reference"), {
    target: { value: "Authored-Order-7" },
  });
  fireEvent.change(screen.getByLabelText("Amount (decimal, no grouping)"), {
    target: { value: amount },
  });
  fireEvent.change(
    screen.getByLabelText("Test phone number (not a card number / PAN or PIN)"),
    { target: { value: "+15555550123" } },
  );
  fireEvent.change(screen.getByLabelText("Payment reason"), {
    target: { value: "SyntheticAuthorizedTest" },
  });
}
const review = () =>
  fireEvent.click(screen.getByRole("button", { name: "Review UAT payment" }));
const confirm = () =>
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Confirm UAT payment",
    }),
  );
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("customer UAT payments", () => {
  it("does not describe a pending callback as an independently verified result in either language", async () => {
    const { client } = fixture({
      page: {
        items: [
          {
            ...payment,
            state: "pending",
            callback_received: true,
            checked_at: null,
          },
        ],
        total: 1,
        next_cursor: null,
      },
    });
    render(
      <>
        <LanguageSwitcher />
        <Payments client={client} appId="test-app" admin active />
      </>,
    );
    const status = await screen.findByRole("status", {
      name: "MAKUTA callback status",
    });
    expect(status).toHaveTextContent(
      "does not establish its sender or independently verify the payment result",
    );
    expect(status).not.toHaveTextContent(
      "result is established by independent provider verification",
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByRole("status", { name: "Statut de la notification MAKUTA" }),
    ).toHaveTextContent(
      "ne vérifie pas indépendamment le résultat du paiement",
    );
  });
  it.each(
    (
      [undefined, "provider_verification", "unsigned_callback"] as const
    ).flatMap((result_source) =>
      ([true, false] as const).map((callback_received) => ({
        result_source,
        callback_received,
      })),
    ),
  )(
    "distinguishes $result_source results with callback receipt $callback_received in English and French",
    async ({ result_source, callback_received }) => {
      const { client, request } = fixture({
        page: {
          items: [
            {
              ...payment,
              state: callback_received ? "paid" : "failed",
              callback_received,
              checked_at: 1_700_000_010,
              ...(result_source ? { result_source } : {}),
            },
          ],
          total: 1,
          next_cursor: null,
        },
      });
      render(
        <>
          <LanguageSwitcher />
          <Payments client={client} appId="test-app" admin active />
        </>,
      );
      const record = within(
        await screen.findByRole("article", {
          name: `UAT payment ${payment.business_reference}`,
        }),
      );
      const unsigned = result_source === "unsigned_callback";
      expect(
        record.getByText(callback_received ? "Paid (UAT only)" : "Failed"),
      ).toBeVisible();
      expect(
        record.getByRole("status", { name: "MAKUTA callback status" }),
      ).toHaveTextContent(
        unsigned
          ? "Payment result recorded from an unsigned callback. It has not been independently verified with the provider"
          : callback_received
            ? "This flag does not establish its sender or independently verify the payment result"
            : "Callback receipt and payment-result verification are separate.",
      );
      expect(
        record.getByText(
          unsigned ? /Callback result recorded:/ : /Last verified:/,
        ),
      ).toBeVisible();
      if (unsigned) {
        expect(record.queryByText(/Last verified:/)).toBeNull();
        expect(
          record.queryByText(
            /established by independent provider verification/,
          ),
        ).toBeNull();
        expect(
          record.queryByText(/the independently verified payment status/),
        ).toBeNull();
      }
      fireEvent.click(
        screen.getByRole("button", {
          name: "Français — Passer l’interface en français",
        }),
      );
      expect(
        record.getByText(callback_received ? "Payé (UAT uniquement)" : "Échec"),
      ).toBeVisible();
      expect(
        record.getByRole("status", {
          name: "Statut de la notification MAKUTA",
        }),
      ).toHaveTextContent(
        unsigned
          ? "Résultat du paiement enregistré à partir d’une notification non signée. Il n’a pas été vérifié indépendamment auprès du prestataire"
          : callback_received
            ? "Cet indicateur ne prouve pas son origine et ne vérifie pas indépendamment le résultat du paiement"
            : "La réception d’une notification et la vérification du résultat du paiement sont distinctes.",
      );
      expect(
        record.getByText(
          unsigned
            ? /Résultat de notification enregistré le :/
            : /Dernière vérification :/,
        ),
      ).toBeVisible();
      if (unsigned) {
        expect(record.queryByText(/Dernière vérification :/)).toBeNull();
        expect(
          record.queryByText(/établi par une vérification indépendante/),
        ).toBeNull();
        expect(
          record.queryByText(/le statut du paiement vérifié indépendamment/),
        ).toBeNull();
      }
      expect(posts(request)).toHaveLength(0);
    },
  );

  it("rejects special characters in native reasons without changing authored text or making a call", async () => {
    const { client, request } = fixture();
    render(<Payments client={client} appId="test-app" admin active />);
    await add("1.23");
    const reason = screen.getByLabelText("Payment reason");
    for (const value of ["Rent payment", "Rent-1", "Rent_1", "Renté1"]) {
      fireEvent.change(reason, { target: { value } });
      review();
      expect(reason).toHaveValue(value);
      expect(reason).toHaveAttribute("aria-invalid", "true");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(posts(request)).toHaveLength(0);
    }
    fireEvent.change(reason, { target: { value: "RentPayment2026" } });
    expect(reason).toHaveAttribute("aria-invalid", "false");
    review();
    confirm();
    await waitFor(() => expect(posts(request)).toHaveLength(1));
    expect(posts(request)[0]![1]).toHaveProperty("reason", "RentPayment2026");
  });

  it("keeps reason validity independent of an email validation error and clears it on correction", async () => {
    const { client, request } = fixture();
    render(<Payments client={client} appId="test-app" admin active />);
    await add("1.23");
    const reason = screen.getByLabelText("Payment reason");
    const email = screen.getByLabelText(
      "Test email (required for card checkout)",
    );
    fireEvent.change(reason, { target: { value: "Rent payment!" } });
    fireEvent.change(email, { target: { value: "invalid" } });
    fireEvent.invalid(reason);
    fireEvent.invalid(email);
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(reason).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(reason, { target: { value: "RentPayment2026" } });
    expect(reason).toHaveAttribute("aria-invalid", "false");
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(posts(request)).toHaveLength(0);
  });

  it("preserves merchant API reasons containing spaces and punctuation", async () => {
    const { client, request } = fixture({
      connections: [{ ...connection, mode: "merchant_api" }],
    });
    render(<Payments client={client} appId="test-app" admin active />);
    await add("1.23");
    fireEvent.change(screen.getByLabelText("Payment reason"), {
      target: { value: "Rent payment: 2026-12" },
    });
    review();
    confirm();
    await waitFor(() => expect(posts(request)).toHaveLength(1));
    expect(posts(request)[0]![1]).toHaveProperty(
      "reason",
      "Rent payment: 2026-12",
    );
  });

  it.each(["paid", "failed"] as const)(
    "DEV test page displays callback receipt before the independently verified %s result without resending",
    async (state) => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      try {
        const { client, request } = fixture({
          connections: [{ ...connection, operators: ["DRC_MPESA"] }],
        });
        const normal = request.getMockImplementation()!;
        let current: PaymentView = {
          ...payment,
          state: "pending",
          operator: "DRC_MPESA",
          provider_transaction_id: "synthetic-operator-transaction",
          checkout_url: null,
        };
        request.mockImplementation((path, body) =>
          path.endsWith("/status") || body
            ? normal(path, body)
            : Promise.resolve({
                items: [current],
                total: 1,
                next_cursor: null,
              }),
        );
        render(<Payments client={client} appId="test-app" admin active />);
        await act(async () => {});
        const simulator = screen;
        expect(
          simulator.getByRole("status", {
            name: "MAKUTA callback status",
          }),
        ).toHaveTextContent("No callback hint recorded yet");
        current = { ...current, callback_received: true };
        await act(async () => {
          vi.advanceTimersByTime(10_000);
        });
        expect(
          simulator.getByRole("status", {
            name: "MAKUTA callback status",
          }),
        ).toHaveTextContent("Unverified callback hint received");
        expect(
          simulator.getByRole("status", {
            name: "MAKUTA callback status",
          }),
        ).toHaveTextContent("MAKUTA delivery requires provider-side evidence");
        expect(simulator.getByText("Pending")).toBeVisible();
        expect(simulator.queryByText("Paid (UAT only)")).toBeNull();
        current = { ...current, state, checked_at: 1_700_000_010 };
        await act(async () => {
          vi.advanceTimersByTime(10_000);
        });
        expect(
          simulator.getByText(state === "paid" ? "Paid (UAT only)" : "Failed"),
        ).toBeVisible();
        expect(posts(request)).toHaveLength(0);
        expect(
          request.mock.calls.some(([path]) => path.endsWith("/verify")),
        ).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    },
  );
  it("DEV test page continues bounded history reads for a callback arriving after payment verification", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const { client, request } = fixture();
      const normal = request.getMockImplementation()!;
      let received = false;
      request.mockImplementation((path, body) =>
        path.endsWith("/status") || body
          ? normal(path, body)
          : Promise.resolve({
              items: [
                {
                  ...payment,
                  state: "paid",
                  checkout_url: null,
                  callback_received: received,
                },
              ],
              total: 1,
              next_cursor: null,
            }),
      );
      render(<Payments client={client} appId="test-app" admin active />);
      await act(async () => {});
      const before = request.mock.calls.length;
      received = true;
      await act(async () => {
        vi.advanceTimersByTime(10_000);
      });
      expect(request.mock.calls.length).toBe(before + 1);
      expect(
        screen.getByRole("status", { name: "MAKUTA callback status" }),
      ).toHaveTextContent("Unverified callback hint received");
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      expect(request.mock.calls.length).toBe(before + 1);
      expect(posts(request)).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it.each(["automatic", "manual after cap"])(
    "DEV simulator refreshes late callbacks for multiple terminal off-page payments using %s reads",
    async (refreshMode) => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      try {
        const records = ["first", "second"].map((name, index) => ({
          ...payment,
          id: String(index).repeat(32),
          request_id: `${name}-request`,
          business_reference: `${name}-tracked-order`,
          state: "pending" as const,
        }));
        const { client, request } = fixture();
        const normal = request.getMockImplementation()!;
        let initial = true;
        let received = false;
        const lookups: string[] = [];
        request.mockImplementation((path, body) => {
          if (path.endsWith("/status")) return normal(path, body);
          if (path.includes("?request_id=")) {
            const requestId = path.split("?request_id=")[1]!;
            lookups.push(requestId);
            return Promise.resolve({
              items: [
                {
                  ...records.find((record) => record.request_id === requestId)!,
                  state: "paid",
                  callback_received: received,
                },
              ],
              total: 1,
              next_cursor: null,
            });
          }
          const items = initial ? records : [];
          initial = false;
          return Promise.resolve({
            items,
            total: items.length,
            next_cursor: null,
          });
        });
        render(<Payments client={client} appId="test-app" admin active />);
        await act(async () => {});
        const initialReads = refreshMode === "automatic" ? 2 : 12;
        for (let index = 0; index < initialReads; ++index)
          await act(async () => {
            vi.advanceTimersByTime(10_000);
          });
        expect(lookups).toEqual(
          Array.from(
            { length: initialReads },
            (_, index) => records[index % 2]!.request_id,
          ),
        );
        expect(screen.getAllByText("Paid (UAT only)")).toHaveLength(2);
        if (refreshMode === "manual after cap")
          expect(
            screen.getByText(/Automatic history refresh is paused/),
          ).toBeVisible();
        received = true;
        for (let index = 0; index < 2; ++index) {
          await act(async () => {
            if (refreshMode === "automatic") vi.advanceTimersByTime(10_000);
            else
              fireEvent.click(
                screen.getByRole("button", {
                  name: "Refresh history (no provider call)",
                }),
              );
          });
          expect(
            within(
              screen.getByRole("article", {
                name: `UAT payment ${records[index]!.business_reference}`,
              }),
            ).getByRole("status", { name: "MAKUTA callback status" }),
          ).toHaveTextContent("Unverified callback hint received");
        }
        expect(lookups.slice(initialReads)).toEqual(
          records.map((record) => record.request_id),
        );
        const messages = screen.getAllByRole("status", {
          name: "MAKUTA callback status",
        });
        expect(messages).toHaveLength(1);
        for (const message of messages)
          expect(message).toHaveTextContent(
            "Unverified callback hint received",
          );
        await act(async () => {
          vi.advanceTimersByTime(600_000);
        });
        expect(lookups).toHaveLength(initialReads + 2);
        expect(posts(request)).toHaveLength(0);
        expect(
          request.mock.calls.some(([path]) => path.endsWith("/verify")),
        ).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    },
  );
  it("shows a direct DEV test page only for native connections, without a phone or launch step", async () => {
    const merchant: PaymentConnectionView = {
      ...connection,
      id: "d".repeat(32),
      name: "Merchant approved account",
      mode: "merchant_api",
    };
    const { client, request } = fixture({
      connections: [connection, merchant],
    });
    render(<Payments client={client} appId="test-app" admin active />);
    expect(
      await screen.findByRole("heading", { name: "MAKUTA DEV test" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /DEV payment simulator/ }),
    ).toBeNull();
    expect(document.querySelector(".phone")).toBeNull();
    fireEvent.change(screen.getByLabelText("UAT payment connection"), {
      target: { value: merchant.id },
    });
    expect(
      screen.queryByRole("heading", { name: "MAKUTA DEV test" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /DEV payment simulator/ }),
    ).toBeNull();
    fireEvent.change(screen.getByLabelText("UAT payment connection"), {
      target: { value: connection.id },
    });
    expect(
      screen.getByRole("heading", { name: "MAKUTA DEV test" }),
    ).toBeVisible();
    expect(posts(request)).toHaveLength(0);
  });
  it("localizes scenario safety guidance and N/A explanations while preserving provider literals", async () => {
    const { client, request } = fixture({
      connections: [
        { ...connection, operators: ["DRC_MPESA", "DRC_VISA_CNP"] },
      ],
    });
    render(
      <>
        <LanguageSwitcher />
        <Payments client={client} appId="test-app" admin active />
      </>,
    );
    await screen.findByRole("heading", { name: "MAKUTA DEV test" });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    const select = screen.getByLabelText("Scénario de test");
    for (const [caseId, guidance, annotation] of [
      ["MPE-003", /Saisissez un PIN uniquement/, null],
      [
        "MPE-004",
        /Ne renvoyez jamais un paiement incertain/,
        /Note du partenaire : NA/,
      ],
      ["MPE-010", /répète par erreur le message/, /Statut du fichier : N\/A/],
      [
        "VISA-2.10a",
        /Ne saisissez jamais ici de données de carte/,
        /Note du partenaire : NA/,
      ],
      [
        "VISA-2.8",
        /ne répétez jamais automatiquement la création financière/,
        null,
      ],
    ] as const) {
      fireEvent.change(select, { target: { value: caseId } });
      fireEvent.click(screen.getByText("Détails", { exact: true }));
      expect(screen.getByText(guidance)).toBeVisible();
      if (annotation) expect(screen.getByText(annotation)).toBeVisible();
      if (caseId === "MPE-003")
        expect(screen.getByText(guidance)).toHaveTextContent("Incorrect PIN");
      if (caseId === "VISA-2.10a")
        expect(screen.getByText(guidance)).toHaveTextContent(
          "authenticationStatus=Y, eciRaw=05, CAVV",
        );
      fireEvent.click(
        screen.getByRole("button", {
          name: "Annuler le paiement",
        }),
      );
    }
    expect(posts(request)).toHaveLength(0);
  });
  it.each(["normal", "DEV"] as const)(
    "requires a receiver-issued charge UUID before confirming receipt-enabled %s payments",
    async (form) => {
      const chargeId = "A1234567-B123-C123-D123-E12345678901";
      const { client, request } = fixture({
        connections: [
          {
            ...connection,
            receipt_reference_required: true,
            operators: ["DRC_MPESA"],
          },
        ],
      });
      render(
        <>
          <LanguageSwitcher />
          <Payments client={client} appId="test-app" admin active />
        </>,
      );
      await screen.findByLabelText("Test scenario");
      if (form === "DEV")
        fireEvent.change(screen.getByLabelText("Test scenario"), {
          target: { value: "MPE-001" },
        });
      else {
        fireEvent.click(
          screen.getByRole("button", { name: "Add UAT payment" }),
        );
        fireEvent.change(screen.getByLabelText("Payment reason"), {
          target: { value: "AuthorizedReceiptTest" },
        });
      }
      const reference = screen.getByLabelText("Receiver-issued charge UUID");
      expect(reference).toHaveValue("");
      expect(reference).toBeRequired();
      expect(reference).toHaveAccessibleDescription(
        /existing charge UUID supplied by the receipt receiver/,
      );
      fireEvent.change(screen.getByLabelText("Amount (decimal, no grouping)"), {
        target: { value: "1.23" },
      });
      fireEvent.change(
        screen.getByLabelText(
          "Test phone number (not a card number / PAN or PIN)",
        ),
        { target: { value: "+15555550123" } },
      );
      review();
      expect(reference).toHaveAttribute("aria-invalid", "true");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByText(/do not generate or invent one/)).toBeVisible();
      for (const value of [
        "MAKUTA-MPE-001-authored",
        "12345678-1234-1234-1234-12345678901",
        `${chargeId} `,
      ]) {
        fireEvent.change(reference, { target: { value } });
        fireEvent.submit(reference.closest("form")!);
        expect(reference).toHaveValue(value);
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(posts(request)).toHaveLength(0);
      }
      fireEvent.change(reference, { target: { value: chargeId } });
      if (form === "DEV")
        fireEvent.change(screen.getByLabelText("Test scenario"), {
          target: { value: "MPE-002" },
        });
      expect(reference).toHaveValue(chargeId);
      expect(reference).toHaveAttribute("aria-invalid", "false");
      fireEvent.click(
        screen.getByRole("button", {
          name: "Français — Passer l’interface en français",
        }),
      );
      expect(
        screen.getByLabelText("UUID de la charge émis par le destinataire"),
      ).toHaveValue(chargeId);
      expect(reference).toHaveAccessibleDescription(
        /Studio ne crée pas de charges et ne génère pas d’UUID de charge/,
      );
      fireEvent.change(reference, { target: { value: "pas-un-uuid" } });
      fireEvent.submit(reference.closest("form")!);
      expect(
        screen.getByText(/ne le générez pas et n’en inventez pas/),
      ).toBeVisible();
      expect(screen.queryByRole("dialog")).toBeNull();
      fireEvent.change(reference, { target: { value: chargeId } });
      fireEvent.click(
        screen.getByRole("button", {
          name: "English — Switch interface to English",
        }),
      );
      review();
      expect(
        within(screen.getByRole("dialog")).getByText(`${chargeId} · 1.23 USD`),
      ).toBeVisible();
      expect(posts(request)).toHaveLength(0);
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "Cancel",
        }),
      );
      expect(reference).toHaveValue(chargeId);
      expect(
        screen.getByLabelText("Amount (decimal, no grouping)"),
      ).toHaveValue("1.23");
      review();
      confirm();
      await waitFor(() => expect(posts(request)).toHaveLength(1));
      expect(posts(request)[0]![1]).toMatchObject({
        business_reference: chargeId,
        amount_minor: "123",
        operator: "DRC_MPESA",
        confirmProviderCalls: true,
      });
    },
  );

  it("rechecks the receiver reference requirement before dispatch without losing edits", async () => {
    const { client, request } = fixture();
    const normal = request.getMockImplementation()!;
    let receiptRequired = false;
    request.mockImplementation((path, body) =>
      path.endsWith("/status") && receiptRequired
        ? Promise.resolve({
            enabled: true,
            connections: [{ ...connection, receipt_reference_required: true }],
          })
        : normal(path, body),
    );
    render(<Payments client={client} appId="test-app" admin active />);
    await add("1.23");
    review();
    receiptRequired = true;
    confirm();
    const reference = await screen.findByLabelText(
      "Receiver-issued charge UUID",
    );
    await screen.findByText(/do not generate or invent one/);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(reference).toHaveValue("Authored-Order-7");
    expect(screen.getByLabelText("Payment reason")).toHaveValue(
      "SyntheticAuthorizedTest",
    );
    expect(posts(request)).toHaveLength(0);
    fireEvent.change(reference, {
      target: { value: "a1234567-b123-c123-d123-e12345678901" },
    });
    review();
    confirm();
    await waitFor(() => expect(posts(request)).toHaveLength(1));
    expect(posts(request)[0]![1]).toHaveProperty(
      "business_reference",
      "a1234567-b123-c123-d123-e12345678901",
    );
  });

  it.each(makutaDevCases)(
    "MAKUTA test app initiates %s only after manual contact entry and explicit confirmation",
    async (caseId) => {
      const { client, request } = fixture({
        connections: [
          {
            ...connection,
            operators: ["DRC_MPESA", "DRC_VISA_CNP"],
          },
        ],
      });
      render(<Payments client={client} appId="test-app" admin active />);
      await screen.findByRole("heading", { name: "MAKUTA DEV test" });
      fireEvent.change(screen.getByLabelText("Test scenario"), {
        target: { value: caseId },
      });
      expect(
        screen.queryByRole("button", { name: /Prepare selected/ }),
      ).toBeNull();
      expect(screen.queryByLabelText("Business reference")).toBeNull();
      expect(screen.queryByLabelText("Payment reason")).toBeNull();
      const phone = screen.getByLabelText(
        "Test phone number (not a card number / PAN or PIN)",
      );
      const email = screen.getByLabelText(
        "Test email (required for card checkout)",
      );
      const amount = screen.getByLabelText("Amount (decimal, no grouping)");
      expect(phone).toHaveValue("");
      expect(email).toHaveValue("");
      expect(amount).toHaveValue("");
      expect(screen.queryByLabelText("Payment operator")).toBeNull();
      fireEvent.change(phone, { target: { value: "+15555550123" } });
      fireEvent.change(email, { target: { value: "manual@example.test" } });
      fireEvent.change(amount, { target: { value: "12.50" } });
      review();
      expect(posts(request)).toHaveLength(0);
      expect(
        within(screen.getByRole("dialog")).getByText(caseId),
      ).toBeVisible();
      confirm();
      await waitFor(() => expect(posts(request)).toHaveLength(1));
      expect(posts(request)[0]![0]).toBe(
        `/payments/apps/test-app/connections/${connection.id}/payments`,
      );
      expect(posts(request)[0]![1]).toMatchObject({
        business_reference: expect.stringMatching(
          new RegExp(`^MAKUTA-${caseId.replaceAll(".", "\\.")}-[a-f0-9]{32}$`),
        ),
        operator: makutaCaseOperator(caseId),
        account_number: "+15555550123",
        reason: expect.stringMatching(/^MAKUTADEV[A-Za-z0-9]+$/),
        email: "manual@example.test",
        amount_minor: "1250",
        currency: "USD",
        confirmProviderCalls: true,
      });
      expect(posts(request)[0]![1]).not.toHaveProperty("testCase");
      expect(posts(request)[0]![1]).not.toHaveProperty("pin");
    },
  );
  it("resets the case form after recovering a lost creation response without resending", async () => {
    const { client, request } = fixture({
      connections: [{ ...connection, operators: ["DRC_MPESA"] }],
    });
    const normal = request.getMockImplementation()!;
    let requestId = "";
    const recovery = deferred<PaymentPage>();
    request.mockImplementation((path, body) => {
      if (path.endsWith("/status")) return normal(path, body);
      if (body) {
        requestId = (body as { request_id: string }).request_id;
        return Promise.reject(
          new TypeError("synthetic lost creation response"),
        );
      }
      return requestId
        ? recovery.promise
        : Promise.resolve({ items: [], total: 0, next_cursor: null });
    });
    render(<Payments client={client} appId="test-app" admin active />);
    const select = await screen.findByLabelText("Test scenario");
    fireEvent.change(select, { target: { value: "MPE-001" } });
    fireEvent.change(
      screen.getByLabelText(
        "Test phone number (not a card number / PAN or PIN)",
      ),
      {
        target: { value: "+15555550123" },
      },
    );
    fireEvent.change(screen.getByLabelText("Amount (decimal, no grouping)"), {
      target: { value: "1.23" },
    });
    review();
    confirm();
    await screen.findByText(/^Outcome uncertain/);
    fireEvent.click(screen.getByText("Details", { exact: true }));
    screen.getByRole("button", { name: "Copy request ID" }).focus();
    await act(async () =>
      recovery.resolve({
        items: [
          {
            ...payment,
            request_id: requestId,
            state: "pending",
            business_reference: `MAKUTA-MPE-001-${requestId}`,
          },
        ],
        total: 1,
        next_cursor: null,
      }),
    );
    await waitFor(() => expect(select).toHaveValue(""));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Add UAT payment" }),
      ).toHaveFocus(),
    );
    expect(posts(request)).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: "Review UAT payment" }),
    ).toBeNull();
    fireEvent.change(select, { target: { value: "MPE-002" } });
    expect(screen.getByLabelText("Amount (decimal, no grouping)")).toHaveValue(
      "",
    );
    expect(posts(request)).toHaveLength(1);
  });
  it("MAKUTA test app cannot enable unapproved operators or bypass read-only access", async () => {
    const { client, request } = fixture({
      connections: [{ ...connection, operators: ["DRC_VISA_CNP"] }],
    });
    const view = render(
      <Payments client={client} appId="test-app" admin active />,
    );
    await screen.findByRole("heading", { name: "MAKUTA DEV test" });
    expect(screen.getByRole("option", { name: /MPE-001/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Test scenario"), {
      target: { value: "VISA-2.1" },
    });
    expect(
      screen.getByRole("button", { name: "Review UAT payment" }),
    ).toBeEnabled();
    view.rerender(
      <Payments client={client} appId="test-app" admin={false} active />,
    );
    expect(
      screen.getByRole("button", { name: "Review UAT payment" }),
    ).toBeDisabled();
    expect(posts(request)).toHaveLength(0);
  });
  it.each(["paid", "failed"] as const)(
    "Visa hosted checkout hands off authentication and refreshes %s without another financial request",
    async (state) => {
      const { client, request } = fixture({
        connections: [{ ...connection, operators: ["DRC_VISA_CNP"] }],
      });
      let recorded: PaymentView | undefined;
      const normal = request.getMockImplementation()!;
      request.mockImplementation((path, body) => {
        if (body) {
          recorded = {
            ...payment,
            request_id: (body as { request_id: string }).request_id,
            operator: "DRC_VISA_CNP",
            state: "pending",
          };
          return Promise.resolve(recorded);
        }
        if (path.endsWith("/status")) return normal(path);
        return Promise.resolve({
          items: recorded ? [recorded] : [],
          total: recorded ? 1 : 0,
          next_cursor: null,
        });
      });
      render(<Payments client={client} appId="test-app" admin active />);
      await add("12.50");
      fireEvent.change(
        screen.getByLabelText("Test email (required for card checkout)"),
        { target: { value: "synthetic@example.test" } },
      );
      review();
      confirm();
      await screen.findByText(/Continue on MAKUTA.*hosted checkout/);
      const link = screen.getByRole("link", {
        name: "Open UAT checkout for Authored-Order-7",
      });
      expect(link).toHaveAttribute("href", payment.checkout_url);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(
        screen.queryByLabelText(/^(PIN|CVV|Card number|OTP)$/i),
      ).toBeNull();
      expect(document.querySelector("iframe")).toBeNull();
      expect(posts(request)).toHaveLength(1);
      expect(posts(request)[0]![1]).toMatchObject({
        operator: "DRC_VISA_CNP",
        email: "synthetic@example.test",
        amount_minor: "1250",
      });
      recorded = { ...recorded!, state };
      fireEvent.click(
        screen.getByRole("button", {
          name: "Refresh history (no provider call)",
        }),
      );
      await screen.findByText(state === "paid" ? "Paid (UAT only)" : "Failed");
      expect(
        screen.queryByRole("link", {
          name: /Open UAT checkout/,
        }),
      ).toBeNull();
      expect(
        screen.queryByRole("button", {
          name: /Retry not-sent payment/,
        }),
      ).toBeNull();
      expect(posts(request)).toHaveLength(1);
    },
  );
  it("Visa hosted checkout explains a missing link in both languages without offering a replacement", async () => {
    const { client, request } = fixture({
      page: {
        items: [
          {
            ...payment,
            operator: "DRC_VISA_CNP",
            state: "pending",
            checkout_url: null,
          },
        ],
        total: 1,
        next_cursor: null,
      },
    });
    render(
      <>
        <LanguageSwitcher />
        <Payments client={client} appId="test-app" admin active />
      </>,
    );
    await screen.findByText(/No approved card checkout link is available yet/);
    expect(
      screen.queryByRole("link", { name: /Open UAT checkout/ }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Retry not-sent payment/ }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByText(/Aucun lien de paiement par carte approuvé/),
    ).toBeVisible();
    expect(posts(request)).toHaveLength(0);
  });
  it.each(["disabled", "empty", "replacement"])(
    "keeps cancellation, focus and remaining routes accessible after refreshed settings become %s",
    async (change) => {
      const { client, request } = fixture();
      const normal = request.getMockImplementation()!;
      const replacement = {
        ...connection,
        id: "d".repeat(32),
        name: "Replacement approved account",
      };
      let reads = 0;
      request.mockImplementation((path, body) => {
        if (body)
          return Promise.reject(
            new ApiError(422, "PAYMENT_FEE_POLICY_CHANGED"),
          );
        if (path.endsWith("/status") && ++reads > 1)
          return Promise.resolve({
            enabled: change !== "disabled",
            connections: change === "replacement" ? [replacement] : [],
          });
        return normal(path, body);
      });
      const activity = vi.fn();
      render(
        <Payments
          client={client}
          appId="test-app"
          admin
          active
          onActivityChange={activity}
        />,
      );
      await add("100");
      review();
      confirm();
      await screen.findByRole("button", { name: "Cancel payment" });
      if (change !== "replacement")
        await screen.findByText(
          change === "disabled"
            ? "Payments are disabled on this deployment."
            : "No UAT payment connection has been approved.",
        );
      expect(activity).toHaveBeenLastCalledWith(true);
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Cancel payment" }),
        ).toHaveFocus(),
      );
      fireEvent.click(screen.getByRole("button", { name: "Cancel payment" }));
      await waitFor(() => expect(activity).toHaveBeenLastCalledWith(false));
      if (change === "replacement") {
        expect(screen.getByLabelText("UAT payment connection")).toHaveValue(
          replacement.id,
        );
        expect(
          screen.getByRole("button", { name: "Add UAT payment" }),
        ).toHaveFocus();
        await screen.findByRole("heading", { name: "UAT payment history" });
        await waitFor(() =>
          expect(request).toHaveBeenCalledWith(
            expect.stringContaining(`/connections/${replacement.id}/payments`),
            undefined,
            "GET",
            expect.any(AbortSignal),
          ),
        );
      } else
        expect(
          screen.getByRole("heading", { name: "Test a payment" }),
        ).toHaveFocus();
      expect(posts(request)).toHaveLength(0);
    },
  );
  it("preserves removed currency and operator choices visibly until explicitly replaced after a fee refresh", async () => {
    const { client, request } = fixture();
    const normal = request.getMockImplementation()!;
    let reads = 0;
    request.mockImplementation((path, body) => {
      if (body)
        return Promise.reject(new ApiError(422, "PAYMENT_FEE_POLICY_CHANGED"));
      if (path.endsWith("/status") && ++reads > 1)
        return Promise.resolve({
          enabled: true,
          connections: [
            {
              ...connection,
              fee_mode: "ADD",
              currencies: [{ code: "EUR", minor_unit_exponent: 2 }],
              operators: ["NEW_OPERATOR"],
            },
          ],
        });
      return normal(path, body);
    });
    render(<Payments client={client} appId="test-app" admin active />);
    await add("100");
    review();
    confirm();
    await screen.findByRole("option", { name: "USD (unavailable)" });
    expect(screen.getByLabelText("Currency")).toHaveValue("USD");
    expect(screen.getByLabelText("Payment operator")).toHaveValue(
      "TEST_MOBILE",
    );
    review();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByText(
        "Select an available currency and payment operator before reviewing.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/Enter a positive exact amount/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Currency"), {
      target: { value: "EUR" },
    });
    review();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByText(
        "Select an available currency and payment operator before reviewing.",
      ),
    ).toBeVisible();
    fireEvent.change(screen.getByLabelText("Payment operator"), {
      target: { value: "NEW_OPERATOR" },
    });
    review();
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(screen.getByLabelText("Business reference")).toHaveValue(
      "Authored-Order-7",
    );
    expect(posts(request)).toHaveLength(0);
  });
  it.each([false, true])(
    "refreshes a stale fee policy without losing draft edits or automatically resending (failed refresh: %s)",
    async (failRefresh) => {
      const { client, request } = fixture();
      const normal = request.getMockImplementation()!;
      let statusReads = 0,
        creates = 0;
      request.mockImplementation((path, body) => {
        if (body && ++creates === 1)
          return Promise.reject(
            new ApiError(422, "PAYMENT_FEE_POLICY_CHANGED"),
          );
        if (!body && path.endsWith("/status") && ++statusReads > 2) {
          if (failRefresh && statusReads === 3)
            return Promise.reject(new Error("synthetic settings outage"));
          return Promise.resolve({
            enabled: true,
            connections: [{ ...connection, fee_mode: "ADD" }],
          });
        }
        return normal(path, body);
      });
      render(<Payments client={client} appId="test-app" admin active />);
      await add("100");
      review();
      confirm();
      await screen.findByText(/The fee policy changed/);
      if (failRefresh) {
        await screen.findByText("Payment settings unavailable.");
        expect(
          screen.getByRole("button", { name: "Review UAT payment" }),
        ).toBeDisabled();
        fireEvent.click(
          screen.getByRole("button", { name: "Reload payment settings" }),
        );
      }
      await screen.findByText(
        /customer pays the entered amount plus provider fees/,
      );
      expect(screen.getByLabelText("Business reference")).toHaveValue(
        "Authored-Order-7",
      );
      expect(
        screen.getByLabelText("Amount (decimal, no grouping)"),
      ).toHaveValue("100");
      expect(screen.getByLabelText("Payment reason")).toHaveValue(
        "SyntheticAuthorizedTest",
      );
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(posts(request)).toHaveLength(1);
      review();
      expect(
        within(screen.getByRole("dialog")).getByText(
          /customer pays the entered amount plus provider fees/,
        ),
      ).toBeVisible();
      confirm();
      await waitFor(() => expect(posts(request)).toHaveLength(2));
      expect(posts(request)[1]![1]).toMatchObject({
        fee_mode: "ADD",
        amount_minor: "10000",
      });
    },
  );
  it.each([undefined, "DEDUCT", "ADD"] as const)(
    "shows and confirms the configured %s fee policy without inventing fee amounts",
    async (fee_mode) => {
      const { client, request } = fixture({
        connections: [{ ...connection, ...(fee_mode ? { fee_mode } : {}) }],
      });
      render(<Payments client={client} appId="test-app" admin active />);
      await add("100");
      review();
      const dialog = within(screen.getByRole("dialog"));
      expect(
        dialog.getByText(
          fee_mode === "ADD"
            ? /customer pays the entered amount plus provider fees/
            : /customer pays only the entered amount/,
        ),
      ).toBeVisible();
      expect(posts(request)).toHaveLength(0);
      confirm();
      await waitFor(() => expect(posts(request)).toHaveLength(1));
      expect(posts(request)[0]![1]).toMatchObject({
        amount_minor: "10000",
        currency: "USD",
      });
      if (fee_mode === "ADD")
        expect(posts(request)[0]![1]).toHaveProperty("fee_mode", "ADD");
      else expect(posts(request)[0]![1]).not.toHaveProperty("fee_mode");
    },
  );
  it("explains automatic confirmation without customer verification controls or treating a callback as paid", async () => {
    const { client, request } = fixture({
      page: {
        items: [{ ...payment, callback_received: true }],
        total: 1,
        next_cursor: null,
      },
    });
    const activity = vi.fn();
    render(
      <>
        <LanguageSwitcher />
        <Payments
          client={client}
          appId="test-app"
          admin
          active
          onActivityChange={activity}
        />
      </>,
    );
    await screen.findByText(/no manual status check is needed/);
    fireEvent.click(screen.getByText("Details", { exact: true }));
    fireEvent.click(screen.getByText("How results update"));
    expect(
      screen.getByText(/merchant APIs may use daily read-only checks/),
    ).toBeVisible();
    expect(
      screen.getByText(/a callback alone is not proof of payment/),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /Verify status/ })).toBeNull();
    expect(
      screen.queryByLabelText("Candidate provider transaction ID"),
    ).toBeNull();
    expect(screen.queryByText("Manual transaction recovery")).toBeNull();
    expect(screen.queryByText("Paid (UAT only)")).toBeNull();
    expect(activity).toHaveBeenLastCalledWith(false);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByText(/aucun contrôle manuel du statut n’est nécessaire/),
    ).toBeVisible();
    expect(
      screen.getByText(
        /les API des marchands peuvent faire l’objet de contrôles quotidiens en lecture seule/,
      ),
    ).toBeVisible();
    expect(
      screen.getByText(/une notification seule, ne prouve pas le paiement/),
    ).toBeVisible();
    expect(posts(request)).toHaveLength(0);
  });

  it.each(["pending", "unknown", "unavailable"] as const)(
    "caps automatic history refresh for %s records without disabling manual reads or rearming on visibility changes",
    async (state) => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      try {
        const { client, request } = fixture({
          page: {
            items: [
              {
                ...payment,
                state: state === "pending" ? "pending" : "unknown",
              },
            ],
            total: 1,
            next_cursor: null,
          },
        });
        const normal = request.getMockImplementation()!;
        let reads = 0;
        request.mockImplementation((path, body) => {
          if (!body && path.endsWith("/payments")) {
            ++reads;
            if (state === "unavailable" && reads > 1)
              return Promise.reject(new Error("synthetic history unavailable"));
          }
          return normal(path, body);
        });
        const view = render(
          <Payments client={client} appId="test-app" admin active />,
        );
        await act(async () => {});
        for (let index = 0; index < 12; ++index)
          await act(async () => {
            vi.advanceTimersByTime(10_000);
          });
        expect(reads).toBe(13);
        expect(
          screen.getByText(
            "Automatic history refresh is paused. Use Refresh history to load the latest recorded status.",
          ),
        ).toBeVisible();
        await act(async () => {
          vi.advanceTimersByTime(600_000);
        });
        expect(reads).toBe(13);
        await act(async () => {
          fireEvent.click(
            screen.getByRole("button", {
              name: "Refresh history (no provider call)",
            }),
          );
        });
        expect(reads).toBe(14);
        view.rerender(
          <Payments client={client} appId="test-app" admin active={false} />,
        );
        await act(async () => {
          vi.advanceTimersByTime(60_000);
        });
        expect(reads).toBe(14);
        view.rerender(
          <Payments client={client} appId="test-app" admin active />,
        );
        await act(async () => {});
        expect(reads).toBe(15);
        await act(async () => {
          vi.advanceTimersByTime(600_000);
        });
        expect(reads).toBe(15);
        expect(posts(request)).toHaveLength(0);
        view.unmount();
      } finally {
        vi.useRealTimers();
      }
    },
  );
  it.each(["older page", "another connection"])(
    "manually rotates off-page tracked receipts from %s after the cap without rearming automatic refresh",
    async (location) => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      try {
        const other = {
          ...connection,
          id: "d".repeat(32),
          name: "Another approved account",
        };
        const records = ["first", "second"].map((name, index) => ({
          ...payment,
          id: String(index).repeat(32),
          request_id: `${name}-request`,
          business_reference: `${name}-tracked-order`,
          state: "pending" as const,
        }));
        const { client, request } = fixture({
          connections: [connection, other],
        });
        const normal = request.getMockImplementation()!;
        let initial = true;
        let paid = false;
        const lookups: string[] = [];
        request.mockImplementation((path, body) => {
          if (path.endsWith("/status")) return normal(path, body);
          if (path.includes("?request_id=")) {
            const requestId = path.split("?request_id=")[1]!;
            expect(path).toContain(`/connections/${connection.id}/`);
            lookups.push(requestId);
            return Promise.resolve({
              items: [
                {
                  ...records.find((record) => record.request_id === requestId)!,
                  state: paid ? "paid" : "pending",
                },
              ],
              total: 1,
              next_cursor: null,
            });
          }
          const items = initial ? records : [];
          initial = false;
          return Promise.resolve({
            items,
            total: items.length,
            next_cursor: null,
          });
        });
        const view = render(
          <Payments client={client} appId="test-app" admin active />,
        );
        await act(async () => {});
        if (location === "another connection")
          await act(async () => {
            fireEvent.change(screen.getByLabelText("UAT payment connection"), {
              target: { value: other.id },
            });
          });
        for (let index = 0; index < 12; ++index)
          await act(async () => {
            vi.advanceTimersByTime(10_000);
          });
        expect(lookups).toEqual(
          Array.from(
            { length: 12 },
            (_, index) => records[index % 2]!.request_id,
          ),
        );
        expect(
          screen.getByText(
            "Automatic history refresh is paused. Use Refresh history to load the latest recorded status.",
          ),
        ).toBeVisible();
        paid = true;
        const refresh = () =>
          fireEvent.click(
            screen.getByRole("button", {
              name: "Refresh history (no provider call)",
            }),
          );
        await act(async () => {
          refresh();
        });
        expect(lookups).toHaveLength(13);
        expect(lookups[12]).toBe(records[0]!.request_id);
        expect(
          within(
            screen.getByRole("article", {
              name: `UAT payment ${records[0]!.business_reference}`,
            }),
          ).getByText("Paid (UAT only)"),
        ).toBeVisible();
        expect(
          within(
            screen.getByRole("article", {
              name: `UAT payment ${records[1]!.business_reference}`,
            }),
          ).getByText("Pending", { exact: true }),
        ).toBeVisible();
        await act(async () => {
          vi.advanceTimersByTime(600_000);
        });
        expect(lookups).toHaveLength(13);
        await act(async () => {
          refresh();
        });
        expect(lookups).toHaveLength(14);
        expect(lookups[13]).toBe(records[1]!.request_id);
        expect(
          within(
            screen.getByRole("article", {
              name: `UAT payment ${records[1]!.business_reference}`,
            }),
          ).getByText("Paid (UAT only)"),
        ).toBeVisible();
        expect(posts(request)).toHaveLength(0);
        view.unmount();
      } finally {
        vi.useRealTimers();
      }
    },
  );
  it.each(["rejected", "stalled"])(
    "loads available history after a %s tracked-receipt lookup without losing the receipt or restarting automatic refresh",
    async (failure) => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      try {
        const receipt = {
          ...payment,
          request_id: "tracked-request",
          state: "pending" as const,
        };
        const fresh = {
          ...payment,
          id: "f".repeat(32),
          business_reference: "Fresh selected history",
          state: "paid" as const,
        };
        const { client, request } = fixture();
        const normal = request.getMockImplementation()!;
        let failing = false;
        let reads = 0;
        request.mockImplementation((path, body) => {
          if (path.endsWith("/status")) return normal(path, body);
          if (path.includes("?request_id=")) {
            if (failing)
              return failure === "rejected"
                ? Promise.reject(new Error("synthetic lookup unavailable"))
                : new Promise<never>(() => {});
            return Promise.resolve({
              items: [receipt],
              total: 1,
              next_cursor: null,
            });
          }
          const items = ++reads === 1 ? [receipt] : failing ? [fresh] : [];
          return Promise.resolve({
            items,
            total: items.length,
            next_cursor: null,
          });
        });
        const view = render(
          <Payments client={client} appId="test-app" admin active />,
        );
        await act(async () => {});
        for (let index = 0; index < 12; ++index)
          await act(async () => {
            vi.advanceTimersByTime(10_000);
          });
        expect(reads).toBe(13);
        failing = true;
        await act(async () => {
          fireEvent.click(
            screen.getByRole("button", {
              name: "Refresh history (no provider call)",
            }),
          );
        });
        if (failure === "stalled")
          await act(async () => {
            vi.advanceTimersByTime(8_000);
          });
        expect(reads).toBe(14);
        expect(
          screen.getByRole("article", {
            name: "UAT payment Fresh selected history",
          }),
        ).toBeVisible();
        expect(
          within(
            screen.getByRole("article", {
              name: `UAT payment ${receipt.business_reference}`,
            }),
          ).getByText("Pending", { exact: true }),
        ).toBeVisible();
        expect(
          screen.getByText(
            "A tracked request could not be refreshed. Existing receipts and request IDs are retained. Refresh history to retry without a provider call.",
          ),
        ).toBeVisible();
        expect(screen.queryByText(/^History unavailable/)).toBeNull();
        await act(async () => {
          vi.advanceTimersByTime(600_000);
        });
        expect(reads).toBe(14);
        expect(posts(request)).toHaveLength(0);
        view.unmount();
      } finally {
        vi.useRealTimers();
      }
    },
  );
  it("restarts only a bounded refresh budget after a new explicitly confirmed test, without resending it", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const { client, request } = fixture({
        page: { items: [payment], total: 1, next_cursor: null },
      });
      const view = render(
        <Payments client={client} appId="test-app" admin active />,
      );
      await act(async () => {});
      for (let index = 0; index < 12; ++index)
        await act(async () => {
          vi.advanceTimersByTime(10_000);
        });
      const paused =
        "Automatic history refresh is paused. Use Refresh history to load the latest recorded status.";
      expect(screen.getByText(paused)).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Add UAT payment" }));
      fireEvent.change(screen.getByLabelText("Business reference"), {
        target: { value: "another-authorized-test" },
      });
      fireEvent.change(screen.getByLabelText("Amount (decimal, no grouping)"), {
        target: { value: "100" },
      });
      fireEvent.change(
        screen.getByLabelText(
          "Test phone number (not a card number / PAN or PIN)",
        ),
        { target: { value: "+15555550123" } },
      );
      fireEvent.change(screen.getByLabelText("Payment reason"), {
        target: { value: "SyntheticAuthorizedTest" },
      });
      review();
      await act(async () => {
        confirm();
      });
      expect(screen.queryByText(paused)).toBeNull();
      const reads = () =>
        request.mock.calls.filter(([path]) => path.endsWith("/payments"))
          .length;
      const before = reads();
      for (let index = 0; index < 12; ++index)
        await act(async () => {
          vi.advanceTimersByTime(10_000);
        });
      expect(reads()).toBe(before + 12);
      expect(screen.getByText(paused)).toBeVisible();
      await act(async () => {
        vi.advanceTimersByTime(600_000);
      });
      expect(reads()).toBe(before + 12);
      expect(posts(request)).toHaveLength(1);
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
  it("polls read-only history at a bounded interval until the provider-confirmed result is terminal", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const { client, request } = fixture();
      const normal = request.getMockImplementation()!;
      let reads = 0;
      request.mockImplementation((path, body) => {
        if (!body && path.endsWith("/payments"))
          return Promise.resolve({
            items: [
              {
                ...payment,
                state: ++reads >= 3 ? "paid" : "pending",
                callback_received: true,
              },
            ],
            total: 1,
            next_cursor: null,
          });
        return normal(path, body);
      });
      const view = render(
        <Payments client={client} appId="test-app" admin active />,
      );
      await act(async () => {});
      expect(reads).toBe(1);
      await act(async () => {
        vi.advanceTimersByTime(9_999);
      });
      expect(reads).toBe(1);
      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(reads).toBe(2);
      await act(async () => {
        vi.advanceTimersByTime(10_000);
      });
      expect(reads).toBe(3);
      expect(screen.getByText("Paid (UAT only)")).toBeInTheDocument();
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      expect(reads).toBe(3);
      expect(posts(request)).toHaveLength(0);
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["hide", "tab", "app", "user", "unmount", "timeout"] as const)(
    "aborts a single in-flight history poll on %s without provider requests",
    async (transition) => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      const signals: AbortSignal[] = [];
      const requests: string[] = [];
      const visibility = vi
        .spyOn(document, "visibilityState", "get")
        .mockReturnValue("visible");
      try {
        const fetch = vi.fn(
          async (
            input: RequestInfo | URL,
            init?: RequestInit,
          ): Promise<Response> => {
            const path = String(input);
            requests.push(path);
            expect(init?.method).toBe("GET");
            if (path.endsWith("/status"))
              return new Response(
                JSON.stringify({ enabled: true, connections: [connection] }),
              );
            const signal = init!.signal!;
            signals.push(signal);
            if (signals.length !== 2)
              return new Response(
                JSON.stringify({
                  items: [payment],
                  total: 1,
                  next_cursor: null,
                }),
              );
            return new Promise((_resolve, reject) => {
              signal.addEventListener(
                "abort",
                () => reject(new DOMException("Aborted", "AbortError")),
                { once: true },
              );
            });
          },
        );
        vi.stubGlobal("fetch", fetch);
        const client = new WorkspaceControlClient("synthetic-user-token");
        const view = render(
          <Payments client={client} appId="test-app" admin active />,
        );
        await act(async () => {});
        expect(signals).toHaveLength(1);
        await act(async () => {
          vi.advanceTimersByTime(10_000);
        });
        expect(signals).toHaveLength(2);
        const pending = signals[1]!;
        await act(async () => {
          vi.advanceTimersByTime(7_999);
        });
        expect(signals).toHaveLength(2);
        expect(pending.aborted).toBe(false);
        if (transition === "hide")
          view.rerender(
            <Payments client={client} appId="test-app" admin active={false} />,
          );
        else if (transition === "tab")
          act(() => {
            visibility.mockReturnValue("hidden");
            document.dispatchEvent(new Event("visibilitychange"));
          });
        else if (transition === "app")
          view.rerender(
            <Payments
              client={client}
              appId="another-app"
              admin
              active={false}
            />,
          );
        else if (transition === "user")
          view.rerender(
            <Payments
              client={new WorkspaceControlClient("another-synthetic-user")}
              appId="test-app"
              admin
              active
            />,
          );
        else if (transition === "unmount") view.unmount();
        else
          await act(async () => {
            vi.advanceTimersByTime(1);
          });
        expect(pending.aborted).toBe(true);
        await act(async () => {});
        if (transition === "timeout")
          expect(screen.getByText(/History unavailable/)).toBeInTheDocument();
        else if (transition !== "user") {
          const total = requests.length;
          await act(async () => {
            vi.advanceTimersByTime(60_000);
          });
          expect(requests).toHaveLength(total);
        }
        view.unmount();
      } finally {
        visibility.mockRestore();
        vi.useRealTimers();
      }
    },
  );

  it("times out stalled status reads through the Studio client and permits a scoped Reload without accepting late settings", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const held = deferred<Response>();
    let signal: AbortSignal | undefined;
    const fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method).toBe("GET");
      if (fetch.mock.calls.length === 1) {
        signal = init!.signal!;
        return held.promise;
      }
      return Promise.resolve(
        new Response(JSON.stringify({ enabled: false, connections: [] })),
      );
    });
    vi.stubGlobal("fetch", fetch);
    try {
      const client = new WorkspaceControlClient(
        "https://control.example.test",
        "synthetic-token",
      );
      const view = render(
        <Payments client={client} appId="test-app" admin active />,
      );
      await act(async () => {});
      await act(async () => {
        vi.advanceTimersByTime(8_000);
      });
      expect(signal!.aborted).toBe(true);
      expect(screen.queryByText("Loading payment settings…")).toBeNull();
      expect(
        screen.getByText("Payment settings unavailable."),
      ).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Reload payment settings" }),
        );
      });
      expect(
        screen.getByText("Payments are disabled on this deployment."),
      ).toBeInTheDocument();
      await act(async () => {
        held.resolve(
          new Response(
            JSON.stringify({ enabled: true, connections: [connection] }),
          ),
        );
      });
      expect(
        screen.queryByRole("button", { name: "Add UAT payment" }),
      ).toBeNull();
      expect(fetch).toHaveBeenCalledTimes(2);
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["hide", "user", "app", "unmount"] as const)(
    "cancels a stalled status read on %s and ignores its late response",
    async (scope) => {
      const held = deferred<Response>();
      let signal: AbortSignal | undefined;
      const fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        expect(init?.method).toBe("GET");
        if (fetch.mock.calls.length === 1) {
          signal = init!.signal!;
          return held.promise;
        }
        return Promise.resolve(
          new Response(JSON.stringify({ enabled: false, connections: [] })),
        );
      });
      vi.stubGlobal("fetch", fetch);
      const client = new WorkspaceControlClient(
        "https://control.example.test",
        "synthetic-token",
      );
      const view = render(
        <Payments client={client} appId="test-app" admin active />,
      );
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
      if (scope === "unmount") view.unmount();
      else
        view.rerender(
          <Payments
            client={
              scope === "user"
                ? new WorkspaceControlClient(
                    "https://control.example.test",
                    "other-user",
                  )
                : client
            }
            appId={scope === "app" ? "other-app" : "test-app"}
            admin
            active={scope !== "hide"}
          />,
        );
      expect(signal!.aborted).toBe(true);
      await act(async () => {
        held.resolve(
          new Response(
            JSON.stringify({ enabled: true, connections: [connection] }),
          ),
        );
      });
      if (scope === "hide")
        view.rerender(
          <Payments client={client} appId="test-app" admin active />,
        );
      if (scope !== "unmount") {
        await screen.findByText("Payments are disabled on this deployment.");
        expect(
          screen.queryByRole("button", { name: "Add UAT payment" }),
        ).toBeNull();
        expect(fetch).toHaveBeenCalledTimes(2);
        view.unmount();
      } else expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it("disables initiation before the approved start and enables it at the boundary with EN/FR guidance without sending anything", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const { client, request } = fixture({
        connections: [{ ...connection, approved_at: Date.now() / 1000 + 60 }],
      });
      const view = render(
        <>
          <LanguageSwitcher />
          <Payments client={client} appId="test-app" admin active />
        </>,
      );
      await act(async () => {});
      expect(
        screen.getByText(/UAT approval is not active yet/),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Add UAT payment" }),
      ).toBeDisabled();
      fireEvent.click(
        screen.getByRole("button", {
          name: "Français — Passer l’interface en français",
        }),
      );
      expect(
        screen.getByText(/L’approbation UAT n’est pas encore active/),
      ).toBeInTheDocument();
      await act(async () => {
        vi.advanceTimersByTime(59_999);
      });
      expect(
        screen.getByRole("button", { name: "Ajouter un paiement UAT" }),
      ).toBeDisabled();
      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(
        screen.getByRole("button", { name: "Ajouter un paiement UAT" }),
      ).toBeEnabled();
      expect(
        screen.queryByText(/L’approbation UAT n’est pas encore active/),
      ).toBeNull();
      expect(posts(request)).toHaveLength(0);
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("retains off-page receipts across new payments and routes, polling one request at a time in fair rotation until terminal", async () => {
    const merchant = {
      ...connection,
      id: "d".repeat(32),
      name: "Authored merchant route",
      mode: "merchant_api" as const,
    };
    const { client, request } = fixture({
      connections: [connection, merchant],
    });
    const normal = request.getMockImplementation()!;
    const records = new Map<string, PaymentView>();
    const lookups: string[] = [];
    const held = deferred<PaymentPage>();
    request.mockImplementation((path, body) => {
      if (path.endsWith("/status")) return normal(path, body);
      const connectionId = path.split("/connections/")[1]!.split("/")[0]!;
      if (body) {
        const command = body as {
          request_id: string;
          business_reference: string;
        };
        const record = {
          ...payment,
          id: records.size === 0 ? "a".repeat(32) : "b".repeat(32),
          request_id: command.request_id,
          business_reference: command.business_reference,
          connection_id: connectionId,
          mode:
            connectionId === merchant.id
              ? ("merchant_api" as const)
              : ("servinexa_makuta" as const),
          state: "pending" as const,
        };
        records.set(command.request_id, record);
        return Promise.resolve(record);
      }
      if (path.includes("?request_id=")) {
        const requestId = path.split("?request_id=")[1]!;
        expect(connectionId).toBe(records.get(requestId)!.connection_id);
        lookups.push(requestId);
        if (lookups.length === 1) return held.promise;
        return Promise.resolve({
          items: [{ ...records.get(requestId)!, state: "paid" }],
          total: 1,
          next_cursor: null,
        });
      }
      return Promise.resolve({
        items: Array.from({ length: 25 }, (_, index) => ({
          ...payment,
          id: index.toString(16).padStart(32, "e"),
          business_reference: `Newer-${index}`,
          connection_id: connectionId,
          state: "paid",
        })),
        total: 100,
        next_cursor: "older-payments",
      });
    });
    const view = render(
      <Payments client={client} appId="test-app" admin active />,
    );
    await add("1.23");
    review();
    confirm();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Add UAT payment" }),
      ).toBeEnabled(),
    );
    fireEvent.change(
      screen.getByRole("combobox", { name: "UAT payment connection" }),
      { target: { value: merchant.id } },
    );
    await add("2.34");
    fireEvent.change(screen.getByLabelText("Business reference"), {
      target: { value: "Another-authored-order" },
    });
    review();
    confirm();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Add UAT payment" }),
      ).toBeEnabled(),
    );
    const tracked = () =>
      screen.getByText(/Tracked UAT payments?/).closest("section")!;
    expect(within(tracked()).getAllByRole("article")).toHaveLength(2);
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      // Re-arm the visible polling effect under the controlled clock.
      view.rerender(
        <Payments client={client} appId="test-app" admin active={false} />,
      );
      view.rerender(<Payments client={client} appId="test-app" admin active />);
      await act(async () => {});
      await act(async () => {
        vi.advanceTimersByTime(10_000);
      });
      expect(lookups).toEqual([[...records.keys()][0]]);
      await act(async () => {
        vi.advanceTimersByTime(1_000);
      });
      expect(lookups).toHaveLength(1);
      await act(async () => {
        held.resolve({
          items: [records.values().next().value!],
          total: 1,
          next_cursor: null,
        });
      });
      expect(within(tracked()).getAllByRole("article")).toHaveLength(2);
      await act(async () => {
        vi.advanceTimersByTime(10_000);
      });
      expect(lookups).toEqual([...records.keys()]);
      await act(async () => {
        vi.advanceTimersByTime(10_000);
      });
      expect(lookups).toEqual([...records.keys(), [...records.keys()][0]]);
      await act(async () => {
        vi.advanceTimersByTime(30_000);
      });
      expect(lookups).toHaveLength(3);
      expect(
        within(
          screen.getByText("UAT payment history").closest("section")!,
        ).getAllByRole("article"),
      ).toHaveLength(25);
      expect(
        screen.getByText("Total recorded payments: 100"),
      ).toBeInTheDocument();
      expect(posts(request)).toHaveLength(2);
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("loads only on the first active visit, retaining the mounted draft afterward without eagerly loading another app", async () => {
    const { client, request } = fixture();
    const view = render(
      <Payments client={client} appId="test-app" admin active={false} />,
    );
    expect(request).not.toHaveBeenCalled();
    view.rerender(<Payments client={client} appId="test-app" admin active />);
    await add("1.23");
    const reads = request.mock.calls.length;
    view.rerender(
      <Payments client={client} appId="test-app" admin active={false} />,
    );
    expect(screen.getByLabelText("Business reference")).toHaveValue(
      "Authored-Order-7",
    );
    view.rerender(<Payments client={client} appId="test-app" admin active />);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(reads + 1));
    expect(screen.getByLabelText("Business reference")).toHaveValue(
      "Authored-Order-7",
    );
    view.rerender(
      <Payments client={client} appId="another-app" admin active={false} />,
    );
    expect(request).toHaveBeenCalledTimes(reads + 1);
    expect(screen.queryByLabelText("Business reference")).toBeNull();
  });

  it("closes confirmation and disables calls when approval expires without another interaction", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const { client, request } = fixture({
        connections: [{ ...connection, expires_at: Date.now() / 1000 + 60 }],
      });
      render(<Payments client={client} appId="test-app" admin active />);
      await act(async () => {});
      fireEvent.click(screen.getByRole("button", { name: "Add UAT payment" }));
      for (const [label, value] of [
        ["Business reference", "Expiry-test"],
        ["Amount (decimal, no grouping)", "1.23"],
        ["Test phone number (not a card number / PAN or PIN)", "+15555550123"],
        ["Payment reason", "AuthorizedExpiryTest"],
      ])
        fireEvent.change(screen.getByLabelText(label!), { target: { value } });
      review();
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(60_001);
      });
      act(() => {
        vi.advanceTimersByTime(1_000);
      });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(
        screen.getByText(/Keep any unresolved request unchanged/),
      ).toBeInTheDocument();
      vi.useRealTimers();
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Review UAT payment" }),
        ).toBeDisabled(),
      );
      expect(
        screen.getByRole("button", { name: "Cancel payment" }),
      ).toBeEnabled();
      expect(posts(request)).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("localizes native operator names while preserving protocol values and merchant-authored labels", async () => {
    const nativeOperators = {
      DRC_MPESA: "M-Pesa",
      DRC_AIRTEL_MONEY: "Airtel Money",
      DRC_ORANGE_MONEY: "Orange Money",
      DRC_AFRIMONEY: "AfriMoney",
      DRC_RAKKACASH: "RakkaCash",
      DRC_FIRSTBANK: "FirstBank",
      DRC_ECOBANKPAY: "Ecobank Pay",
      DRC_VISA_CP: "Visa (card present)",
      DRC_VISA_CNP: "Visa (card not present)",
      DRC_FINCA: "FINCA",
      Authored_Unknown_Route: "Authored_Unknown_Route",
    };
    const { client, request } = fixture({
      connections: [{ ...connection, operators: Object.keys(nativeOperators) }],
    });
    const view = render(
      <>
        <LanguageSwitcher />
        <Payments client={client} appId="native-app" admin active />
      </>,
    );
    await add("1.23");
    const select = screen.getByLabelText("Payment operator");
    for (const [value, label] of Object.entries(nativeOperators)) {
      expect(within(select).getByRole("option", { name: label })).toHaveValue(
        value,
      );
    }
    fireEvent.change(select, { target: { value: "DRC_VISA_CNP" } });
    fireEvent.change(
      screen.getByLabelText("Test email (required for card checkout)"),
      { target: { value: "synthetic@example.test" } },
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(screen.getByLabelText("Opérateur de paiement")).toHaveValue(
      "DRC_VISA_CNP",
    );
    expect(
      screen.getByRole("option", { name: "Visa (paiement à distance)" }),
    ).toHaveValue("DRC_VISA_CNP");
    expect(
      screen.getByRole("option", { name: "Visa (carte présente)" }),
    ).toHaveValue("DRC_VISA_CP");
    fireEvent.click(
      screen.getByRole("button", { name: "Examiner le paiement UAT" }),
    );
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Confirmer le paiement UAT",
      }),
    );
    await waitFor(() => expect(posts(request)).toHaveLength(1));
    expect(posts(request)[0]![1]).toMatchObject({ operator: "DRC_VISA_CNP" });
    const merchant = fixture({
      connections: [
        {
          ...connection,
          mode: "merchant_api",
          operators: ["My_Authored_Gateway", "DRC_MPESA"],
        },
      ],
    });
    view.rerender(
      <Payments client={merchant.client} appId="merchant-app" admin active />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Ajouter un paiement UAT" }),
    );
    expect(
      screen.getByRole("option", { name: "My_Authored_Gateway" }),
    ).toHaveValue("My_Authored_Gateway");
    expect(screen.getByRole("option", { name: "DRC_MPESA" })).toHaveValue(
      "DRC_MPESA",
    );
  });

  it("keeps the deployment-disabled feature read-only and never dispatches", async () => {
    const { client, request } = fixture({ enabled: false });
    render(<Payments client={client} appId="synthetic/app" admin active />);
    expect(
      await screen.findByText("Payments are disabled on this deployment."),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Add UAT payment" }),
    ).toBeNull();
    expect(request.mock.calls).toEqual([
      [
        "/payments/apps/synthetic%2Fapp/status",
        undefined,
        "GET",
        expect.any(AbortSignal),
      ],
    ]);
  });

  it("exposes safe paginated history and collapsed Copy ID to a read-only user", async () => {
    const { client, request } = fixture({
      page: { items: [payment], total: 109, next_cursor: "opaque/+?cursor" },
    });
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<Payments client={client} appId="test-app" admin={false} active />);
    const record = await screen.findByRole("article", {
      name: "UAT payment Authored-Order-7",
    });
    expect(screen.getByText("Total recorded payments: 109")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Add UAT payment" }),
    ).toBeDisabled();
    expect(
      screen.queryByRole("button", {
        name: "Verify status with provider · Authored-Order-7",
      }),
    ).toBeNull();
    expect(
      within(record).getByText(
        (_text, element) =>
          element?.tagName === "P" &&
          element.textContent === "90071992547409.93 USD · TEST_MOBILE",
      ),
    ).toBeVisible();
    expect(within(record).getByRole("link")).toHaveAttribute(
      "rel",
      "noopener noreferrer",
    );
    const details = within(record)
      .getByText("Payment technical details")
      .closest("details")!;
    expect(details).not.toHaveAttribute("open");
    fireEvent.click(within(record).getByText("Payment technical details"));
    fireEvent.click(
      within(details).getByRole("button", {
        name: "Copy ID · Payment ID · Authored-Order-7",
      }),
    );
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(payment.id));
    fireEvent.click(screen.getByRole("button", { name: "Next payment page" }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.stringContaining("?cursor=opaque%2F%2B%3Fcursor"),
        undefined,
        "GET",
        expect.any(AbortSignal),
      ),
    );
    expect(posts(request)).toHaveLength(0);
  });

  it.each(["recorded", "reconstructed"] as const)(
    "shows and copies %s creation evidence in collapsed read-only details and preserves it when switching to French without provider calls",
    async (validation_basis) => {
      const evidence: NonNullable<PaymentView["creation_evidence"]> = {
        events: [
          {
            stage: "create",
            code: "HTTP_RESPONSE_RECEIVED",
            observed_at: 1700000001.125,
            http_status: 200,
          },
        ],
        validation_basis,
        validation_issues: ["AMOUNT_MISMATCH", "FEE_TOTAL_MISMATCH"],
        comparison: {
          requested_amount: "1000.05",
          requested_currency: "CDF",
          requested_fee_mode: "DEDUCT",
          returned_amount: "1000.00",
          returned_currency: "CDF",
          returned_fee_mode: "DEDUCT",
          returned_fee: "5.00",
          returned_debit: "1000.00",
          returned_credit: "995.00",
          returned_transaction_id: "synthetic-unvalidated-id",
          reference_matches: true,
        },
      };
      const { client, request } = fixture({
        page: {
          items: [{ ...payment, creation_evidence: evidence }],
          total: 1,
          next_cursor: null,
        },
      });
      const writeText = vi.fn<(value: string) => Promise<void>>(async () => {});
      vi.stubGlobal("navigator", { clipboard: { writeText } });
      render(
        <>
          <LanguageSwitcher />
          <Payments client={client} appId="test-app" admin={false} active />
        </>,
      );
      const record = await screen.findByRole("article", {
        name: "UAT payment Authored-Order-7",
      });
      const details = within(record)
        .getByText("Payment technical details")
        .closest("details")!;
      expect(details).not.toHaveAttribute("open");
      fireEvent.click(within(record).getByText("Payment technical details"));
      const evidencePanel = within(record).getByRole("region", {
        name: "Creation response evidence",
      });
      expect(evidencePanel).toHaveTextContent(
        validation_basis === "recorded"
          ? "These validation reasons were recorded when the response was rejected."
          : "they are not original server-log messages",
      );
      expect(evidencePanel).toHaveTextContent("1000.05");
      expect(evidencePanel).toHaveTextContent("1000.00");
      expect(evidencePanel).toHaveTextContent("995.00");
      expect(evidencePanel).toHaveTextContent("HTTP 200");
      expect(evidencePanel).toHaveTextContent(
        "not proof of a validated association",
      );
      fireEvent.click(
        within(evidencePanel).getByRole("button", {
          name: "Copy creation evidence · Authored-Order-7",
        }),
      );
      await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
      expect(within(evidencePanel).getByRole("status")).toHaveTextContent(
        "Creation evidence copied.",
      );
      expect(screen.queryByText("ID copied.")).toBeNull();
      expect(JSON.parse(writeText.mock.calls[0]![0])).toEqual({
        payment_id: payment.id,
        business_reference: payment.business_reference,
        creation_evidence: evidence,
      });
      fireEvent.click(
        within(evidencePanel).getByRole("button", {
          name: "Copy ID · Returned transaction ID · Authored-Order-7",
        }),
      );
      await waitFor(() =>
        expect(writeText).toHaveBeenLastCalledWith("synthetic-unvalidated-id"),
      );
      fireEvent.click(
        screen.getByRole("button", {
          name: "Français — Passer l’interface en français",
        }),
      );
      expect(details).toHaveAttribute("open");
      const french = within(record).getByRole("region", {
        name: "Preuves de la réponse de création",
      });
      expect(french).toHaveTextContent(
        validation_basis === "recorded"
          ? "Ces motifs de validation ont été enregistrés lors du rejet de la réponse."
          : "ce ne sont pas des messages du journal d’origine",
      );
      expect(french).toHaveTextContent(
        "Le montant renvoyé diffère du montant demandé.",
      );
      expect(french).toHaveTextContent("1000.05");
      expect(posts(request)).toHaveLength(0);
      expect(
        screen.getByRole("button", { name: "Ajouter un paiement UAT" }),
      ).toBeDisabled();
    },
  );

  it("offers a selected, read-only redacted JSON fallback after clipboard failure, preserving it in French and clearing it after a successful retry", async () => {
    const evidence: NonNullable<PaymentView["creation_evidence"]> = {
      events: [],
      validation_basis: "recorded",
      validation_issues: ["AMOUNT_MISMATCH", "FEE_TOTAL_MISMATCH"],
      comparison: {
        requested_amount: "90071992547409.93",
        requested_currency: "USD",
        requested_fee_mode: "DEDUCT",
        returned_amount: null,
        returned_currency: "USD",
        returned_fee_mode: "DEDUCT",
        returned_fee: null,
        returned_debit: null,
        returned_credit: null,
        returned_transaction_id: null,
        reference_matches: true,
        redacted_fields: [
          "returned_amount",
          "returned_fee",
          "returned_debit",
          "returned_credit",
          "returned_transaction_id",
        ],
      },
    };
    const { client, request } = fixture({
      page: {
        items: [{ ...payment, creation_evidence: evidence }],
        total: 1,
        next_cursor: null,
      },
    });
    const writeText = vi
      .fn<(value: string) => Promise<void>>()
      .mockRejectedValue(new Error("synthetic clipboard denial"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(
      <>
        <LanguageSwitcher />
        <Payments client={client} appId="test-app" admin={false} active />
      </>,
    );
    const record = await screen.findByRole("article", {
      name: "UAT payment Authored-Order-7",
    });
    fireEvent.click(within(record).getByText("Payment technical details"));
    const panel = within(record).getByRole("region", {
      name: "Creation response evidence",
    });
    expect(
      within(panel).getAllByText("Withheld (sensitive echo)"),
    ).toHaveLength(5);
    expect(
      within(panel).queryByRole("button", {
        name: "Copy ID · Returned transaction ID · Authored-Order-7",
      }),
    ).toBeNull();
    fireEvent.click(
      within(panel).getByRole("button", {
        name: "Copy creation evidence · Authored-Order-7",
      }),
    );
    const fallback = (await within(panel).findByRole("textbox", {
      name: "Creation evidence JSON · Authored-Order-7",
    })) as HTMLTextAreaElement;
    expect(fallback).toHaveAttribute("readonly");
    expect(fallback).toHaveFocus();
    expect(fallback.selectionStart).toBe(0);
    expect(fallback.selectionEnd).toBe(fallback.value.length);
    expect(JSON.parse(fallback.value)).toEqual({
      payment_id: payment.id,
      business_reference: payment.business_reference,
      creation_evidence: evidence,
    });
    expect(within(panel).getByRole("status")).toHaveTextContent(
      "Could not copy creation evidence. Select and copy the JSON below.",
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      within(panel).getByRole("textbox", {
        name: "Preuves de création JSON · Authored-Order-7",
      }),
    ).toHaveValue(fallback.value);
    expect(within(panel).getByRole("status")).toHaveTextContent(
      "Impossible de copier les preuves de création.",
    );
    expect(
      within(panel).getAllByText("Masqué (donnée sensible répétée)"),
    ).toHaveLength(5);
    writeText.mockResolvedValueOnce(undefined);
    fireEvent.click(
      within(panel).getByRole("button", {
        name: "Copier les preuves de création · Authored-Order-7",
      }),
    );
    await waitFor(() =>
      expect(within(panel).getByRole("status")).toHaveTextContent(
        "Preuves de création copiées.",
      ),
    );
    expect(within(panel).queryByRole("textbox")).toBeNull();
    expect(posts(request)).toHaveLength(0);
  });

  it("requires a fresh explicit confirmation and sends exact configured minor units once", async () => {
    const { client, request } = fixture();
    render(<Payments client={client} appId="test-app" admin active />);
    await add();
    expect(screen.getByLabelText("Business reference")).toHaveFocus();
    review();
    expect(posts(request)).toHaveLength(0);
    const dialog = screen.getByRole("dialog", {
      name: "Confirm UAT payment and automatic status checks",
    });
    expect(
      within(dialog).getByText("Authored-Order-7 · 90071992547409.93 USD"),
    ).toBeVisible();
    expect(
      within(dialog).getByText(
        /authorizes real UAT payment initiation and automatic provider status checks/,
      ),
    ).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(posts(request)).toHaveLength(0);
    review();
    confirm();
    await waitFor(() => expect(posts(request)).toHaveLength(1));
    const [path, body] = posts(request)[0]!;
    expect(path).toBe(
      `/payments/apps/test-app/connections/${connection.id}/payments`,
    );
    expect(body).toEqual({
      request_id: expect.stringMatching(/^[a-f0-9]{32}$/),
      business_reference: "Authored-Order-7",
      amount_minor: "9007199254740993",
      currency: "USD",
      minor_unit_exponent: 2,
      operator: "TEST_MOBILE",
      account_number: "+15555550123",
      reason: "SyntheticAuthorizedTest",
      confirmProviderCalls: true,
    });
    await screen.findByText("Unknown — awaiting automatic confirmation");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("uses each recorded payment’s account route, not a changed connection mode", async () => {
    const { client } = fixture({
      connections: [{ ...connection, mode: "merchant_api" }],
      page: { items: [payment], total: 1, next_cursor: null },
    });
    render(<Payments client={client} appId="test-app" admin active />);
    const record = await screen.findByRole("article", {
      name: "UAT payment Authored-Order-7",
    });
    expect(
      within(record).getByText("Servinexa’s own MAKUTA account"),
    ).toBeVisible();
    fireEvent.click(screen.getByText("Details", { exact: true }));
    fireEvent.click(screen.getByText("Connection technical details"));
    expect(
      screen.getByText(
        "Account route: Merchant-owned API (not customer MAKUTA credentials)",
      ),
    ).toBeVisible();
  });

  it("does not mistake a failed history refresh for an uncertain provider call", async () => {
    const { client, request } = fixture();
    const normal = request.getMockImplementation()!;
    let submitted = false;
    request.mockImplementation((path, body) => {
      if (body) submitted = true;
      else if (submitted && path.endsWith("/payments"))
        return Promise.reject(new Error("synthetic history unavailable"));
      return normal(path, body);
    });
    render(<Payments client={client} appId="test-app" admin active />);
    await add("1.23");
    review();
    confirm();
    await screen.findByText(
      "History unavailable. Refresh history to retry without a provider call.",
    );
    expect(posts(request)).toHaveLength(1);
    expect(
      screen.queryByRole("button", {
        name: "Refresh original request (no provider call)",
      }),
    ).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(["1.001", "0", "1e2", "1,000.00", "10000000000000000.00"])(
    "rejects inexact, grouped, nonpositive or oversized decimal amount %s without provider calls",
    async (amount) => {
      const { client, request } = fixture();
      render(<Payments client={client} appId="test-app" admin active />);
      await add(amount);
      review();
      expect(
        screen.getByText(
          "Enter a positive exact amount using the configured currency precision.",
        ),
      ).toBeVisible();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(posts(request)).toHaveLength(0);
    },
  );

  it.each([
    ["JPY", "12", "12"],
    ["BHD", "0,001", "1"],
  ])(
    "converts %s with its configured exponent without Number rounding",
    async (currency, amount, minor) => {
      const { client, request } = fixture();
      render(<Payments client={client} appId="test-app" admin active />);
      await add(amount);
      fireEvent.change(screen.getByLabelText("Currency"), {
        target: { value: currency },
      });
      review();
      confirm();
      await waitFor(() => expect(posts(request)).toHaveLength(1));
      expect(posts(request)[0]![1]).toMatchObject({
        currency,
        amount_minor: minor,
      });
    },
  );

  it.each([
    "matching_pending",
    "matching_paid",
    "different_request",
    "legacy",
    "other_connection",
  ] as const)(
    "polls empty uncertain-create history and hands off only the exact current-route request (%s)",
    async (kind) => {
      const { client, request } = fixture();
      const normal = request.getMockImplementation()!;
      let reads = 0;
      let creationRequest: string | undefined;
      request.mockImplementation((path, body) => {
        if (body) {
          creationRequest = (body as { request_id: string }).request_id;
          return Promise.reject(
            new TypeError("synthetic lost create response"),
          );
        }
        if (path.endsWith("/payments")) {
          ++reads;
          return Promise.resolve({
            items:
              reads <= 2
                ? []
                : [
                    {
                      ...payment,
                      state: kind === "matching_pending" ? "pending" : "paid",
                      callback_received: true,
                      connection_id:
                        kind === "other_connection"
                          ? "other-connection"
                          : connection.id,
                      request_id:
                        kind === "legacy"
                          ? undefined
                          : kind === "different_request"
                            ? "other-request"
                            : creationRequest,
                    },
                  ],
            total: reads <= 2 ? 0 : 1,
            next_cursor: null,
          });
        }
        return normal(path, body);
      });
      const activity = vi.fn();
      const view = render(
        <Payments
          client={client}
          appId="test-app"
          admin
          active
          onActivityChange={activity}
        />,
      );
      await add("1.23");
      review();
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      try {
        await act(async () => {
          confirm();
        });
        expect(reads).toBe(2);
        expect(
          screen.getByText("No recorded UAT payments."),
        ).toBeInTheDocument();
        expect(screen.getByLabelText("Business reference")).toBeDisabled();
        expect(activity).toHaveBeenLastCalledWith(true);
        await act(async () => {
          vi.advanceTimersByTime(10_000);
        });
        expect(reads).toBe(3);
        if (kind.startsWith("matching_")) {
          expect(screen.queryByLabelText("Business reference")).toBeNull();
          expect(activity).toHaveBeenLastCalledWith(false);
          expect(screen.getByText(/^Request recorded\./)).toBeInTheDocument();
        } else {
          expect(screen.getByLabelText("Business reference")).toBeDisabled();
          expect(activity).toHaveBeenLastCalledWith(true);
        }
        await act(async () => {
          vi.advanceTimersByTime(10_000);
        });
        expect(reads).toBe(kind === "matching_paid" ? 3 : 4);
        expect(posts(request)).toHaveLength(1);
        expect(
          (posts(request)[0]![1] as { request_id: string }).request_id,
        ).toBe(creationRequest);
        view.unmount();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([
    "matching",
    "different_request",
    "legacy",
    "other_connection",
    "hidden",
  ] as const)(
    "looks up an uncertain creation beyond the first history page without replacing history or accepting an unsafe result (%s)",
    async (kind) => {
      const recent: PaymentPage = {
        items: Array.from({ length: 25 }, (_, index) => ({
          ...payment,
          id: index.toString(16).padStart(32, "e"),
          business_reference: `Newer-order-${index}`,
          state: "paid",
        })),
        total: 100,
        next_cursor: "older-payments",
      };
      const { client, request } = fixture({ page: recent });
      const normal = request.getMockImplementation()!;
      const held = deferred<PaymentPage>();
      let creationRequest: string | undefined;
      let lookups = 0;
      request.mockImplementation((path, body) => {
        if (body) {
          creationRequest = (body as { request_id: string }).request_id;
          return Promise.reject(
            new TypeError("synthetic lost create response"),
          );
        }
        if (path.includes("?request_id=")) {
          ++lookups;
          expect(path).toBe(
            `/payments/apps/test-app/connections/${connection.id}/payments?request_id=${creationRequest}`,
          );
          if (lookups === 1)
            return Promise.resolve({ items: [], total: 0, next_cursor: null });
          if (kind === "hidden") return held.promise;
          return Promise.resolve({
            items: [
              {
                ...payment,
                state: kind === "matching" && lookups >= 3 ? "paid" : "pending",
                callback_received: true,
                request_id:
                  kind === "legacy"
                    ? undefined
                    : kind === "different_request"
                      ? "other-request"
                      : creationRequest,
                connection_id:
                  kind === "other_connection"
                    ? "other-connection"
                    : connection.id,
              },
            ],
            total: 1,
            next_cursor: null,
          });
        }
        return normal(path, body);
      });
      const activity = vi.fn();
      const view = render(
        <Payments
          client={client}
          appId="test-app"
          admin
          active
          onActivityChange={activity}
        />,
      );
      await add("1.23");
      review();
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      try {
        await act(async () => {
          confirm();
        });
        expect(screen.getByLabelText("Business reference")).toBeDisabled();
        await act(async () => {
          vi.advanceTimersByTime(10_000);
        });
        expect(lookups).toBe(2);
        if (kind === "hidden") {
          view.rerender(
            <Payments
              client={client}
              appId="test-app"
              admin
              active={false}
              onActivityChange={activity}
            />,
          );
          await act(async () => {
            held.resolve({
              items: [{ ...payment, request_id: creationRequest }],
              total: 1,
              next_cursor: null,
            });
          });
        }
        if (kind === "matching") {
          expect(screen.queryByLabelText("Business reference")).toBeNull();
          expect(activity).toHaveBeenLastCalledWith(false);
        } else {
          expect(screen.getByLabelText("Business reference")).toBeDisabled();
          expect(activity).toHaveBeenLastCalledWith(true);
        }
        expect(
          screen.getByText("Total recorded payments: 100"),
        ).toBeInTheDocument();
        expect(
          within(screen.getByText("UAT payment history").closest("section")!)
            .getAllByRole("article", { hidden: true })
            .map((record) => record.getAttribute("aria-label")),
        ).toEqual(
          recent.items.map(
            (record) => `UAT payment ${record.business_reference}`,
          ),
        );
        expect(
          screen
            .getAllByRole("article", { hidden: true })
            .some(
              (record) =>
                record.getAttribute("aria-label") ===
                `UAT payment ${payment.business_reference}`,
            ),
        ).toBe(kind === "matching");
        if (kind === "matching") {
          expect(screen.getByText("Tracked UAT payment")).toBeInTheDocument();
          await act(async () => {
            vi.advanceTimersByTime(10_000);
          });
          expect(lookups).toBe(3);
          await act(async () => {
            vi.advanceTimersByTime(30_000);
          });
          expect(lookups).toBe(3);
          expect(
            within(
              screen.getByText("Tracked UAT payment").closest("section")!,
            ).getByText("Paid (UAT only)"),
          ).toBeInTheDocument();
        }
        expect(posts(request)).toHaveLength(1);
        view.unmount();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("does not discard editable unsent inputs even if history contains the same request ID and business reference", async () => {
    const { client, request } = fixture();
    const normal = request.getMockImplementation()!;
    const historyRequest: { value?: string } = {};
    request.mockImplementation((path, body) =>
      !body && path.endsWith("/payments")
        ? Promise.resolve({
            items: [{ ...payment, request_id: historyRequest.value }],
            total: 1,
            next_cursor: null,
          })
        : normal(path, body),
    );
    const activity = vi.fn();
    render(
      <Payments
        client={client}
        appId="test-app"
        admin
        active
        onActivityChange={activity}
      />,
    );
    await add("1.23");
    historyRequest.value = screen
      .getByText("Details", { exact: true })
      .closest("details")!
      .querySelector("code")!.textContent!;
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "Refresh history (no provider call)",
        }),
      );
    });
    expect(screen.getByLabelText("Business reference")).toHaveValue(
      payment.business_reference,
    );
    expect(screen.getByLabelText("Payment reason")).toHaveValue(
      "SyntheticAuthorizedTest",
    );
    expect(screen.getByLabelText("Business reference")).toBeEnabled();
    expect(activity).toHaveBeenLastCalledWith(true);
    expect(posts(request)).toHaveLength(0);
  });

  it("retains the exact create ID and body after network uncertainty and never automatically retries", async () => {
    const { client, request } = fixture();
    const normal = request.getMockImplementation()!;
    let recover = false;
    let requestId: string | undefined;
    request.mockImplementation(async (path, body) => {
      if (body) {
        requestId = (body as { request_id: string }).request_id;
        throw new TypeError("synthetic transport uncertainty");
      }
      if (recover && path.includes("?request_id="))
        return {
          items: [{ ...payment, request_id: requestId }],
          total: 1,
          next_cursor: null,
        };
      return normal(path, body);
    });
    render(<Payments client={client} appId="test-app" admin active />);
    await add("1.23");
    review();
    confirm();
    const refresh = await screen.findByRole("button", {
      name: "Refresh original request (no provider call)",
    });
    await waitFor(() => expect(refresh).toBeEnabled());
    expect(
      screen.getByLabelText("Amount (decimal, no grouping)"),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Add UAT payment" }),
    ).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Cancel payment" })).toBeNull();
    expect(posts(request)).toHaveLength(1);
    recover = true;
    fireEvent.click(refresh);
    await waitFor(() =>
      expect(screen.queryByLabelText("Business reference")).toBeNull(),
    );
    expect(posts(request)).toHaveLength(1);
    await screen.findByText("Unknown — awaiting automatic confirmation");
  });

  it.each(["empty", "offline", "stalled"] as const)(
    "allows explicitly confirmed local dismissal after %s recovery without cancellation, another create or a new ID",
    async (recovery) => {
      const { client, request } = fixture();
      const normal = request.getMockImplementation()!;
      const held = deferred<PaymentPage>();
      const ids = vi.spyOn(crypto, "randomUUID");
      let requestId: string | undefined;
      let signal: AbortSignal | undefined;
      request.mockImplementation(
        (path, body, _method?: string, recoverySignal?: AbortSignal) => {
          if (body) {
            requestId = (body as { request_id: string }).request_id;
            return Promise.reject(
              new TypeError("synthetic uncertain initiation"),
            );
          }
          if (path.includes("?request_id=")) {
            signal = recoverySignal;
            if (recovery === "offline")
              return Promise.reject(
                new TypeError("synthetic offline recovery"),
              );
            if (recovery === "stalled") return held.promise;
          }
          return normal(path, body);
        },
      );
      const activity = vi.fn();
      render(
        <>
          <LanguageSwitcher />
          <Payments
            client={client}
            appId="test-app"
            admin
            active
            onActivityChange={activity}
          />
        </>,
      );
      await add("1.23");
      review();
      confirm();
      const stop = await screen.findByRole("button", {
        name: "Stop tracking this request",
      });
      await waitFor(() => expect(stop).toBeEnabled());
      if (recovery === "offline")
        await screen.findByText(/A tracked request could not be refreshed/);
      fireEvent.click(stop);
      const dialog = screen.getByRole("dialog");
      expect(
        within(dialog).getByText(
          /It does not cancel the payment: the outcome remains unknown and the payment may still process/,
        ),
      ).toBeVisible();
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Keep tracking" }),
      );
      expect(screen.getByLabelText("Business reference")).toBeDisabled();
      expect(activity).toHaveBeenLastCalledWith(true);
      expect(posts(request)).toHaveLength(1);
      fireEvent.click(
        screen.getByRole("button", {
          name: "Français — Passer l’interface en français",
        }),
      );
      fireEvent.click(
        screen.getByRole("button", {
          name: "Arrêter le suivi de cette demande",
        }),
      );
      expect(
        within(screen.getByRole("dialog")).getByText(
          /Cela n’annule pas le paiement : son résultat reste inconnu et il peut encore être traité/,
        ),
      ).toBeVisible();
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "Confirmer l’arrêt du suivi",
        }),
      );
      await screen.findByText(/^Le suivi local est arrêté/);
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Ajouter un paiement UAT" }),
        ).toHaveFocus(),
      );
      expect(
        screen.getByRole("combobox", { name: "Connexion de paiement UAT" }),
      ).toBeEnabled();
      expect(screen.queryByLabelText("Référence métier")).toBeNull();
      expect(activity).toHaveBeenLastCalledWith(false);
      if (recovery === "stalled") {
        expect(signal!.aborted).toBe(true);
        await act(async () => {
          held.resolve({
            items: [{ ...payment, request_id: requestId }],
            total: 1,
            next_cursor: null,
          });
        });
        expect(screen.queryByText("Paiement UAT suivi")).toBeNull();
        expect(activity).toHaveBeenLastCalledWith(false);
      }
      expect(ids).toHaveBeenCalledTimes(1);
      expect(posts(request)).toHaveLength(1);
      ids.mockRestore();
    },
  );

  it("automatically hands off a matching server record while local dismissal confirmation is open", async () => {
    const { client, request } = fixture();
    const normal = request.getMockImplementation()!;
    const held = deferred<PaymentPage>();
    let requestId: string | undefined;
    request.mockImplementation((path, body) => {
      if (body) {
        requestId = (body as { request_id: string }).request_id;
        return Promise.reject(new TypeError("synthetic uncertain initiation"));
      }
      if (path.includes("?request_id=")) return held.promise;
      return normal(path, body);
    });
    const activity = vi.fn();
    render(
      <Payments
        client={client}
        appId="test-app"
        admin
        active
        onActivityChange={activity}
      />,
    );
    await add("1.23");
    review();
    confirm();
    const stop = await screen.findByRole("button", {
      name: "Stop tracking this request",
    });
    await waitFor(() => expect(stop).toBeEnabled());
    fireEvent.click(stop);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await act(async () => {
      held.resolve({
        items: [{ ...payment, request_id: requestId }],
        total: 1,
        next_cursor: null,
      });
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByLabelText("Business reference")).toBeNull();
    expect(screen.getByText("Tracked UAT payment")).toBeInTheDocument();
    expect(screen.queryByText(/^Local tracking stopped/)).toBeNull();
    expect(activity).toHaveBeenLastCalledWith(false);
    expect(posts(request)).toHaveLength(1);
  });

  it("refreshes an increased operator deadline before creation in an already-open session", async () => {
    const { client, request } = fixture();
    const normal = request.getMockImplementation()!;
    const held = deferred<PaymentView>();
    let statusReads = 0;
    let postSignal: AbortSignal | undefined;
    request.mockImplementation(
      (path, body, _method?: string, signal?: AbortSignal) => {
        if (path.endsWith("/status"))
          return Promise.resolve({
            enabled: true,
            connections: [
              {
                ...connection,
                create_timeout_seconds: ++statusReads === 1 ? 60 : 120,
              },
            ],
          });
        if (body) {
          postSignal = signal;
          return held.promise.then(() => normal(path, body));
        }
        return normal(path, body);
      },
    );
    const view = render(
      <Payments client={client} appId="test-app" admin active />,
    );
    await add("1.23");
    review();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      await act(async () => {
        confirm();
      });
      expect(statusReads).toBe(2);
      expect(posts(request)).toHaveLength(1);
      await act(async () => {
        vi.advanceTimersByTime(75_000);
      });
      expect(postSignal!.aborted).toBe(false);
      expect(
        screen.queryByText(/^The initiation response timed out/),
      ).toBeNull();
      await act(async () => {
        held.resolve(payment);
      });
      expect(screen.queryByLabelText("Business reference")).toBeNull();
      expect(posts(request)).toHaveLength(1);
    } finally {
      view.unmount();
      vi.useRealTimers();
    }
  });

  it("preserves the draft and blocks dispatch when refreshing the creation deadline fails", async () => {
    const { client, request } = fixture();
    const normal = request.getMockImplementation()!;
    let statusReads = 0;
    request.mockImplementation((path, body) => {
      if (path.endsWith("/status") && ++statusReads === 2)
        return Promise.reject(new Error("synthetic settings outage"));
      return normal(path, body);
    });
    render(<Payments client={client} appId="test-app" admin active />);
    await add("1.23");
    review();
    confirm();
    await screen.findByText("Payment settings unavailable.");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts(request)).toHaveLength(0);
    expect(screen.getByLabelText("Business reference")).toHaveValue(
      "Authored-Order-7",
    );
    expect(
      screen.getByRole("button", { name: "Review UAT payment" }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Reload payment settings" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Review UAT payment" }),
      ).toBeEnabled(),
    );
    expect(posts(request)).toHaveLength(0);
    expect(screen.getByLabelText("Business reference")).toHaveValue(
      "Authored-Order-7",
    );
    expect(screen.getByLabelText("Business reference")).toBeEnabled();
  });

  it.each([
    { transport: "ignores_signal", seconds: undefined, deadline: 30_000 },
    { transport: "rejects_on_abort", seconds: undefined, deadline: 30_000 },
    { transport: "ignores_signal", seconds: 90, deadline: 105_000 },
    { transport: "rejects_on_abort", seconds: 90, deadline: 105_000 },
  ])(
    "settles stalled initiation and recovery deadlines while retaining the original request and never resending ($transport, $seconds seconds)",
    async ({ transport, seconds, deadline }) => {
      const { client, request } = fixture({
        connections: [
          {
            ...connection,
            ...(seconds === undefined
              ? {}
              : { create_timeout_seconds: seconds }),
          },
        ],
      });
      const normal = request.getMockImplementation()!;
      const stranded = deferred<PaymentView>();
      let postSignal: AbortSignal | undefined;
      let recoverySignal: AbortSignal | undefined;
      request.mockImplementation(
        (path, body, _method?: string, signal?: AbortSignal) => {
          if (body) {
            postSignal = signal;
            if (transport === "ignores_signal") return stranded.promise;
            return new Promise((_resolve, reject) => {
              signal!.addEventListener("abort", () => reject(signal!.reason), {
                once: true,
              });
            });
          }
          if (path.includes("?request_id=")) {
            recoverySignal = signal;
            return new Promise((_resolve, reject) => {
              if (transport === "rejects_on_abort")
                signal!.addEventListener(
                  "abort",
                  () => reject(signal!.reason),
                  { once: true },
                );
            });
          }
          return normal(path, body);
        },
      );
      const activity = vi.fn();
      const view = render(
        <Payments
          client={client}
          appId="test-app"
          admin
          active
          onActivityChange={activity}
        />,
      );
      await add("1.23");
      review();
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      try {
        await act(async () => {
          confirm();
        });
        await act(async () => {
          vi.advanceTimersByTime(deadline - 1);
        });
        expect(postSignal!.aborted).toBe(false);
        expect(screen.getByRole("dialog")).toBeInTheDocument();
        await act(async () => {
          vi.advanceTimersByTime(1);
        });
        expect(postSignal!.aborted).toBe(true);
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(
          screen
            .getAllByText("Stop tracking this request")
            .find((node) => node.closest("button"))
            ?.closest("button"),
        ).toBeEnabled();
        expect(
          screen.getByText(/^The initiation response timed out/),
        ).toBeInTheDocument();
        expect(screen.getByLabelText("Business reference")).toBeDisabled();
        expect(activity).toHaveBeenLastCalledWith(true);
        await act(async () => {
          vi.advanceTimersByTime(8_000);
        });
        expect(recoverySignal!.aborted).toBe(true);
        expect(screen.queryByText("Loading payment history…")).toBeNull();
        expect(
          screen.getByText(/A tracked request could not be refreshed/),
        ).toBeInTheDocument();
        expect(screen.queryByText(/History unavailable/)).toBeNull();
        await act(async () => {
          stranded.resolve({ ...payment, state: "paid" });
          vi.advanceTimersByTime(60_000);
        });
        expect(posts(request)).toHaveLength(1);
        expect(screen.getByLabelText("Business reference")).toBeDisabled();
        expect(screen.queryByText("Paid (UAT only)")).toBeNull();
        view.unmount();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each(["create_response", "recovered_record"] as const)(
    "presents proven-not-sent %s without promising automatic confirmation and requires explicit Retry",
    async (source) => {
      const { client, request } = fixture();
      const normal = request.getMockImplementation()!;
      let requestId: string | undefined;
      const notSent = () => ({
        ...payment,
        request_id: requestId,
        state: "not_sent",
        retry_eligible: true,
      });
      request.mockImplementation((path, body) => {
        if (body) {
          requestId = (body as { request_id: string }).request_id;
          return source === "create_response"
            ? Promise.resolve(notSent())
            : Promise.reject(new TypeError("synthetic lost create response"));
        }
        if (path.includes("?request_id="))
          return Promise.resolve({
            items: [notSent()],
            total: 1,
            next_cursor: null,
          });
        return normal(path, body);
      });
      render(
        <>
          <LanguageSwitcher />
          <Payments client={client} appId="test-app" admin active />
        </>,
      );
      await add("1.23");
      review();
      confirm();
      await screen.findByText(
        /No payment confirmation is pending for this attempt/,
      );
      await waitFor(() =>
        expect(screen.queryByLabelText("Business reference")).toBeNull(),
      );
      expect(screen.queryByText(/^Request recorded\./)).toBeNull();
      expect(
        screen.queryByText(/Its recorded status updates automatically/),
      ).toBeNull();
      const retry = screen.getByRole("button", {
        name: "Retry not-sent payment · Authored-Order-7",
      });
      expect(retry).toBeEnabled();
      fireEvent.click(
        screen.getByRole("button", {
          name: "Français — Passer l’interface en français",
        }),
      );
      expect(
        screen.getByText(
          /Aucune confirmation de paiement n’est attendue pour cette tentative/,
        ),
      ).toBeVisible();
      fireEvent.click(
        screen.getByRole("button", {
          name: "Réessayer le paiement non envoyé · Authored-Order-7",
        }),
      );
      expect(screen.getByLabelText("Motif du paiement")).toHaveValue("");
      expect(posts(request)).toHaveLength(1);
    },
  );

  it("allows merchant API card-code payments without email while retaining native card requirements", async () => {
    const native = fixture();
    const view = render(
      <Payments client={native.client} appId="native" admin active />,
    );
    await add("1.23");
    fireEvent.change(screen.getByLabelText("Payment operator"), {
      target: { value: "DRC_VISA_CNP" },
    });
    expect(
      screen.getByLabelText("Test email (required for card checkout)"),
    ).toBeRequired();
    const merchant = fixture({
      connections: [{ ...connection, mode: "merchant_api" }],
    });
    view.rerender(
      <Payments client={merchant.client} appId="merchant" admin active />,
    );
    await add("1.23");
    fireEvent.change(screen.getByLabelText("Payment operator"), {
      target: { value: "DRC_VISA_CNP" },
    });
    expect(screen.getByLabelText("Test email (optional)")).not.toBeRequired();
    review();
    confirm();
    await waitFor(() => expect(posts(merchant.request)).toHaveLength(1));
    expect(posts(merchant.request)[0]![1]).toMatchObject({
      operator: "DRC_VISA_CNP",
    });
    expect(posts(merchant.request)[0]![1]).not.toHaveProperty("email");
  });

  it("unlocks a definitively rejected new reference for editing or cancellation with localized guidance", async () => {
    const { client, request } = fixture();
    const normal = request.getMockImplementation()!;
    let attempts = 0;
    request.mockImplementation((path, body) => {
      if (body && ++attempts === 1)
        return Promise.reject(new ApiError(409, "PAYMENT_REFERENCE_EXISTS"));
      return normal(path, body);
    });
    render(
      <>
        <LanguageSwitcher />
        <Payments client={client} appId="test-app" admin active />
      </>,
    );
    await add("1.23");
    review();
    confirm();
    await screen.findByText(
      /This business reference already belongs to a payment/,
    );
    expect(screen.getByLabelText("Business reference")).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Cancel payment" }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", {
        name: "Refresh original request (no provider call)",
      }),
    ).toBeNull();
    expect(posts(request)).toHaveLength(1);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByText(/Cette référence métier appartient déjà à un paiement/),
    ).toBeVisible();
    fireEvent.change(screen.getByLabelText("Référence métier"), {
      target: { value: "Different-Order-8" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Examiner le paiement UAT" }),
    );
    expect(posts(request)).toHaveLength(1);
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Confirmer le paiement UAT",
      }),
    );
    await waitFor(() => expect(posts(request)).toHaveLength(2));
    expect(posts(request)[1]![1]).toEqual({
      ...(posts(request)[0]![1] as object),
      business_reference: "Different-Order-8",
    });
  });

  it("does not unlock an already uncertain create request even if a later response claims a reference conflict", async () => {
    const { client, request } = fixture();
    const normal = request.getMockImplementation()!;
    let reads = 0;
    request.mockImplementation((path, body) => {
      if (body)
        return Promise.reject(new TypeError("synthetic transport uncertainty"));
      if (path.includes("?request_id=")) {
        ++reads;
        return Promise.reject(new ApiError(409, "PAYMENT_REFERENCE_EXISTS"));
      }
      return normal(path, body);
    });
    render(<Payments client={client} appId="test-app" admin active />);
    await add("1.23");
    review();
    confirm();
    const refresh = await screen.findByRole("button", {
      name: "Refresh original request (no provider call)",
    });
    await waitFor(() => expect(refresh).toBeEnabled());
    fireEvent.click(refresh);
    await waitFor(() => expect(reads).toBe(2));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByLabelText("Business reference")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Cancel payment" })).toBeNull();
    expect(posts(request)).toHaveLength(1);
  });

  it("reports drafts and unresolved calls to the exit guard, but not history-only inspection", async () => {
    const { client, request } = fixture({
      page: { items: [payment], total: 1, next_cursor: null },
    });
    const activity = vi.fn();
    const result = deferred<PaymentView>();
    const normal = request.getMockImplementation()!;
    request.mockImplementation((path, body) =>
      body ? result.promise : normal(path, body),
    );
    const view = render(
      <Payments
        client={client}
        appId="test-app"
        admin
        active
        onActivityChange={activity}
      />,
    );
    await screen.findByText("Authored-Order-7");
    expect(activity).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByText("Payment technical details"));
    expect(activity).toHaveBeenLastCalledWith(false);
    await add("1.23");
    expect(activity).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel payment" }));
    expect(
      screen.getByRole("button", { name: "Add UAT payment" }),
    ).toHaveFocus();
    expect(activity).toHaveBeenLastCalledWith(false);
    await add("1.23");
    review();
    confirm();
    expect(activity).toHaveBeenLastCalledWith(true);
    await act(async () => result.resolve(payment));
    await waitFor(() => expect(activity).toHaveBeenLastCalledWith(false));
    view.unmount();
    expect(activity).toHaveBeenLastCalledWith(false);
  });

  it.each([
    [422, "PAYMENT_INPUT_INVALID", /Correct the test inputs/],
    [429, "PAYMENT_TEST_LIMIT", /retained-payment cap does not reset/],
    [403, "PAYMENT_ROUTE_EXPIRED", /ask the workspace operator to renew/],
    [403, "PAYMENT_ROUTE_NOT_ACTIVE", /not active yet/],
    [
      409,
      "PAYMENT_RETRY_UNAVAILABLE",
      /original payment is no longer eligible/,
    ],
    [409, "PAYMENT_APPLICATION_UNAVAILABLE", /application is unavailable/],
    [503, "PAYMENT_NOT_DISPATCHED", /rejected before dispatch/],
  ] as const)(
    "allows correction or cancel for a first-call %s %s rejection",
    async (status, code, message) => {
      const { client, request } = fixture();
      const normal = request.getMockImplementation()!;
      request.mockImplementation((path, body) =>
        body ? Promise.reject(new ApiError(status, code)) : normal(path, body),
      );
      render(<Payments client={client} appId="test-app" admin active />);
      await add("1.23");
      review();
      confirm();
      await screen.findByText(message);
      expect(screen.getByLabelText("Business reference")).toBeEnabled();
      expect(
        screen.getByRole("button", { name: "Cancel payment" }),
      ).toBeEnabled();
      expect(
        screen.queryByRole("button", {
          name: "Refresh original request (no provider call)",
        }),
      ).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Cancel payment" }));
      expect(
        screen.getByRole("button", { name: "Add UAT payment" }),
      ).toHaveFocus();
      expect(posts(request)).toHaveLength(1);
      if (
        code === "PAYMENT_APPLICATION_UNAVAILABLE" ||
        code === "PAYMENT_NOT_DISPATCHED"
      )
        await waitFor(() =>
          expect(
            request.mock.calls.filter(
              ([path, body]) => path.endsWith("/payments") && !body,
            ),
          ).toHaveLength(2),
        );
    },
  );

  it.each([
    [422, "PAYMENT_INPUT_INVALID"],
    [429, "PAYMENT_TEST_LIMIT"],
    [403, "PAYMENT_ROUTE_EXPIRED"],
    [403, "PAYMENT_ROUTE_NOT_ACTIVE"],
    [409, "PAYMENT_RETRY_UNAVAILABLE"],
    [409, "PAYMENT_APPLICATION_UNAVAILABLE"],
    [503, "PAYMENT_NOT_DISPATCHED"],
  ] as const)(
    "never unlocks an already uncertain create after %s %s",
    async (status, code) => {
      const { client, request } = fixture();
      const normal = request.getMockImplementation()!;
      let reads = 0;
      request.mockImplementation((path, body) => {
        if (body)
          return Promise.reject(new TypeError("synthetic uncertain write"));
        if (path.includes("?request_id=")) {
          ++reads;
          return Promise.reject(new ApiError(status, code));
        }
        return normal(path, body);
      });

      const activity = vi.fn();
      render(
        <Payments
          client={client}
          appId="test-app"
          admin
          active
          onActivityChange={activity}
        />,
      );
      await add("1.23");
      review();
      confirm();
      const reconcile = await screen.findByRole("button", {
        name: "Refresh original request (no provider call)",
      });
      await waitFor(() => expect(reconcile).toBeEnabled());
      fireEvent.click(reconcile);
      await waitFor(() => expect(reads).toBe(2));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.getByLabelText("Business reference")).toBeDisabled();
      expect(
        screen.queryByRole("button", { name: "Cancel payment" }),
      ).toBeNull();
      expect(activity).toHaveBeenLastCalledWith(true);
      expect(posts(request)).toHaveLength(1);
    },
  );

  it("rejects email without a dotted domain before review and preserves editable inputs in both languages", async () => {
    const { client, request } = fixture();
    render(
      <>
        <LanguageSwitcher />
        <Payments client={client} appId="test-app" admin active />
      </>,
    );
    await add("1.23");
    const email = screen.getByLabelText(
      "Test email (required for card checkout)",
    );
    fireEvent.change(email, { target: { value: "user@localhost" } });
    review();
    expect(
      screen.getByText(/Enter a valid test email with a dotted domain/),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts(request)).toHaveLength(0);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByText(
        /Saisissez un e-mail de test valide avec un domaine contenant un point/,
      ),
    ).toBeVisible();
    fireEvent.change(email, { target: { value: "synthetic@example.test" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Examiner le paiement UAT" }),
    );
    expect(screen.getByRole("dialog")).toBeVisible();
  });

  it.each([
    "1000000000009",
    "+1000000000009",
    "10000000000008",
    "+100000000000009",
  ])(
    "rejects ambiguous card-like phone candidate %s before confirmation",
    async (number) => {
      const { client, request } = fixture();
      render(<Payments client={client} appId="test-app" admin active />);
      await add("1.23");
      fireEvent.change(
        screen.getByLabelText(
          "Test phone number (not a card number / PAN or PIN)",
        ),
        { target: { value: number } },
      );
      review();
      expect(
        screen.getByText(/Enter a valid approved test phone number/),
      ).toBeVisible();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(posts(request)).toHaveLength(0);
    },
  );

  it.each([false, true])(
    "opens a new explicitly confirmed retry only for proven-not-sent history with receipt requirement %s, preserving reference and requiring private inputs anew",
    async (receiptRequired) => {
      const notSent = {
        ...payment,
        business_reference: receiptRequired
          ? "a1234567-b123-c123-d123-e12345678901"
          : payment.business_reference,
        state: "not_sent" as const,
        retry_eligible: true,
      };
      const { client, request } = fixture({
        connections: [
          {
            ...connection,
            ...(receiptRequired
              ? { receipt_reference_required: true as const }
              : {}),
          },
        ],
        page: { items: [notSent], total: 1, next_cursor: null },
      });
      render(<Payments client={client} appId="test-app" admin active />);
      fireEvent.click(
        await screen.findByRole("button", {
          name: `Retry not-sent payment · ${notSent.business_reference}`,
        }),
      );
      const reference = screen.getByLabelText(
        receiptRequired ? "Receiver-issued charge UUID" : "Business reference",
      );
      expect(reference).toHaveAttribute("readonly");
      expect(reference).toHaveValue(notSent.business_reference);
      expect(
        screen.getByLabelText("Amount (decimal, no grouping)"),
      ).toHaveValue("90071992547409.93");
      expect(
        screen.getByLabelText(
          "Test phone number (not a card number / PAN or PIN)",
        ),
      ).toHaveValue("");
      expect(screen.getByLabelText("Payment reason")).toHaveValue("");
      expect(posts(request)).toHaveLength(0);
      fireEvent.change(
        screen.getByLabelText(
          "Test phone number (not a card number / PAN or PIN)",
        ),
        { target: { value: "+15555550123" } },
      );
      fireEvent.change(screen.getByLabelText("Payment reason"), {
        target: { value: "NewAuthorizedRetryTest" },
      });
      review();
      expect(posts(request)).toHaveLength(0);
      confirm();
      await waitFor(() => expect(posts(request)).toHaveLength(1));
      expect(posts(request)[0]![1]).toMatchObject({
        retry_of: payment.id,
        request_id: expect.stringMatching(/^[a-f0-9]{32}$/),
        business_reference: notSent.business_reference,
        amount_minor: payment.amount_minor,
        account_number: "+15555550123",
        reason: "NewAuthorizedRetryTest",
        confirmProviderCalls: true,
      });
      expect(
        (posts(request)[0]![1] as { request_id: string }).request_id,
      ).not.toBe(payment.id);
    },
  );

  it.each(["unknown", "pending", "paid", "failed"] as const)(
    "never offers Retry for %s history",
    async (state) => {
      const { client } = fixture({
        page: {
          items: [{ ...payment, state, retry_eligible: true }],
          total: 1,
          next_cursor: null,
        },
      });
      render(<Payments client={client} appId="test-app" admin active />);
      await screen.findByText("Authored-Order-7");
      expect(
        screen.queryByRole("button", { name: /Retry not-sent payment/ }),
      ).toBeNull();
    },
  );

  it.each([undefined, false])(
    "does not offer Retry when the server eligibility flag is %s",
    async (retry_eligible) => {
      const { client } = fixture({
        page: {
          items: [{ ...payment, state: "not_sent", retry_eligible }],
          total: 1,
          next_cursor: null,
        },
      });
      render(<Payments client={client} appId="test-app" admin active />);
      await screen.findByText("Authored-Order-7");
      expect(
        screen.queryByRole("button", { name: /Retry not-sent payment/ }),
      ).toBeNull();
      expect(
        screen.getByText(/this record is not eligible for retry/),
      ).toBeInTheDocument();
    },
  );

  it("keeps a proven-not-sent retry draft frozen safely on uncertainty without offering manual status controls", async () => {
    const { client, request } = fixture({
      page: {
        items: [{ ...payment, state: "not_sent", retry_eligible: true }],
        total: 1,
        next_cursor: null,
      },
    });
    const normal = request.getMockImplementation()!;
    request.mockImplementation((path, body) =>
      body
        ? Promise.reject(new TypeError("synthetic uncertain retry"))
        : normal(path, body),
    );
    render(<Payments client={client} appId="test-app" admin active />);
    await screen.findByText("Authored-Order-7");
    expect(
      screen.queryByRole("button", {
        name: "Verify status with provider · Authored-Order-7",
      }),
    ).toBeNull();
    expect(
      screen.queryByLabelText("Candidate provider transaction ID"),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Retry not-sent payment · Authored-Order-7",
      }),
    );
    fireEvent.change(
      screen.getByLabelText(
        "Test phone number (not a card number / PAN or PIN)",
      ),
      { target: { value: "+15555550123" } },
    );
    fireEvent.change(screen.getByLabelText("Payment reason"), {
      target: { value: "SyntheticApprovedRetry" },
    });
    review();
    confirm();
    const reconcile = await screen.findByRole("button", {
      name: "Refresh original request (no provider call)",
    });
    await waitFor(() => expect(reconcile).toBeEnabled());
    fireEvent.click(reconcile);
    await waitFor(() => expect(reconcile).toBeEnabled());
    expect(posts(request)).toHaveLength(1);
    expect(posts(request)[0]![1]).toHaveProperty("retry_of", payment.id);
  });

  it("preserves authored form values across API/channel tasks and French language changes", async () => {
    const { client, request } = fixture({
      connections: [{ ...connection, mode: "merchant_api" }],
    });
    render(
      <>
        <LanguageSwitcher />
        <ApplicationsActions
          active
          environment="sandbox"
          status={null}
          channels={<p>Synthetic channel</p>}
          apiActions={
            <Payments client={client} appId="test-app" admin active />
          }
        />
      </>,
    );
    await add("1,23");
    fireEvent.click(screen.getByText("Details", { exact: true }));
    fireEvent.click(screen.getByText("Connection technical details"));
    expect(
      screen.getByText(
        "Account route: Merchant-owned API (not customer MAKUTA credentials)",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "Channels & testing" }));
    expect(
      screen.queryByRole("heading", { name: "Test a payment" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "API actions" }));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(screen.getByLabelText("Référence métier")).toHaveValue(
      "Authored-Order-7",
    );
    expect(
      screen.getByLabelText("Montant (décimal, sans séparateur de milliers)"),
    ).toHaveValue("1,23");
    expect(
      screen.getByText(
        "Acheminement : API du marchand (sans identifiants MAKUTA du client)",
      ),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Examiner le paiement UAT" }),
    );
    expect(
      screen.getByRole("dialog", {
        name: "Confirmer le paiement UAT et les contrôles automatiques du statut",
      }),
    ).toBeVisible();
    expect(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Confirmer le paiement UAT",
      }),
    ).toBeEnabled();
    expect(posts(request)).toHaveLength(0);
  });

  it("ignores late old-app provider responses after switching apps", async () => {
    const { client, request } = fixture();
    const result = deferred<PaymentView>();
    const normal = request.getMockImplementation()!;
    request.mockImplementation((path, body) =>
      body ? result.promise : normal(path, body),
    );
    const view = render(
      <Payments client={client} appId="first-app" admin active />,
    );
    await add("1.23");
    review();
    confirm();
    await waitFor(() => expect(posts(request)).toHaveLength(1));
    view.rerender(<Payments client={client} appId="second-app" admin active />);
    await screen.findByText("No recorded UAT payments.");
    await act(async () => result.resolve(payment));
    expect(screen.queryByText("Authored-Order-7")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts(request)).toHaveLength(1);
  });

  it("ignores stale history reads after changing users and blocks expired approvals", async () => {
    const first = fixture();
    const pending = deferred<PaymentPage>();
    const normal = first.request.getMockImplementation()!;
    first.request.mockImplementation((path, body) =>
      path.endsWith("/payments") ? pending.promise : normal(path, body),
    );
    const view = render(
      <Payments client={first.client} appId="test-app" admin active />,
    );
    await screen.findByText("Loading payment history…");
    const second = fixture({
      connections: [{ ...connection, expires_at: 1 }],
    });
    view.rerender(
      <Payments client={second.client} appId="test-app" admin={false} active />,
    );
    await screen.findByText(
      "UAT approval expired. Provider calls are unavailable.",
    );
    await act(async () =>
      pending.resolve({ items: [payment], total: 1, next_cursor: null }),
    );
    expect(screen.queryByText("Authored-Order-7")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Add UAT payment" }),
    ).toBeDisabled();
    expect(posts(first.request)).toHaveLength(0);
    expect(posts(second.request)).toHaveLength(0);
  });

  it("cannot confirm a real call after permissions are revoked", async () => {
    const { client, request } = fixture();
    const view = render(
      <Payments client={client} appId="test-app" admin active />,
    );
    await add("1.23");
    review();
    view.rerender(
      <Payments client={client} appId="test-app" admin={false} active />,
    );
    expect(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Confirm UAT payment",
      }),
    ).toBeDisabled();
    expect(posts(request)).toHaveLength(0);
  });
});

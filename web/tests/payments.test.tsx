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
    target: { value: "Synthetic authorized test" },
  });
}
const review = () =>
  fireEvent.click(screen.getByRole("button", { name: "Review UAT payment" }));
const confirm = () =>
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Confirm provider call",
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
    expect(request).toHaveBeenCalledTimes(reads);
    expect(screen.getByLabelText("Business reference")).toHaveValue(
      "Authored-Order-7",
    );
    view.rerender(
      <Payments client={client} appId="another-app" admin active={false} />,
    );
    expect(request).toHaveBeenCalledTimes(reads);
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
        ["Payment reason", "Authorized expiry test"],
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
        name: "Confirmer l’appel au prestataire",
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
      ["/payments/apps/synthetic%2Fapp/status"],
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
      screen.getByRole("button", {
        name: "Verify status with provider · Authored-Order-7",
      }),
    ).toBeDisabled();
    expect(
      within(record).getByText("90071992547409.93 USD · TEST_MOBILE"),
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
      ),
    );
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
      name: "Confirm real UAT provider call",
    });
    expect(
      within(dialog).getByText("Authored-Order-7 · 90071992547409.93 USD"),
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
      reason: "Synthetic authorized test",
      confirmProviderCalls: true,
    });
    await screen.findByText("Unknown — reconciliation required");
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
      screen.queryByRole("button", { name: "Reconcile same request" }),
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

  it("retains the exact create ID and body after network uncertainty and never automatically retries", async () => {
    const { client, request } = fixture();
    const normal = request.getMockImplementation()!;
    let attempts = 0;
    request.mockImplementation(async (path, body) => {
      if (body && ++attempts === 1)
        throw new TypeError("synthetic transport uncertainty");
      return normal(path, body);
    });
    render(<Payments client={client} appId="test-app" admin active />);
    await add("1.23");
    review();
    confirm();
    await screen.findByRole("button", { name: "Reconcile same request" });
    expect(
      screen.getByLabelText("Amount (decimal, no grouping)"),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Add UAT payment" }),
    ).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Cancel payment" })).toBeNull();
    expect(posts(request)).toHaveLength(1);
    fireEvent.click(
      screen.getByRole("button", { name: "Reconcile same request" }),
    );
    expect(posts(request)).toHaveLength(1);
    confirm();
    await waitFor(() => expect(posts(request)).toHaveLength(2));
    expect(posts(request)[1]).toEqual(posts(request)[0]);
    await screen.findByText("Unknown — reconciliation required");
  });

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
      screen.queryByRole("button", { name: "Reconcile same request" }),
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
        name: "Confirmer l’appel au prestataire",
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
    let attempts = 0;
    request.mockImplementation((path, body) => {
      if (body)
        return Promise.reject(
          ++attempts === 1
            ? new TypeError("synthetic transport uncertainty")
            : new ApiError(409, "PAYMENT_REFERENCE_EXISTS"),
        );
      return normal(path, body);
    });
    render(<Payments client={client} appId="test-app" admin active />);
    await add("1.23");
    review();
    confirm();
    fireEvent.click(
      await screen.findByRole("button", { name: "Reconcile same request" }),
    );
    confirm();
    await waitFor(() => expect(posts(request)).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByLabelText("Business reference")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Cancel payment" })).toBeNull();
    expect(posts(request)[1]).toEqual(posts(request)[0]);
  });

  it("offers a newly confirmed verification ID after a known terminal verification failure", async () => {
    const { client, request } = fixture({
      page: {
        items: [
          { ...payment, provider_transaction_id: "known-provider-transaction" },
        ],
        total: 1,
        next_cursor: null,
      },
    });
    const normal = request.getMockImplementation()!;
    let attempts = 0;
    request.mockImplementation((path, body) => {
      if (body && ++attempts === 1)
        return Promise.reject(
          new ApiError(503, "PAYMENT_VERIFICATION_UNAVAILABLE"),
        );
      return normal(path, body);
    });
    render(
      <>
        <LanguageSwitcher />
        <Payments client={client} appId="test-app" admin active />
      </>,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Verify status with provider · Authored-Order-7",
      }),
    );
    confirm();
    await screen.findByText(
      /This verification attempt ended without confirming the outcome/,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts(request)).toHaveLength(1);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByText(
        /Cette tentative de vérification est terminée sans confirmer le résultat/,
      ),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Vérifier le statut auprès du prestataire · Authored-Order-7",
      }),
    );
    expect(posts(request)).toHaveLength(1);
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Confirmer l’appel au prestataire",
      }),
    );
    await waitFor(() => expect(posts(request)).toHaveLength(2));
    const first = posts(request)[0]![1] as { request_id: string };
    const second = posts(request)[1]![1] as { request_id: string };
    expect(second.request_id).toMatch(/^[a-f0-9]{32}$/);
    expect(second.request_id).not.toBe(first.request_id);
  });

  it.each([
    new ApiError(409, "PAYMENT_VERIFICATION_IN_PROGRESS"),
    new TypeError("synthetic verification transport uncertainty"),
  ])(
    "retains an unresolved verification ID across closing and reopening confirmation (%s)",
    async (failure) => {
      const { client, request } = fixture({
        page: {
          items: [
            {
              ...payment,
              provider_transaction_id: "known-provider-transaction",
            },
          ],
          total: 1,
          next_cursor: null,
        },
      });
      const normal = request.getMockImplementation()!;
      let attempts = 0;
      request.mockImplementation((path, body) => {
        if (body && ++attempts === 1) return Promise.reject(failure);
        return normal(path, body);
      });
      render(<Payments client={client} appId="test-app" admin active />);
      fireEvent.click(
        await screen.findByRole("button", {
          name: "Verify status with provider · Authored-Order-7",
        }),
      );
      confirm();
      await within(screen.getByRole("dialog")).findByText(
        failure instanceof ApiError
          ? /This verification is still in progress/
          : /Outcome uncertain/,
      );
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "Cancel",
        }),
      );
      expect(posts(request)).toHaveLength(1);
      fireEvent.click(
        screen.getByRole("button", {
          name: "Verify status with provider · Authored-Order-7",
        }),
      );
      expect(posts(request)).toHaveLength(1);
      confirm();
      await waitFor(() => expect(posts(request)).toHaveLength(2));
      expect(posts(request)[1]).toEqual(posts(request)[0]);
    },
  );

  it("requires manual candidate recovery for lost-create IDs and retains that exact candidate on uncertain verification", async () => {
    const { client, request } = fixture({
      page: { items: [payment], total: 1, next_cursor: null },
    });
    const normal = request.getMockImplementation()!;
    let attempts = 0;
    request.mockImplementation((path, body) => {
      if (body && ++attempts === 1)
        return Promise.reject(new TypeError("synthetic uncertain recovery"));
      return normal(path, body);
    });
    render(<Payments client={client} appId="test-app" admin active />);
    const ordinary = await screen.findByRole("button", {
      name: "Verify status with provider · Authored-Order-7",
    });
    expect(ordinary).toBeDisabled();
    fireEvent.click(ordinary);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByText("Manual transaction recovery"));
    fireEvent.change(
      screen.getByLabelText("Candidate provider transaction ID"),
      {
        target: { value: "recovery-candidate" },
      },
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Review manual recovery for Authored-Order-7",
      }),
    );
    expect(posts(request)).toHaveLength(0);
    confirm();
    await within(screen.getByRole("dialog")).findByText(/Outcome uncertain/);
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Cancel",
      }),
    );
    expect(
      screen.getByLabelText("Candidate provider transaction ID"),
    ).toBeDisabled();
    expect(
      screen.getByLabelText("Candidate provider transaction ID"),
    ).toHaveValue("recovery-candidate");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Review manual recovery for Authored-Order-7",
      }),
    );
    expect(posts(request)).toHaveLength(1);
    confirm();
    await waitFor(() => expect(posts(request)).toHaveLength(2));
    expect(posts(request)[1]).toEqual(posts(request)[0]);
    expect(posts(request)[1]![1]).toMatchObject({
      provider_transaction_id: "recovery-candidate",
    });
  });

  it("only sends a transaction candidate through explicitly confirmed manual recovery", async () => {
    const { client, request } = fixture({
      page: {
        items: [
          { ...payment, provider_transaction_id: "known-provider-transaction" },
        ],
        total: 1,
        next_cursor: null,
      },
    });
    render(<Payments client={client} appId="test-app" admin active />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Verify status with provider · Authored-Order-7",
      }),
    );
    expect(posts(request)).toHaveLength(0);
    confirm();
    await waitFor(() => expect(posts(request)).toHaveLength(1));
    expect(posts(request)[0]![0]).toBe(
      `/payments/apps/test-app/connections/${connection.id}/payments/${payment.id}/verify`,
    );
    expect(posts(request)[0]![1]).toEqual({
      request_id: expect.stringMatching(/^[a-f0-9]{32}$/),
      confirmProviderCalls: true,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByText("Manual transaction recovery"));
    fireEvent.change(
      screen.getByLabelText("Candidate provider transaction ID"),
      {
        target: { value: "known-provider-transaction" },
      },
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Review manual recovery for Authored-Order-7",
      }),
    );
    expect(posts(request)).toHaveLength(1);
    expect(
      within(screen.getByRole("dialog")).getByText(
        "known-provider-transaction",
      ),
    ).toBeVisible();
    confirm();
    await waitFor(() => expect(posts(request)).toHaveLength(2));
    expect(posts(request)[1]![1]).toMatchObject({
      confirmProviderCalls: true,
      provider_transaction_id: "known-provider-transaction",
    });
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
    [
      429,
      "PAYMENT_TEST_LIMIT",
      /retained-payment and per-payment verification caps do not reset/,
    ],
    [403, "PAYMENT_ROUTE_EXPIRED", /ask the workspace operator to renew/],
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
        screen.queryByRole("button", { name: "Reconcile same request" }),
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
    [409, "PAYMENT_RETRY_UNAVAILABLE"],
    [409, "PAYMENT_APPLICATION_UNAVAILABLE"],
    [503, "PAYMENT_NOT_DISPATCHED"],
  ] as const)(
    "never unlocks an already uncertain create after %s %s",
    async (status, code) => {
      const { client, request } = fixture();
      const normal = request.getMockImplementation()!;
      let attempts = 0;
      request.mockImplementation((path, body) =>
        body
          ? Promise.reject(
              ++attempts === 1
                ? new TypeError("synthetic uncertain write")
                : new ApiError(status, code),
            )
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
      review();
      confirm();
      const reconcile = await screen.findByRole("button", {
        name: "Reconcile same request",
      });
      await waitFor(() => expect(reconcile).toBeEnabled());
      fireEvent.click(reconcile);
      confirm();
      await waitFor(() => expect(posts(request)).toHaveLength(2));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.getByLabelText("Business reference")).toBeDisabled();
      expect(
        screen.queryByRole("button", { name: "Cancel payment" }),
      ).toBeNull();
      expect(activity).toHaveBeenLastCalledWith(true);
      expect(posts(request)[1]).toEqual(posts(request)[0]);
    },
  );

  it.each([
    ["PAYMENT_AUTHORITY_CHANGED", /connection authority changed/],
    ["PAYMENT_TRANSACTION_CONFLICT", /transaction ID conflicts/],
  ] as const)(
    "clears a first-call %s verification, refreshes history and requires a newly confirmed request",
    async (code, message) => {
      const { client, request } = fixture({
        page: { items: [payment], total: 1, next_cursor: null },
      });
      const normal = request.getMockImplementation()!;
      let rejected = false;
      request.mockImplementation((path, body) => {
        if (body && !rejected) {
          rejected = true;
          return Promise.reject(new ApiError(409, code));
        }
        if (!body && path.endsWith("/payments") && rejected)
          return Promise.resolve({
            items: [
              {
                ...payment,
                state: "pending",
                provider_transaction_id: "refreshed-recorded-id",
              },
            ],
            total: 1,
            next_cursor: null,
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
      await screen.findByText("Authored-Order-7");
      fireEvent.click(screen.getByText("Manual transaction recovery"));
      fireEvent.change(
        screen.getByLabelText("Candidate provider transaction ID"),
        {
          target: { value: "rejected-candidate" },
        },
      );
      fireEvent.click(
        screen.getByRole("button", {
          name: "Review manual recovery for Authored-Order-7",
        }),
      );
      confirm();
      await screen.findByText(message);
      const verify = screen.getByRole("button", {
        name: "Verify status with provider · Authored-Order-7",
      });
      await waitFor(() => expect(verify).toBeEnabled());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(
        screen.queryByText(/An unresolved verification request is retained/),
      ).toBeNull();
      expect(
        screen.getByLabelText("Candidate provider transaction ID"),
      ).toHaveValue("");
      expect(activity).toHaveBeenLastCalledWith(false);
      expect(posts(request)).toHaveLength(1);
      fireEvent.click(verify);
      expect(posts(request)).toHaveLength(1);
      confirm();
      await waitFor(() => expect(posts(request)).toHaveLength(2));
      const bodies = posts(request).map(
        ([, body]) => body as { request_id: string },
      );
      expect(bodies[1]!.request_id).not.toBe(bodies[0]!.request_id);
      expect(bodies[1]).not.toHaveProperty("provider_transaction_id");
    },
  );

  it.each(["PAYMENT_AUTHORITY_CHANGED", "PAYMENT_TRANSACTION_CONFLICT"])(
    "retains an already uncertain verification body after %s while refreshing history",
    async (code) => {
      const recorded = {
        ...payment,
        provider_transaction_id: "recorded-provider-id",
      };
      const { client, request } = fixture({
        page: { items: [recorded], total: 1, next_cursor: null },
      });
      const normal = request.getMockImplementation()!;
      let attempts = 0;
      request.mockImplementation((path, body) =>
        body
          ? Promise.reject(
              ++attempts === 1
                ? new TypeError("synthetic uncertain verification")
                : new ApiError(409, code),
            )
          : normal(path, body),
      );
      render(<Payments client={client} appId="test-app" admin active />);
      fireEvent.click(
        await screen.findByRole("button", {
          name: "Verify status with provider · Authored-Order-7",
        }),
      );
      confirm();
      await within(screen.getByRole("dialog")).findByText(/Outcome uncertain/);
      confirm();
      await waitFor(() => expect(posts(request)).toHaveLength(2));
      await waitFor(() =>
        expect(
          request.mock.calls.filter(
            ([path, body]) => path.endsWith("/payments") && !body,
          ),
        ).toHaveLength(2),
      );
      expect(posts(request)[1]).toEqual(posts(request)[0]);
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(
        screen.getByText(/An unresolved verification request is retained/),
      ).toBeInTheDocument();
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

  it("blocks a differing manual candidate without retaining it or poisoning ordinary verification", async () => {
    const { client, request } = fixture({
      page: {
        items: [
          { ...payment, provider_transaction_id: "recorded-transaction" },
        ],
        total: 1,
        next_cursor: null,
      },
    });
    render(<Payments client={client} appId="test-app" admin active />);
    await screen.findByText("Authored-Order-7");
    fireEvent.click(screen.getByText("Manual transaction recovery"));
    fireEvent.change(
      screen.getByLabelText("Candidate provider transaction ID"),
      { target: { value: "different-transaction" } },
    );
    const manual = screen.getByRole("button", {
      name: "Review manual recovery for Authored-Order-7",
    });
    expect(manual).toBeDisabled();
    expect(
      screen.getByLabelText("Candidate provider transaction ID"),
    ).toHaveAttribute("aria-invalid", "true");
    fireEvent.click(manual);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Verify status with provider · Authored-Order-7",
      }),
    );
    confirm();
    await waitFor(() => expect(posts(request)).toHaveLength(1));
    expect(posts(request)[0]![1]).not.toHaveProperty("provider_transaction_id");
  });

  it("opens a new explicitly confirmed retry only for proven-not-sent history, preserving reference and requiring private inputs anew", async () => {
    const notSent = {
      ...payment,
      state: "not_sent" as const,
      retry_eligible: true,
    };
    const { client, request } = fixture({
      page: { items: [notSent], total: 1, next_cursor: null },
    });
    render(<Payments client={client} appId="test-app" admin active />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Retry not-sent payment · Authored-Order-7",
      }),
    );
    expect(screen.getByLabelText("Business reference")).toHaveAttribute(
      "readonly",
    );
    expect(screen.getByLabelText("Business reference")).toHaveValue(
      "Authored-Order-7",
    );
    expect(screen.getByLabelText("Amount (decimal, no grouping)")).toHaveValue(
      "90071992547409.93",
    );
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
      target: { value: "New authorized retry test" },
    });
    review();
    expect(posts(request)).toHaveLength(0);
    confirm();
    await waitFor(() => expect(posts(request)).toHaveLength(1));
    expect(posts(request)[0]![1]).toMatchObject({
      retry_of: payment.id,
      request_id: expect.stringMatching(/^[a-f0-9]{32}$/),
      business_reference: payment.business_reference,
      amount_minor: payment.amount_minor,
      account_number: "+15555550123",
      reason: "New authorized retry test",
      confirmProviderCalls: true,
    });
    expect(
      (posts(request)[0]![1] as { request_id: string }).request_id,
    ).not.toBe(payment.id);
  });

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

  it("disables all verification for a proven-not-sent payment while allowing its retry draft to freeze safely on uncertainty", async () => {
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
      screen.getByRole("button", {
        name: "Verify status with provider · Authored-Order-7",
      }),
    ).toBeDisabled();
    fireEvent.click(screen.getByText("Manual transaction recovery"));
    expect(
      screen.getByLabelText("Candidate provider transaction ID"),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", {
        name: "Review manual recovery for Authored-Order-7",
      }),
    ).toBeDisabled();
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
      target: { value: "Synthetic approved retry" },
    });
    review();
    confirm();
    const reconcile = await screen.findByRole("button", {
      name: "Reconcile same request",
    });
    await waitFor(() => expect(reconcile).toBeEnabled());
    fireEvent.click(reconcile);
    confirm();
    await waitFor(() => expect(posts(request)).toHaveLength(2));
    expect(posts(request)[1]).toEqual(posts(request)[0]);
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
    expect(
      screen.getByText(
        "Account route: Merchant-owned API (not customer MAKUTA credentials)",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "Channels & testing" }));
    expect(
      screen.queryByRole("heading", { name: "Payments · UAT / test only" }),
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
        name: "Confirmer l’appel réel au prestataire UAT",
      }),
    ).toBeVisible();
    expect(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Confirmer l’appel au prestataire",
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
        name: "Confirm provider call",
      }),
    ).toBeDisabled();
    expect(posts(request)).toHaveLength(0);
  });
});

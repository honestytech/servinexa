import * as http from "node:http";
import { afterEach, expect, test, vi } from "vitest";
import { PythonFloat, type JsonObject } from "@servinexa/contracts";
import {
  RentTenantAdapter,
  RentTenantAdapterError,
  type RentTenantConnection,
} from "../../apps/api/src/integrations/rent-tenant/adapter.js";

const credential = "synthetic_credential_".padEnd(43, "x");
const invitation = "synthetic_invitation_".padEnd(43, "y");
const page = { cursor: "", page_size: "3" };
const lease = { lease_id: "lease-1" };
const charge = { ...lease, charge_id: "charge-1" };
const subject = "verified-subject";
const signal = () => AbortSignal.timeout(5000);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function fixture() {
  const requests: {
    method: string;
    path: string;
    headers: http.IncomingHttpHeaders;
    body: string;
  }[] = [];
  const response = {
    status: 200,
    body: "{}",
    contentType: "application/json",
    disconnect: false,
    encoding: "identity",
  };
  const server = http.createServer((request, reply) => {
    const body: Buffer[] = [];
    request.on("data", (chunk: Buffer) => body.push(chunk));
    request.on("end", () => {
      requests.push({
        method: request.method!,
        path: request.url!,
        headers: request.headers,
        body: Buffer.concat(body).toString(),
      });
      if (response.disconnect) {
        request.socket.destroy();
        return;
      }
      reply.writeHead(response.status, {
        "content-type": response.contentType,
        "content-encoding": response.encoding,
        location: "http://169.254.169.254/",
      });
      reply.end(response.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Fixture failed");
  const connection: RentTenantConnection = {
    tenant_id: "tenant-1",
    application_id: "application-1",
    revision: "rent-fixture-r1",
    egress: {
      origin: `http://127.0.0.1:${address.port}`,
      addresses: ["127.0.0.1"],
      local_fixture: true,
    },
    credential_reference: "RENT_TENANT_CREDENTIAL",
    approval_ref: "fixture-approval",
    approved_at: 90.5,
    expires_at: 200.5,
    access_mode: "fixture_enrollment",
  };
  vi.stubEnv("NODE_ENV", "test");
  const secrets = { resolve: vi.fn(() => credential) };
  let now = 100;
  const adapter = new RentTenantAdapter({
    connection,
    secrets,
    clock: () => now,
    allowLocalFixture: true,
  });
  return {
    adapter,
    connection,
    secrets,
    requests,
    response,
    setTime: (value: number) => {
      now = value;
    },
    run: async (operation: string, inputs: JsonObject, data: unknown) => {
      response.body = JSON.stringify(data);
      return (
        await adapter.prepare(operation, inputs, subject, signal())
      ).execute();
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

test("the seven operations use scoped credentials, exact tenant paths and reference projections", async () => {
  const f = await fixture();
  try {
    const leases = await f.run("rent.tenant.leases", page, {
      leases: [
        { lease_id: "lease-1", unit_label: "Apartment", currency: "CDF" },
      ],
      next_cursor: "lease-2",
    });
    expect(leases).toEqual({
      items: [
        { label: "Apartment - CDF", value: "lease-1" },
        { label: "Add another rental", value: "enroll" },
        { label: "More rentals", value: "next" },
        { label: "Main menu", value: "home" },
        { label: "Exit", value: "exit" },
      ],
      next_cursor: "lease-2",
      cleared_code: "",
    });
    expect(
      await f.run(
        "rent.tenant.enroll",
        { invitation_code: invitation },
        {
          id: "enrollment-1",
          lease_id: "lease-1",
        },
      ),
    ).toEqual({ result: "ok", cleared_code: "" });
    expect(
      await f.run("rent.tenant.lease", lease, {
        unit_label: "Apartment",
        currency: "USD",
        activation_status: "pending",
        deposit: {
          required_minor: "900719925474099300",
          paid_minor: "1",
          balance_minor: "900719925474099299",
        },
      }),
    ).toEqual({
      unit_label: "Apartment",
      activation_status: "pending",
      deposit_currency: "USD",
      deposit_required_minor: "900719925474099300",
      deposit_paid_minor: "1",
      deposit_balance_minor: "900719925474099299",
      deposit_balance_display: "9007199254740992.99 USD",
    });
    expect(
      await f.run(
        "rent.tenant.charges",
        { ...lease, ...page, cursor: "charge-0" },
        {
          charges: [
            {
              id: "charge-1",
              period: "Authored period",
              balance_minor: "123",
              currency: "EUR",
            },
          ],
          next_cursor: null,
        },
      ),
    ).toEqual({
      items: [
        { label: "Authored period | 123 EUR minor units", value: "charge-1" },
        { label: "First periods", value: "first" },
        { label: "Back to rental", value: "back" },
      ],
      next_cursor: "",
    });
    expect(
      await f.run("rent.tenant.charge", charge, {
        period: "Authored period",
        currency: "CDF",
        amount_minor: "12345",
        paid_minor: "45",
        balance_minor: "12300",
        status: "unpaid",
      }),
    ).toEqual({
      period: "Authored period",
      currency: "CDF",
      amount_minor: "12345",
      paid_minor: "45",
      balance_minor: "12300",
      status: "unpaid",
      balance_display: "123.00 CDF",
      paid_display: "0.45 CDF",
    });
    const receipt = {
      id: "immutable-receipt-id-1234567890",
      amount_minor: "10000",
      currency: "USD",
      recorded_at: "2026-12-18T12:00:00Z",
      status: "review",
      payment_method: "cash",
      applied_amount_minor: "0",
      effective_applied_amount_minor: "0",
    };
    expect(
      await f.run(
        "rent.tenant.payments",
        { ...charge, ...page },
        {
          payments: [receipt],
          next_cursor: null,
        },
      ),
    ).toEqual({
      payment_text:
        "Receipt: immutable-receipt-id-1234567890\n2026-12-18 | 100.00 USD\nNot applied - contact your landlord\nApplied: 0.00 USD\nCash recorded by landlord",
      next_cursor: "",
      has_more: false,
    });
    expect(
      await f.run(
        "rent.tenant.receipts",
        { ...lease, ...page },
        {
          receipts: [
            {
              ...receipt,
              status: "applied",
              reversal_id: "immutable-reversal-1",
            },
          ],
          next_cursor: "receipt-2",
        },
      ),
    ).toEqual({
      payment_text:
        "Receipt: immutable-receipt-id-1234567890\n100.00 USD\nCorrected - no longer counted\nApplied: 0.00 USD\nCash recorded by landlord",
      next_cursor: "receipt-2",
      has_more: true,
    });
    expect(f.requests.map(({ method, path }) => [method, path])).toEqual([
      ["GET", "/api/v1/tenant/leases?limit=3"],
      ["POST", "/api/v1/tenant/enrollments"],
      ["GET", "/api/v1/tenant/leases/lease-1/activation"],
      ["GET", "/api/v1/tenant/leases/lease-1/charges?limit=3&cursor=charge-0"],
      ["GET", "/api/v1/tenant/leases/lease-1/charges/charge-1"],
      [
        "GET",
        "/api/v1/tenant/leases/lease-1/charges/charge-1/payments?limit=3",
      ],
      ["GET", "/api/v1/tenant/leases/lease-1/receipts?limit=3"],
    ]);
    expect(f.requests[1]!.body).toBe(
      JSON.stringify({ invitation_token: invitation }),
    );
    for (const request of f.requests) {
      expect(request.headers.authorization).toBe(`Bearer ${credential}`);
      expect(request.headers["x-rent-tenant-subject"]).toBe(subject);
      expect(request.headers.host).toBe(
        new URL(f.connection.egress.origin).host,
      );
    }
    expect(f.secrets.resolve).toHaveBeenCalledWith(
      "tenant-1",
      "rent-fixture-r1",
      "RENT_TENANT_CREDENTIAL",
      expect.any(AbortSignal),
    );
  } finally {
    await f.close();
  }
});

test.each([
  ["credential", credential, false],
  ["escaped credential", credential, true],
  ["subject", subject, false],
  ["escaped subject", subject, true],
] as const)(
  "rejects a decoded %s echo before truncating a public label",
  async (_name, secret, escaped) => {
    const f = await fixture();
    try {
      f.response.body = JSON.stringify({
        leases: [
          {
            lease_id: "lease-1",
            unit_label: "Apartment".padEnd(35, " ") + secret,
            currency: "CDF",
          },
        ],
        next_cursor: null,
      });
      if (escaped)
        f.response.body = f.response.body.replace(
          secret,
          [...secret]
            .map(
              (character) =>
                "\\u" + character.charCodeAt(0).toString(16).padStart(4, "0"),
            )
            .join(""),
        );
      await expect(
        (
          await f.adapter.prepare("rent.tenant.leases", page, subject, signal())
        ).execute(),
      ).rejects.toMatchObject({ code: "failed", message: "PROVIDER_FAILED" });
      expect(f.requests).toHaveLength(1);
    } finally {
      await f.close();
    }
  },
);

test("an enrollment response echoing its private invitation remains uncertain and cannot redispatch", async () => {
  const f = await fixture();
  try {
    f.response.body = JSON.stringify({
      id: invitation,
      lease_id: "lease-1",
    });
    const prepared = await f.adapter.prepare(
      "rent.tenant.enroll",
      { invitation_code: invitation },
      subject,
      signal(),
    );
    await expect(prepared.execute()).rejects.toMatchObject({
      code: "unknown",
      message: "OUTCOME_UNKNOWN",
    });
    await expect(prepared.execute()).rejects.toMatchObject({
      code: "already_executed",
    });
    expect(f.requests).toHaveLength(1);
  } finally {
    await f.close();
  }
});

test("read-only is the default and blocks enrollment before credential access while preserving explicit reads", async () => {
  const f = await fixture();
  try {
    for (const access_mode of [undefined, "read_only"] as const) {
      const connection = { ...f.connection };
      if (access_mode === undefined) delete connection.access_mode;
      else connection.access_mode = access_mode;
      const adapter = new RentTenantAdapter({
        connection,
        secrets: f.secrets,
        clock: () => 100,
        allowLocalFixture: true,
      });
      await expect(
        adapter.prepare(
          "rent.tenant.enroll",
          { invitation_code: invitation },
          subject,
          signal(),
        ),
      ).rejects.toMatchObject({
        code: "read_only",
        message: "READ_ONLY_OPERATION_INTEGRATION",
      });
      expect(f.secrets.resolve).not.toHaveBeenCalled();
      expect(f.requests).toHaveLength(0);
    }
    const adapter = new RentTenantAdapter({
      connection: { ...f.connection, access_mode: "read_only" },
      secrets: f.secrets,
      clock: () => 100,
      allowLocalFixture: true,
    });
    f.response.body = JSON.stringify({ leases: [], next_cursor: null });
    const prepared = await adapter.prepare(
      "rent.tenant.leases",
      page,
      subject,
      signal(),
    );
    await expect(prepared.execute()).resolves.toMatchObject({ items: [] });
    expect(f.requests.map((request) => request.method)).toEqual(["GET"]);
  } finally {
    await f.close();
  }
});

test("fixture enrollment cannot be enabled for an external origin even with test-process permission", async () => {
  const f = await fixture();
  try {
    expect(
      () =>
        new RentTenantAdapter({
          connection: {
            ...f.connection,
            egress: {
              origin: "https://rent.example.invalid",
              addresses: ["93.184.216.34"],
            },
          },
          secrets: f.secrets,
          clock: () => 100,
          allowLocalFixture: true,
        }),
    ).toThrow("FORBIDDEN");
    expect(f.secrets.resolve).not.toHaveBeenCalled();
    expect(f.requests).toHaveLength(0);
  } finally {
    await f.close();
  }
});

test("approved enrollment mode dispatches a real linking request and treats an unexpected lease as uncertain", async () => {
  const f = await fixture();
  try {
    const adapter = new RentTenantAdapter({
      connection: { ...f.connection, access_mode: "enrollment" },
      secrets: f.secrets,
      clock: () => 100,
      allowLocalFixture: true,
      expectedEnrollmentLeaseId: "approved-lease",
    });
    f.response.body = JSON.stringify({
      id: "linked",
      lease_id: "approved-lease",
    });
    await expect(
      (
        await adapter.prepare(
          "rent.tenant.enroll",
          { invitation_code: invitation },
          subject,
          signal(),
        )
      ).execute(),
    ).resolves.toEqual({ result: "ok", cleared_code: "" });
    f.response.body = JSON.stringify({
      id: "linked",
      lease_id: "unexpected-lease",
    });
    await expect(
      (
        await adapter.prepare(
          "rent.tenant.enroll",
          { invitation_code: invitation },
          subject,
          signal(),
        )
      ).execute(),
    ).rejects.toMatchObject({ code: "unknown", message: "OUTCOME_UNKNOWN" });
    expect(f.requests.map((request) => request.method)).toEqual([
      "POST",
      "POST",
    ]);
  } finally {
    await f.close();
  }
});

test("null deposit, empty pages and full receipt IDs preserve navigation and payment semantics", async () => {
  const f = await fixture();
  try {
    expect(
      await f.run("rent.tenant.leases", page, {
        leases: [],
        next_cursor: null,
      }),
    ).toEqual({ items: [], next_cursor: "", cleared_code: "" });
    expect(
      await f.run(
        "rent.tenant.leases",
        { ...page, cursor: "lease-0" },
        { leases: [], next_cursor: null },
      ),
    ).toEqual({
      items: [
        { label: "First rentals", value: "first" },
        { label: "Add another rental", value: "enroll" },
        { label: "Main menu", value: "home" },
        { label: "Exit", value: "exit" },
      ],
      next_cursor: "",
      cleared_code: "",
    });
    expect(
      await f.run(
        "rent.tenant.charges",
        { ...lease, ...page },
        { charges: [], next_cursor: null },
      ),
    ).toEqual({ items: [], next_cursor: "" });
    expect(
      await f.run("rent.tenant.lease", lease, {
        unit_label: "Legacy",
        activation_status: "active",
        currency: "USD",
        deposit: null,
      }),
    ).toMatchObject({
      deposit_required_minor: "0",
      deposit_balance_display: "0.00 USD",
    });
    expect(
      await f.run(
        "rent.tenant.payments",
        { ...charge, ...page, cursor: "receipt-0" },
        {
          payments: [],
          next_cursor: null,
        },
      ),
    ).toMatchObject({
      payment_text:
        "No more receipts on this page. Choose the charge again to refresh history.",
    });
    expect(
      await f.run(
        "rent.tenant.receipts",
        { ...lease, ...page },
        {
          receipts: [],
          next_cursor: null,
        },
      ),
    ).toMatchObject({
      payment_text: "No deposit or allocated-rent receipts on this page.",
    });
    const fullId = "immutable-".repeat(12);
    expect(
      await f.run(
        "rent.tenant.payments",
        { ...charge, ...page },
        {
          payments: [
            {
              id: fullId,
              recorded_at: "2026-12-18",
              amount_minor: "5",
              currency: "USD",
              applied_amount_minor: "5",
              status: "applied",
              payment_method: "bank",
            },
          ],
          next_cursor: null,
        },
      ),
    ).toMatchObject({
      payment_text: `Receipt: ${fullId}\n2026-12-18 | 0.05 USD\nConfirmed\nApplied: 0.05 USD`,
    });
  } finally {
    await f.close();
  }
});

test("prepare rejects untrusted input, malformed subjects and unavailable credentials before dispatch", async () => {
  const f = await fixture();
  try {
    for (const [operation, inputs, identity] of [
      [
        "rent.tenant.leases",
        { ...page, origin: "http://evil.example" },
        subject,
      ],
      ["rent.tenant.leases", { ...page, authorization: credential }, subject],
      ["rent.tenant.leases", { ...page, page_size: "4" }, subject],
      ["rent.tenant.leases", { ...page, cursor: "../escape" }, subject],
      ["rent.tenant.lease", { lease_id: "../operator" }, subject],
      ["rent.tenant.lease", { lease_id: "%2e%2e" }, subject],
      ["rent.tenant.enroll", { invitation_code: "x".repeat(44) }, subject],
      [
        "rent.tenant.leases",
        { ...page, page_size: new PythonFloat(1) },
        subject,
      ],
      ["rent.tenant.leases", page, "injected\r\nheader"],
      ["rent.operator.leases", {}, subject],
      ["rent.tenant.leases", {}, subject],
    ] as const) {
      await expect(
        f.adapter.prepare(operation, inputs, identity, signal()),
      ).rejects.toMatchObject({
        code: "invalid_inputs",
        message: "VALIDATION_FAILED",
      });
    }
    expect(f.secrets.resolve).not.toHaveBeenCalled();
    f.secrets.resolve.mockImplementation(() => {
      throw new Error(credential);
    });
    await expect(
      f.adapter.prepare("rent.tenant.leases", page, subject, signal()),
    ).rejects.toMatchObject({
      code: "secret_unavailable",
      message: "FORBIDDEN",
    });
    expect(f.requests).toHaveLength(0);
  } finally {
    await f.close();
  }
});

test("local fixtures require all three opt-ins and approved destinations/configuration", async () => {
  const f = await fixture();
  try {
    const create = (connection = f.connection, allowLocalFixture = true) =>
      new RentTenantAdapter({
        connection,
        secrets: f.secrets,
        clock: () => 100,
        allowLocalFixture,
      });
    expect(() => create(f.connection, false)).toThrow("FORBIDDEN");
    vi.stubEnv("NODE_ENV", "production");
    expect(() => create()).toThrow("FORBIDDEN");
    vi.stubEnv("NODE_ENV", "test");
    for (const egress of [
      { ...f.connection.egress, local_fixture: false },
      { ...f.connection.egress, addresses: ["127.0.0.2"] },
      {
        origin: "https://metadata.google.internal",
        addresses: ["169.254.169.254"],
      },
      { origin: "https://approved.example/path", addresses: ["8.8.8.8"] },
      {
        origin: "https://user:password@approved.example",
        addresses: ["8.8.8.8"],
      },
      { origin: "https://approved.example", addresses: ["10.0.0.1"] },
    ])
      expect(() => create({ ...f.connection, egress })).toThrow("FORBIDDEN");
    for (const overrides of [
      { expires_at: 90 },
      { approved_at: 201 },
      { timeout_ms: 5001 },
      { timeout_ms: 0 },
      { revision: "" },
      { credential_reference: "bad\r\nheader" },
    ])
      expect(() => create({ ...f.connection, ...overrides })).toThrow(
        "FORBIDDEN",
      );
    for (const overrides of [{ expires_at: 100 }, { approved_at: 101 }]) {
      const inactive = create({ ...f.connection, ...overrides });
      await expect(
        inactive.prepare("rent.tenant.leases", page, subject, signal()),
      ).rejects.toThrow("FORBIDDEN");
    }
    expect(f.requests).toHaveLength(0);
  } finally {
    await f.close();
  }
});

test.each([400, 401, 403, 404, 409, 422, 429, 500, 503, 302])(
  "legacy enrollment status %i remains uncertain without authoritative rejection evidence",
  async (status) => {
    const f = await fixture();
    try {
      f.response.status = status;
      f.response.body = credential;
      const prepared = await f.adapter.prepare(
        "rent.tenant.enroll",
        { invitation_code: invitation },
        subject,
        signal(),
      );
      await expect(prepared.execute()).rejects.toMatchObject({
        code: "unknown",
        message: "OUTCOME_UNKNOWN",
      });
      await expect(prepared.execute()).rejects.toMatchObject({
        code: "already_executed",
      });
      expect(f.requests).toHaveLength(1);
    } finally {
      await f.close();
    }
  },
);

test("strict response decoding rejects duplicates, floats, oversized/encoded bodies and presentation overflow", async () => {
  const f = await fixture();
  try {
    for (const body of [
      '{"leases":[],"next_cursor":null,"next_cursor":null}',
      '{"leases":[],"next_cursor":null,"unused":1.0}',
      '{"leases":[],"next_cursor":null,"unused":1e0}',
      '{"leases":[],"next_cursor":null,"unused":"\\ud800"}',
      '{"leases":[],"next_cursor":null} trailing',
      JSON.stringify({
        leases: [],
        next_cursor: null,
        unused: "x".repeat(70000),
      }),
      JSON.stringify({ leases: [], next_cursor: 42 }),
      JSON.stringify({
        leases: [{ unit_label: "a", currency: "USD" }],
        next_cursor: null,
      }),
      JSON.stringify({
        leases: Array.from({ length: 11 }, () => ({
          lease_id: "id",
          unit_label: "a",
          currency: "USD",
        })),
        next_cursor: null,
      }),
    ]) {
      f.response.body = body;
      const prepared = await f.adapter.prepare(
        "rent.tenant.leases",
        page,
        subject,
        signal(),
      );
      await expect(prepared.execute()).rejects.toMatchObject({
        code: "failed",
        message: "PROVIDER_FAILED",
      });
    }
    f.response.body = '{"leases":[],"next_cursor":null}';
    f.response.contentType = "text/plain";
    await expect(
      (
        await f.adapter.prepare("rent.tenant.leases", page, subject, signal())
      ).execute(),
    ).rejects.toBeInstanceOf(RentTenantAdapterError);
    f.response.contentType = "application/json";
    f.response.encoding = "gzip";
    await expect(
      (
        await f.adapter.prepare("rent.tenant.leases", page, subject, signal())
      ).execute(),
    ).rejects.toMatchObject({ code: "failed" });
    f.response.encoding = "identity";
    await expect(
      f.run("rent.tenant.charge", charge, {
        period: "P",
        currency: "USD",
        amount_minor: "1.5",
        paid_minor: "0",
        balance_minor: "0",
        status: "unpaid",
      }),
    ).rejects.toMatchObject({ code: "failed" });
    await expect(
      f.run(
        "rent.tenant.receipts",
        { ...lease, ...page },
        {
          receipts: [
            {
              id: "x".repeat(3500),
              amount_minor: "1",
              currency: "USD",
              effective_applied_amount_minor: "1",
              payment_method: "cash",
              status: "applied",
            },
          ],
          next_cursor: null,
        },
      ),
    ).rejects.toMatchObject({ code: "failed" });
  } finally {
    await f.close();
  }
});

test("post-dispatch enrollment disconnects and malformed success remain unknown and cannot execute again", async () => {
  const f = await fixture();
  try {
    for (const mode of ["disconnect", "malformed"] as const) {
      f.response.disconnect = mode === "disconnect";
      f.response.body = '{"id":"sensitive-provider-payload"}';
      const prepared = await f.adapter.prepare(
        "rent.tenant.enroll",
        { invitation_code: invitation },
        subject,
        signal(),
      );
      await expect(prepared.execute()).rejects.toMatchObject({
        code: "unknown",
        message: "OUTCOME_UNKNOWN",
      });
      await expect(prepared.execute()).rejects.toMatchObject({
        code: "already_executed",
      });
    }
    expect(f.requests).toHaveLength(2);
  } finally {
    await f.close();
  }
});

test("credential resolution remains bounded even when the secret provider ignores cancellation", async () => {
  const f = await fixture();
  try {
    const adapter = new RentTenantAdapter({
      connection: { ...f.connection, timeout_ms: 20 },
      secrets: { resolve: () => new Promise<string>(() => {}) },
      clock: () => 100,
      allowLocalFixture: true,
    });
    await expect(
      adapter.prepare("rent.tenant.leases", page, subject, signal()),
    ).rejects.toMatchObject({
      code: "secret_unavailable",
      message: "FORBIDDEN",
    });
    expect(f.requests).toHaveLength(0);
  } finally {
    await f.close();
  }
});

test("prepare does not dispatch; delayed execution rechecks approval, cancellation and immutable configuration", async () => {
  const f = await fixture();
  try {
    f.response.body = '{"leases":[],"next_cursor":null}';
    const prepared = await f.adapter.prepare(
      "rent.tenant.leases",
      page,
      subject,
      signal(),
    );
    expect(f.requests).toHaveLength(0);
    f.connection.egress.origin = "http://169.254.169.254";
    (f.connection.egress.addresses as string[])[0] = "169.254.169.254";
    expect(await prepared.execute()).toEqual({
      items: [],
      next_cursor: "",
      cleared_code: "",
    });
    const expired = await f.adapter.prepare(
      "rent.tenant.leases",
      page,
      subject,
      signal(),
    );
    f.setTime(200.5);
    await expect(expired.execute()).rejects.toMatchObject({
      message: "FORBIDDEN",
    });
    f.setTime(100);
    const controller = new AbortController();
    const cancelled = await f.adapter.prepare(
      "rent.tenant.leases",
      page,
      subject,
      controller.signal,
    );
    controller.abort();
    await expect(cancelled.execute()).rejects.toMatchObject({
      message: "PROVIDER_FAILED",
    });
    expect(f.requests).toHaveLength(1);
  } finally {
    await f.close();
  }
});

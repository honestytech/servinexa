import { describe, expect, it, vi } from "vitest";
import { TransitionEngine } from "@servinexa/runtime";
import type { InvocationRequest } from "@servinexa/contracts";
import {
  PhoneVerification,
  type PhoneVerificationScope,
  type PhoneVerificationState,
  type PhoneVerificationStore,
} from "../../apps/api/src/application/phone-verification.js";
import { TwilioVerify } from "../../apps/api/src/infrastructure/twilio-verify.js";
import {
  contextCapability,
  contextExperience,
  fixtureChannelContext,
} from "../fixtures/channel-context.js";

const credentials = {
  revision: 1,
  account_sid: "AC" + "a".repeat(32),
  service_sid: "VA" + "b".repeat(32),
  auth_token: "c".repeat(32),
};
const verification = "VE" + "d".repeat(32);
const phone = "+12025550123";
function invocation(): InvocationRequest {
  const engine = new TransitionEngine(contextExperience, {
    capabilities: [contextCapability],
    result_key: new Uint8Array(32),
  });
  const start = engine.initialize({
    execution_id: "otp.fixture",
    context: fixtureChannelContext,
  });
  if (start.status === "error") throw new Error("Invalid fixture");
  const pending = engine.advance(start.state, {
    type: "selection",
    choice_id: "1",
  });
  if (pending.status === "error" || !pending.state.pending)
    throw new Error("No fixture request");
  return pending.state.pending.request;
}
function fixture() {
  let now = 1000;
  const scope: PhoneVerificationScope = {
    tenant: "tenant",
    application: "app",
    binding: "binding",
    conversation: "conversation",
    mock: false,
  };
  const sealed = new Map<string, { scope: string; value: unknown }>();
  const store: PhoneVerificationStore = {
    configuration: vi.fn(async () => credentials),
    limit: vi.fn(async () => {}),
    seal: (scope, request, value) => {
      const id = "opaque-" + sealed.size;
      sealed.set(id, {
        scope: JSON.stringify([scope, request]),
        value: structuredClone(value),
      });
      return id;
    },
    open: <T>(
      scope: PhoneVerificationScope,
      request: string,
      value: string,
    ): T => {
      const entry = sealed.get(value);
      if (!entry || entry.scope !== JSON.stringify([scope, request]))
        throw new Error("Proof scope mismatch");
      return structuredClone(entry.value) as T;
    },
  };
  const fetcher = vi.fn<typeof fetch>(async (_url, options) => {
    const body = new URLSearchParams(String(options?.body));
    return Response.json({
      sid: verification,
      account_sid: credentials.account_sid,
      service_sid: credentials.service_sid,
      to: phone,
      status:
        body.has("Code") && body.get("Code") === "654321"
          ? "approved"
          : "pending",
    });
  });
  const gate = new PhoneVerification(
    store,
    new TwilioVerify(fetcher),
    () => now,
  );
  let state: PhoneVerificationState | undefined;
  const request = invocation();
  const advance = (input?: string, target = request) =>
    gate.require(scope, target, state, input, async (value) => {
      state = structuredClone(value);
    });
  return {
    scope,
    store,
    fetcher,
    gate,
    request,
    advance,
    state: () => state!,
    time: (value: number) => {
      now = value;
    },
  };
}
describe("Twilio Verify implicit request gate", () => {
  it("uses customer credentials, prompts before sending, and submits only after Twilio approves the exact verification", async () => {
    const f = fixture();
    expect(await f.advance()).toMatchObject({ allowed: false });
    expect(f.state().step).toBe("phone");
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(await f.advance(phone)).toMatchObject({ allowed: false });
    expect(f.state().step).toBe("code");
    const [url, options] = f.fetcher.mock.calls[0]!;
    expect(url).toBe(
      `https://verify.twilio.com/v2/Services/${credentials.service_sid}/Verifications`,
    );
    expect(options).toMatchObject({
      method: "POST",
      redirect: "error",
      body: new URLSearchParams({ To: phone, Channel: "sms" }).toString(),
    });
    expect(new Headers(options?.headers).get("authorization")).toBe(
      "Basic " +
        Buffer.from(
          credentials.account_sid + ":" + credentials.auth_token,
        ).toString("base64"),
    );
    expect(await f.advance("123456")).toMatchObject({ allowed: false });
    expect(await f.advance("654321")).toMatchObject({ allowed: true });
    const check = f.fetcher.mock.calls[2]!;
    expect(
      new URLSearchParams(String(check[1]?.body)).get("VerificationSid"),
    ).toBe(verification);
    expect(await f.advance()).toMatchObject({ allowed: true });
    expect(f.fetcher).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(f.state())).not.toContain(phone);
    expect(JSON.stringify(f.state())).not.toContain("654321");
    expect(
      await f.advance(undefined, {
        ...f.request,
        invocation_id: "another.invocation",
      }),
    ).toMatchObject({ allowed: false });
    expect(f.state().step).toBe("phone");
  });
  it("bounds wrong guesses and resend attempts without resetting the check budget", async () => {
    const f = fixture();
    await f.advance();
    await f.advance(phone);
    await f.advance("resend");
    expect(f.fetcher).toHaveBeenCalledTimes(1);
    f.time(1061);
    await f.advance("resend");
    for (let count = 0; count < 5; count++) await f.advance("111111");
    expect(await f.advance("654321")).toMatchObject({
      allowed: false,
      invalid: true,
    });
    expect(f.fetcher).toHaveBeenCalledTimes(7);
    expect(f.state().attempts).toBe(5);
  });
  it("expires proofs, cancels before dispatch, and never accepts a mock OTP in live mode", async () => {
    const f = fixture();
    await f.advance();
    await f.advance(phone);
    expect(await f.advance("123456")).toMatchObject({ allowed: false });
    f.time(1301);
    expect(await f.advance("654321")).toMatchObject({ allowed: false });
    expect(f.state()).toMatchObject({ step: "phone", error: "expired" });
    expect(await f.advance("0")).toMatchObject({ allowed: false });
    expect(f.state().step).toBe("cancelled");
    expect(f.fetcher).toHaveBeenCalledTimes(2);
  });
  it("fails closed when the customer service is unconfigured and invalidates approval after credential rotation", async () => {
    const f = fixture();
    await f.advance();
    await f.advance(phone);
    await f.advance("654321");
    expect(f.state().step).toBe("approved");
    vi.mocked(f.store.configuration).mockResolvedValue({
      ...credentials,
      revision: 2,
    });
    expect(await f.advance()).toMatchObject({ allowed: false });
    expect(f.state().step).toBe("phone");
    vi.mocked(f.store.configuration).mockRejectedValue(
      new Error("Not configured"),
    );
    await expect(f.advance(phone)).rejects.toThrow("Not configured");
    expect(f.fetcher).toHaveBeenCalledTimes(2);
  });
  it("keeps all preview verification local and binds its proof to mock scope", async () => {
    const f = fixture();
    f.scope.mock = true;
    await f.advance();
    await f.advance(phone);
    expect(await f.advance("123456")).toMatchObject({ allowed: true });
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(f.store.configuration).not.toHaveBeenCalled();
    f.scope.mock = false;
    expect(await f.advance()).toMatchObject({ allowed: false });
  });
  it("rejects malformed, oversized, mismatched and unavailable provider responses without exposing their contents", async () => {
    for (const response of [
      () =>
        new Response("sensitive provider details " + phone, { status: 401 }),
      () => new Response("x".repeat(16385)),
      () =>
        Response.json({
          sid: verification,
          service_sid: "VA" + "f".repeat(32),
          account_sid: credentials.account_sid,
          to: phone,
          status: "approved",
        }),
      () =>
        Response.json({
          sid: verification,
          service_sid: credentials.service_sid,
          account_sid: credentials.account_sid,
          to: "+12025550999",
          status: "pending",
        }),
    ]) {
      const provider = new TwilioVerify(vi.fn(async () => response()));
      await expect(provider.start(credentials, phone)).rejects.toMatchObject({
        code: "PHONE_VERIFICATION_PROVIDER_UNAVAILABLE",
      });
    }
    const provider = new TwilioVerify(
      vi.fn(async () => {
        throw new Error("sensitive network failure");
      }),
    );
    await expect(provider.start(credentials, phone)).rejects.toMatchObject({
      code: "PHONE_VERIFICATION_PROVIDER_UNAVAILABLE",
    });
  });
});

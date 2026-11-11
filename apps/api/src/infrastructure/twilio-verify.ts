import { internationalPhone } from "@servinexa/contracts";
import type {
  PhoneVerificationProvider,
  TwilioCredentials,
} from "../application/phone-verification.js";
import { ControlRejected } from "../application/control-policy.js";

export class TwilioVerify implements PhoneVerificationProvider {
  constructor(private readonly request: typeof fetch = globalThis.fetch) {}

  private async call(
    credentials: TwilioCredentials,
    operation: "Verifications" | "VerificationCheck",
    fields: Record<string, string>,
  ) {
    try {
      if (
        !/^AC[a-fA-F0-9]{32}$(?![\s\S])/.test(credentials.account_sid) ||
        !/^VA[a-fA-F0-9]{32}$(?![\s\S])/.test(credentials.service_sid) ||
        !/^[a-fA-F0-9]{32}$(?![\s\S])/.test(credentials.auth_token)
      )
        throw new Error("Invalid credentials");
      const response = await this.request(
        `https://verify.twilio.com/v2/Services/${credentials.service_sid}/${operation}`,
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(5000),
          headers: {
            authorization:
              "Basic " +
              Buffer.from(
                credentials.account_sid + ":" + credentials.auth_token,
              ).toString("base64"),
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams(fields).toString(),
        },
      );
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error("Provider rejected");
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          size += chunk.value.length;
          if (size > 16384) throw new Error("Response limit");
          chunks.push(chunk.value);
        }
      } finally {
        await reader.cancel();
      }
      const result = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        sid?: string;
        service_sid?: string;
        account_sid?: string;
        to?: string;
        status?: string;
      };
      if (
        !/^VE[a-fA-F0-9]{32}$(?![\s\S])/.test(result.sid ?? "") ||
        result.service_sid !== credentials.service_sid ||
        result.account_sid !== credentials.account_sid
      )
        throw new Error("Provider mismatch");
      return result;
    } catch {
      throw new ControlRejected(503, "PHONE_VERIFICATION_PROVIDER_UNAVAILABLE");
    }
  }
  async start(credentials: TwilioCredentials, phone: string) {
    if (!internationalPhone(phone))
      throw new ControlRejected(422, "INVALID_PHONE_NUMBER");
    const result = await this.call(credentials, "Verifications", {
      To: phone,
      Channel: "sms",
    });
    if (result.to !== phone || result.status !== "pending")
      throw new ControlRejected(503, "PHONE_VERIFICATION_PROVIDER_UNAVAILABLE");
    return result.sid!;
  }
  async check(
    credentials: TwilioCredentials,
    verification: string,
    phone: string,
    code: string,
  ) {
    if (
      !internationalPhone(phone) ||
      !/^VE[a-fA-F0-9]{32}$(?![\s\S])/.test(verification) ||
      !/^[0-9]{4,10}$(?![\s\S])/.test(code)
    )
      throw new ControlRejected(422, "INVALID_PHONE_VERIFICATION");
    const result = await this.call(credentials, "VerificationCheck", {
      VerificationSid: verification,
      Code: code,
    });
    return (
      result.sid === verification &&
      result.to === phone &&
      result.status === "approved"
    );
  }
}

import { canonicalJson } from "@servinexa/contracts";
import {
  commerceGatewayConfiguration,
  type CommerceGatewayConfiguration,
  type CommerceGatewayRequest,
} from "../application/commerce-checkout.js";
import { ControlRejected } from "../application/control-policy.js";
import {
  assertPrivateTransport,
  EgressPolicy,
  PinnedTransport,
} from "./http-egress.js";

export class CommerceGateway {
  private readonly config: CommerceGatewayConfiguration;
  private readonly policy: EgressPolicy;
  constructor(
    config: CommerceGatewayConfiguration,
    private readonly transport: Pick<
      PinnedTransport,
      "request"
    > = new PinnedTransport(),
  ) {
    this.config = commerceGatewayConfiguration(config);
    this.policy = new EgressPolicy({
      origin: this.config.origin,
      addresses: this.config.addresses,
    });
  }
  static assertCredential(token: string): void {
    if (
      typeof token !== "string" ||
      !/^[A-Za-z0-9_.~-]{16,4096}$(?![\s\S])/.test(token)
    )
      throw new ControlRejected(503, "COMMERCE_CREDENTIAL_UNAVAILABLE");
  }
  async request(
    request: CommerceGatewayRequest,
    token: string,
  ): Promise<unknown> {
    CommerceGateway.assertCredential(token);
    try {
      assertPrivateTransport();
      const signal = AbortSignal.timeout(8000);
      const response = await this.transport.request(
        this.policy,
        {
          method: "POST",
          url: this.policy.origin + this.config.path,
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            authorization: "Bearer " + token,
            ...(request.command === "operation.lookup"
              ? {}
              : { "idempotency-key": request.operation_id }),
          },
          body: Buffer.from(canonicalJson(request)),
        },
        32768,
        signal,
        undefined,
        [200],
      );
      if (
        signal.aborted ||
        response.status !== 200 ||
        response.payload.byteLength > 32768 ||
        !/^application\/json(?:\s*;|$)/i.test(
          response.headers["content-type"] ?? "",
        ) ||
        (response.headers["content-encoding"] ?? "identity").toLowerCase() !==
          "identity"
      )
        throw new Error();
      const body = new TextDecoder("utf-8", { fatal: true }).decode(
        response.payload,
      );
      if (body.includes(token)) throw new Error();
      const value: unknown = JSON.parse(body);
      if (canonicalJson(value).includes(token)) throw new Error();
      return value;
    } catch {
      throw new ControlRejected(503, "COMMERCE_OUTCOME_UNKNOWN");
    }
  }
}

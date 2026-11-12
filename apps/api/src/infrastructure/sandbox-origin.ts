import { Resolver } from "node:dns/promises";
import { isIP } from "node:net";
import { ControlRejected } from "../application/control-policy.js";
import { EgressPolicy, type EgressConfiguration } from "./http-egress.js";

let resolving = 0;

export async function resolveSandboxOrigin(
  baseUrl: string,
): Promise<EgressConfiguration> {
  let url: URL;
  try {
    url = new URL(baseUrl);
    if (url.username || url.password || url.hash || url.port) throw new Error();
    new EgressPolicy({
      origin: url.origin,
      addresses: isIP(url.hostname) ? [url.hostname] : ["1.1.1.1"],
    }).approve(baseUrl);
  } catch {
    throw new ControlRejected(422, "SANDBOX_TEST_ORIGIN_DENIED");
  }
  if (resolving >= 4)
    throw new ControlRejected(429, "SANDBOX_ORIGIN_RESOLUTION_BUSY");
  resolving++;
  const resolver = new Resolver({ timeout: 1500, tries: 1 });
  const timeout = setTimeout(() => resolver.cancel(), 2000);
  timeout.unref();
  try {
    const addresses = isIP(url.hostname)
      ? [url.hostname]
      : await resolver.resolve4(url.hostname);
    const policy = new EgressPolicy({ origin: url.origin, addresses });
    return { origin: policy.origin, addresses: [...policy.addresses] };
  } catch {
    throw new ControlRejected(422, "SANDBOX_TEST_ORIGIN_DENIED");
  } finally {
    clearTimeout(timeout);
    resolving--;
  }
}

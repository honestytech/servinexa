import * as net from "node:net";
import * as tls from "node:tls";
import * as http from "node:http";
import * as https from "node:https";
import { debuglog } from "node:util";
import { hasSubscribers } from "node:diagnostics_channel";
import { createHash } from "node:crypto";
import {
  ConnectorError,
  type PreparedRequest,
} from "../application/connectors.js";

function reject(): never {
  throw new ConnectorError("EgressRejected");
}
export function assertPrivateTransport(): void {
  if (
    ["http", "https", "net", "tls"].some((name) => debuglog(name).enabled) ||
    [
      "http.client.request.start",
      "http.client.request.error",
      "http.client.response.finish",
      "http.client.request.created",
      "http.client.response.created",
    ].some(hasSubscribers)
  ) {
    throw new ConnectorError("PrivateTransportInstrumentationRequired");
  }
}
function endpoint(source: string): URL {
  if (typeof source !== "string" || /[\s\\]/u.test(source)) reject();
  let url: URL;
  try {
    url = new URL(source);
  } catch {
    return reject();
  }
  const authority = /^https?:\/\/([^/?#]+)/i.exec(source)?.[1];
  if (!authority || authority.includes("@")) reject();
  const rawHost = authority.startsWith("[")
    ? authority.slice(0, authority.indexOf("]") + 1)
    : authority.split(":")[0]!;
  if (
    rawHost.toLowerCase() !== url.hostname.toLowerCase() ||
    url.username ||
    url.password ||
    url.hash
  )
    reject();
  return url;
}
function publicIPv4(address: string): boolean {
  if (net.isIP(address) !== 4) return false;
  const [a = 0, b = 0, c = 0] = address.split(".").map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 &&
      (b === 168 ||
        (b === 0 && (c === 0 || c === 2)) ||
        (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}
export interface EgressConfiguration {
  origin: string;
  addresses: readonly string[];
  local_fixture?: boolean;
}
export interface CustomerNetworkConfiguration {
  kind: "servinexa.customer-private-network/1";
  approvalRef: string;
  approvedBy: string;
  approvedAt: number;
  expiresAt: number;
  endpoints: { origin: string; addresses: string[] }[];
  certificateDigest?: string;
}
function privateAddress(address: string): boolean {
  if (net.isIP(address) === 4) {
    const [a, b = 0] = address.split(".").map(Number);
    return (
      a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    );
  }
  return (
    net.isIP(address) === 6 &&
    /^f[cd]/i.test(address) &&
    new URL(`https://[${address}]`).hostname === `[${address}]`
  );
}
export class ApprovedCustomerNetwork {
  readonly #source: CustomerNetworkConfiguration;
  readonly #clock: () => number;
  readonly certificate: string | undefined;
  constructor(
    source: CustomerNetworkConfiguration,
    certificate?: string,
    clock = () => Math.floor(Date.now() / 1000),
  ) {
    if (
      !source ||
      typeof source !== "object" ||
      Array.isArray(source) ||
      Object.keys(source).sort().join(",") !==
        [
          "kind",
          "approvalRef",
          "approvedBy",
          "approvedAt",
          "expiresAt",
          "endpoints",
          ...(source.certificateDigest === undefined
            ? []
            : ["certificateDigest"]),
        ]
          .sort()
          .join(",") ||
      source.kind !== "servinexa.customer-private-network/1" ||
      ![source.approvalRef, source.approvedBy].every(
        (v) =>
          typeof v === "string" &&
          /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$(?![\s\S])/.test(v),
      ) ||
      !Number.isSafeInteger(source.approvedAt) ||
      source.approvedAt < 0 ||
      !Number.isSafeInteger(source.expiresAt) ||
      source.expiresAt <= source.approvedAt ||
      source.expiresAt - source.approvedAt > 30 * 86400 ||
      !Array.isArray(source.endpoints) ||
      !source.endpoints.length ||
      source.endpoints.length > 16
    )
      reject();
    const seen = new Set<string>();
    for (const entry of source.endpoints) {
      if (!entry || Object.keys(entry).sort().join(",") !== "addresses,origin")
        reject();
      const url = endpoint(entry.origin);
      if (
        url.protocol !== "https:" ||
        url.origin !== entry.origin ||
        /(^|\.)(metadata|localhost)(\.|$)/i.test(url.hostname) ||
        !Array.isArray(entry.addresses) ||
        !entry.addresses.length ||
        entry.addresses.length > 8 ||
        entry.addresses.some(
          (address) => typeof address !== "string" || !privateAddress(address),
        ) ||
        new Set(entry.addresses).size !== entry.addresses.length ||
        seen.has(entry.origin)
      )
        reject();
      seen.add(entry.origin);
    }
    if (
      source.certificateDigest === undefined
        ? certificate !== undefined
        : typeof source.certificateDigest !== "string" ||
          !/^[a-f0-9]{64}$/.test(source.certificateDigest) ||
          !certificate ||
          Buffer.byteLength(certificate) > 65536 ||
          createHash("sha256").update(certificate).digest("hex") !==
            source.certificateDigest
    )
      reject();
    this.#source = structuredClone(source);
    this.#clock = clock;
    this.certificate = certificate;
    this.assertCurrent();
    Object.freeze(this);
  }
  assertCurrent(): void {
    const now = this.#clock();
    if (
      !Number.isSafeInteger(now) ||
      now < this.#source.approvedAt ||
      now >= this.#source.expiresAt
    )
      reject();
  }
  approves(source: EgressConfiguration): boolean {
    this.assertCurrent();
    const url = endpoint(source.origin);
    return this.#source.endpoints.some(
      (entry) =>
        entry.origin === url.origin &&
        source.addresses.every((address) => entry.addresses.includes(address)),
    );
  }
}
export class EgressPolicy {
  readonly origin: string;
  readonly addresses: readonly string[];
  readonly local_fixture: boolean;
  readonly host: string;
  readonly port: number;
  readonly protocol: "http:" | "https:";
  readonly customer_certificate: string | undefined;
  readonly #customerNetwork: ApprovedCustomerNetwork | undefined;
  constructor(
    source: EgressConfiguration,
    customerNetwork?: ApprovedCustomerNetwork,
  ) {
    const url = endpoint(source.origin),
      host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const local = source.local_fixture === true;
    const privateApproved =
      !local &&
      Array.isArray(source.addresses) &&
      source.addresses.length > 0 &&
      customerNetwork instanceof ApprovedCustomerNetwork &&
      customerNetwork.approves(source);
    if (
      !["https:", ...(local ? ["http:"] : [])].includes(url.protocol) ||
      !["", "/"].includes(url.pathname) ||
      url.search ||
      !Array.isArray(source.addresses) ||
      !source.addresses.length ||
      source.addresses.length > 8
    )
      reject();
    if (
      local
        ? !["127.0.0.1", "::1"].includes(host)
        : host.endsWith(".") ||
          (!privateApproved && /\.(internal|local|localhost)$/.test(host)) ||
          ["localhost", "metadata", "metadata.google.internal"].includes(host)
    )
      reject();
    if (
      !net.isIP(host) &&
      !(
        privateApproved
          ? /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/
          : /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/
      ).test(host)
    )
      reject();
    for (const address of source.addresses) {
      if (
        typeof address !== "string" ||
        address.includes("%") ||
        (local
          ? address !== host
          : !publicIPv4(address) &&
            !(privateApproved && privateAddress(address)))
      )
        reject();
    }
    if (net.isIP(host) && !source.addresses.includes(host)) reject();
    this.origin = source.origin;
    this.addresses = Object.freeze([...new Set(source.addresses)].sort());
    this.local_fixture = local;
    this.host = host;
    this.port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
    this.protocol = url.protocol as "http:" | "https:";
    this.#customerNetwork = privateApproved ? customerNetwork : undefined;
    this.customer_certificate = this.#customerNetwork?.certificate;
    if (this.port < 1 || this.port > 65535) reject();
    Object.freeze(this);
  }
  approve(source: string): void {
    this.#customerNetwork?.assertCurrent();
    const url = endpoint(source);
    if (
      url.protocol !== this.protocol ||
      url.hostname.replace(/^\[|\]$/g, "").toLowerCase() !== this.host ||
      Number(url.port || (url.protocol === "https:" ? 443 : 80)) !== this.port
    )
      reject();
  }
}
export async function connectPinned(
  policy: EgressPolicy,
  signal: AbortSignal,
  fixtureCertificate?: string,
): Promise<net.Socket> {
  policy.approve(policy.origin);
  if (fixtureCertificate && !policy.local_fixture) reject();
  if (signal.aborted) throw new ConnectorError("BoundedOrCancelled");
  const address = policy.addresses[0]!;
  return new Promise((resolve, rejectConnection) => {
    const plain = net.connect({
      host: address,
      port: policy.port,
      family: net.isIP(address),
      signal,
    });
    let socket: net.Socket = plain,
      settled = false;
    const abort = () => finish(new ConnectorError("BoundedOrCancelled"));
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", abort);
      if (error) {
        socket.destroy();
        plain.destroy();
        rejectConnection(new ConnectorError("PinnedConnectionRejected"));
      } else resolve(socket);
    };
    plain.once("error", (error) => finish(error));
    signal.addEventListener("abort", abort, { once: true });
    plain.once("connect", () => {
      if (plain.remoteAddress !== address || plain.remotePort !== policy.port) {
        finish(new ConnectorError("PeerAddressChanged"));
        return;
      }
      if (policy.protocol === "http:") {
        finish();
        return;
      }
      try {
        const secure = tls.connect({
          socket: plain,
          rejectUnauthorized: true,
          servername: net.isIP(policy.host) ? undefined : policy.host,
          checkServerIdentity: (_host, certificate) =>
            tls.checkServerIdentity(policy.host, certificate),
          ...(fixtureCertificate || policy.customer_certificate
            ? { ca: fixtureCertificate ?? policy.customer_certificate }
            : {}),
          ALPNProtocols: ["http/1.1"],
        });
        socket = secure;
        secure.once("error", (error) => finish(error));
        secure.once("secureConnect", () => {
          if (!secure.authorized || plain.remoteAddress !== address)
            finish(new ConnectorError("UnapprovedTLSIdentity"));
          else finish();
        });
      } catch {
        finish(new ConnectorError("UnapprovedTLSIdentity"));
      }
    });
  });
}
export interface HttpReply {
  status: number;
  headers: Readonly<Record<string, string>>;
  payload: Uint8Array;
}
export type HttpResponseMetadata = Pick<HttpReply, "status" | "headers">;
export class HttpResponseRejected extends ConnectorError {
  readonly #response: HttpResponseMetadata;
  constructor(code: string, response: HttpResponseMetadata) {
    super(code);
    this.#response = response;
  }
  get response(): HttpResponseMetadata {
    return this.#response;
  }
}
export class PinnedTransport {
  async request(
    policy: EgressPolicy,
    prepared: PreparedRequest,
    responseLimit: number,
    signal: AbortSignal,
    fixtureCertificate?: string,
    bodyStatuses: readonly number[] = [200, 201, 203, 204, 205, 206],
    onResponse?: (metadata: HttpResponseMetadata) => void,
    onDispatch?: () => void,
    authorizeDispatch?: () => Promise<void>,
  ): Promise<HttpReply> {
    assertPrivateTransport();
    policy.approve(prepared.url);
    if (signal.aborted) throw new ConnectorError("BoundedOrCancelled");
    const secure = policy.protocol === "https:";
    const agent = secure
      ? new https.Agent({ keepAlive: false, maxSockets: 1 })
      : new http.Agent({ keepAlive: false, maxSockets: 1 });
    agent.createConnection = (_options, callback) => {
      void connectPinned(policy, signal, fixtureCertificate).then(
        async (socket) => {
          try {
            await authorizeDispatch?.();
            if (signal.aborted) throw new ConnectorError("BoundedOrCancelled");
            policy.approve(prepared.url);
          } catch {
            socket.destroy();
            callback?.(new ConnectorError("DispatchNotAuthorized"), undefined!);
            return;
          }
          try {
            onDispatch?.();
          } catch {
            // Observation cannot change a transport outcome.
          }
          callback?.(null, socket);
        },
        () =>
          callback?.(
            new ConnectorError("PinnedConnectionRejected"),
            undefined!,
          ),
      );
      return undefined;
    };
    try {
      return await new Promise<HttpReply>((resolve, rejectResponse) => {
        let received: HttpResponseMetadata | undefined;
        const rejected = (code: string) =>
          received
            ? new HttpResponseRejected(code, received)
            : new ConnectorError(code);
        const url = new URL(prepared.url);
        const headers = {
          ...prepared.headers,
          host: url.host,
          ...(prepared.body.length
            ? { "content-length": String(prepared.body.length) }
            : {}),
          connection: "close",
        };
        if (
          Object.entries(headers).reduce(
            (sum, [key, value]) =>
              sum + Buffer.byteLength(key) + Buffer.byteLength(value),
            0,
          ) > 8192
        )
          throw new ConnectorError("InvalidRequestHeaders");
        const request = (secure ? https : http).request(
          url,
          {
            method: prepared.method,
            headers,
            agent,
            signal,
            maxHeaderSize: 8192,
            insecureHTTPParser: false,
          },
          (response) => {
            const correlation: Record<string, string> = {};
            const bearer = prepared.headers.authorization?.startsWith("Bearer ")
              ? prepared.headers.authorization.slice(7)
              : undefined;
            if (bearer) {
              for (const name of ["x-request-id", "x-correlation-id"]) {
                const value = response.headers[name];
                if (
                  typeof value === "string" &&
                  !Object.values(prepared.headers).includes(value) &&
                  value !== bearer &&
                  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$(?![\s\S])/i.test(
                    value,
                  )
                )
                  correlation[name] = value;
              }
            }
            received = Object.freeze({
              status: response.statusCode ?? 0,
              headers: Object.freeze(correlation),
            });
            response.once("error", () =>
              rejectResponse(rejected("ApplicationCallFailed")),
            );
            try {
              onResponse?.(received);
            } catch {
              // Metadata observation must not change transport outcomes.
            }
            const result: Record<string, string> = Object.create(
              null,
            ) as Record<string, string>;
            let headerBytes = 0;
            for (let i = 0; i < response.rawHeaders.length; i += 2) {
              const key = response.rawHeaders[i]!.toLowerCase(),
                value = response.rawHeaders[i + 1]!;
              headerBytes += Buffer.byteLength(key) + Buffer.byteLength(value);
              if (
                Object.hasOwn(result, key) &&
                ["content-type", "content-encoding", "content-length"].includes(
                  key,
                )
              ) {
                response.destroy(
                  new ConnectorError("DuplicateResponseHeaders"),
                );
                return;
              }
              result[key] = value;
            }
            if (headerBytes > 8192) {
              response.destroy(new ConnectorError("ResponseHeadersTooLarge"));
              return;
            }
            const status = response.statusCode ?? 0;
            const chunks: Buffer[] = [];
            let size = 0;
            // Status-only outcomes never consume an unbounded or potentially encoded body.
            if (!bodyStatuses.includes(status)) {
              resolve({ status, headers: result, payload: new Uint8Array() });
              response.destroy();
              return;
            }
            if (
              (result["content-encoding"] ?? "identity").toLowerCase() !==
              "identity"
            ) {
              response.destroy(new ConnectorError("EncodedResponseForbidden"));
              return;
            }
            if (
              prepared.method !== "HEAD" &&
              result["content-length"] &&
              (!/^\d+$/.test(result["content-length"]) ||
                Number(result["content-length"]) > responseLimit)
            ) {
              response.destroy(new ConnectorError("ResponseTooLarge"));
              return;
            }
            response.on("data", (chunk: Buffer) => {
              size += chunk.length;
              if (size > responseLimit)
                response.destroy(new ConnectorError("ResponseTooLarge"));
              else chunks.push(chunk);
            });
            response.once("end", () => {
              if (!response.complete)
                rejectResponse(rejected("IncompleteResponse"));
              else
                resolve({
                  status,
                  headers: result,
                  payload: Buffer.concat(chunks, size),
                });
            });
            response.once("aborted", () =>
              rejectResponse(rejected("IncompleteResponse")),
            );
          },
        );
        request.once("error", () =>
          rejectResponse(rejected("ApplicationCallFailed")),
        );
        request.end(prepared.body);
      });
    } finally {
      agent.destroy();
    }
  }
}

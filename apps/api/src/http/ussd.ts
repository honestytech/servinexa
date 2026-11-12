import type { FastifyInstance } from "fastify";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { createHash, timingSafeEqual } from "node:crypto";
import {
  CanonicalUssd,
  UssdFault,
  type UssdResponse,
} from "../application/ussd.js";
import { ControlRejected } from "../application/control-plane.js";
import { ExecutionRejected } from "../application/authorization.js";

const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
export function ussdXml(result: UssdResponse | UssdFault) {
  const fields =
    result instanceof UssdFault
      ? { faultCode: result.code, faultString: result.message }
      : result;
  const struct =
    "<value><struct>" +
    Object.entries(fields)
      .map(
        ([key, value]) =>
          `<member><name>${key}</name><value>${typeof value === "number" ? `<int>${value}</int>` : `<string>${escape(value)}</string>`}</value></member>`,
      )
      .join("") +
    "</struct></value>";
  return `<?xml version="1.0" encoding="UTF-8"?><methodResponse>${result instanceof UssdFault ? `<fault>${struct}</fault>` : `<params><param>${struct}</param></params>`}</methodResponse>`;
}
const malformed = () => {
  throw new UssdFault(400, "Malformed UTF-8 XML-RPC request", 400);
};
const obj = (value: unknown, keys: string[]): Record<string, unknown> => {
  if (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    !keys.includes("#text")
  ) {
    const record = value as Record<string, unknown>;
    if (typeof record["#text"] === "string" && !record["#text"].trim())
      delete record["#text"];
  }
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    return malformed();
  return value as Record<string, unknown>;
};
export function parseUssdXml(data: Uint8Array) {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return malformed();
  }
  if (Buffer.byteLength(text) > 16384)
    throw new UssdFault(413, "XML request exceeds 16 KB", 413);
  if (/<!DOCTYPE|<!ENTITY/i.test(text))
    throw new UssdFault(
      400,
      "DTD and entity declarations are not allowed",
      400,
    );
  if (XMLValidator.validate(text) !== true) return malformed();
  let parsed: unknown;
  try {
    parsed = new XMLParser({
      ignoreAttributes: false,
      parseTagValue: false,
      trimValues: false,
      alwaysCreateTextNode: true,
    }).parse(text) as unknown;
  } catch {
    return malformed();
  }
  const root = obj(parsed, ["?xml", "methodCall"]),
    call = obj(root.methodCall, ["methodName", "params"]);
  const method = obj(call.methodName, ["#text"])["#text"];
  const params =
    call.params === "" || call.params === undefined
      ? {}
      : obj(call.params, ["param"]);
  if (
    method !== "USSD_MESSAGE" ||
    !Object.hasOwn(params, "param") ||
    Array.isArray(params.param)
  )
    throw new UssdFault(400, "Expected USSD_MESSAGE with one struct parameter");
  const param = obj(params.param, ["value"]);
  if (
    !param.value ||
    typeof param.value !== "object" ||
    !Object.hasOwn(param.value, "struct")
  )
    throw new UssdFault(400, "Exactly the seven USSD fields are required");
  const value = obj(param.value, ["struct"]),
    struct = value.struct === "" ? {} : obj(value.struct, ["member"]);
  const members =
      struct.member === undefined
        ? []
        : Array.isArray(struct.member)
          ? struct.member
          : [struct.member],
    result: Record<string, string> = Object.create(null) as Record<
      string,
      string
    >;
  for (const source of members) {
    const member = obj(source, ["name", "value"]),
      name = obj(member.name, ["#text"])["#text"],
      typed = obj(member.value, [
        "string",
        "int",
        "i4",
        "boolean",
        "double",
        "array",
        "struct",
        "nil",
        "#text",
        "base64",
        "dateTime.iso8601",
      ]);
    if (!Object.hasOwn(typed, "string"))
      throw new UssdFault(400, "All USSD fields must be XML-RPC strings");
    const content =
      typed.string === "" ? "" : (obj(typed.string, ["#text"])["#text"] ?? "");
    if (typeof name !== "string" || typeof content !== "string")
      return malformed();
    if (Object.hasOwn(result, name))
      throw new UssdFault(400, "Exactly the seven USSD fields are required");
    result[name] = content;
  }
  return result;
}
export class DevelopmentCarrierIdentity {
  readonly #credentials = new Map<string, string>();
  constructor(credentials: ReadonlyMap<string, string>, environment: string) {
    if (
      !["test", "development"].includes(environment) ||
      process.env.NODE_ENV === "production"
    )
      throw new Error("Local carrier fixture only");
    for (const [token, tenant] of credentials) {
      if (token.length < 32 || !/^[A-Za-z0-9_.-]{1,64}$/.test(tenant))
        throw new Error("Invalid fixture carrier");
      this.#credentials.set(
        createHash("sha256").update(token).digest("hex"),
        tenant,
      );
    }
  }
  verify(header: unknown) {
    if (
      process.env.NODE_ENV === "production" ||
      typeof header !== "string" ||
      !header.startsWith("Bearer ")
    )
      throw new UssdFault(401, "Authentication required", 401);
    const digest = Buffer.from(
      createHash("sha256").update(header.slice(7)).digest("hex"),
    );
    for (const [key, tenant] of this.#credentials)
      if (timingSafeEqual(Buffer.from(key), digest)) return tenant;
    throw new UssdFault(401, "Authentication required", 401);
  }
  isCredential(value: string) {
    return this.#credentials.has(
      createHash("sha256").update(value).digest("hex"),
    );
  }
}
export interface CarrierIdentity {
  verify(header: unknown): string | Promise<string>;
  isCredential(value: string): boolean;
}
export async function registerUssd(
  app: FastifyInstance,
  service: CanonicalUssd,
  carrier: CarrierIdentity,
) {
  await app.register(async (scoped) => {
    scoped.setErrorHandler((error, _request, reply) => {
      const fault =
        error instanceof UssdFault
          ? error
          : service.options.production && error instanceof ExecutionRejected
            ? new UssdFault(
                ["AUTH_REQUIRED", "ACCESS_DENIED", "FORBIDDEN"].includes(
                  error.message,
                )
                  ? 403
                  : 409,
                "Channel execution is not authorized",
                ["AUTH_REQUIRED", "ACCESS_DENIED", "FORBIDDEN"].includes(
                  error.message,
                )
                  ? 403
                  : 409,
              )
            : service.options.production &&
                error instanceof ControlRejected &&
                error.status < 500
              ? new UssdFault(
                  error.status,
                  "Production channel is not authorized",
                  error.status,
                )
              : (error as { statusCode?: number }).statusCode === 413
                ? new UssdFault(413, "XML request exceeds 16 KB", 413)
                : new UssdFault(
                    503,
                    "Session storage unavailable; retry the same sequence",
                    503,
                  );
      return reply
        .code(fault.status)
        .type("application/xml")
        .send(ussdXml(fault));
    });
    scoped.addContentTypeParser(
      ["application/xml", "text/xml"],
      { parseAs: "buffer" },
      (_request, body, done) => done(null, body),
    );
    scoped.post(
      "/api/v1/ussd/endpoint",
      {
        bodyLimit: 16384,
        onRequest: async (request, reply) => {
          await carrier.verify(request.headers.authorization);
          if (
            !["application/xml", "text/xml"].includes(
              request.headers["content-type"]
                ?.split(";")[0]
                ?.trim()
                .toLowerCase() ?? "",
            )
          )
            return reply
              .code(415)
              .type("application/xml")
              .send(
                ussdXml(
                  new UssdFault(
                    415,
                    "Content-Type must be application/xml or text/xml",
                    415,
                  ),
                ),
              );
        },
      },
      async (request, reply) => {
        const result = await service.process(
          await carrier.verify(request.headers.authorization),
          parseUssdXml(request.body as Buffer),
        );
        return reply.type("application/xml").send(ussdXml(result.response));
      },
    );
  });
}

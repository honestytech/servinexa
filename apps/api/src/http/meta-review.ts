import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ConfirmedReview } from "../application/whatsapp-review.js";
import { ControlRejected } from "../application/control-policy.js";
import {
  META_REVIEW_COOKIE,
  type MetaReviewAuth,
  type ReviewPrincipal,
} from "../infrastructure/meta-review-auth.js";

export interface MetaReviewPortal {
  origin: string;
  auth: MetaReviewAuth;
  review: ConfirmedReview<ReviewPrincipal>;
}
const cookie = (token: string, maxAge: number) =>
  `${META_REVIEW_COOKIE}=${token}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
function sessionCookie(request: FastifyRequest) {
  const matches = (request.headers.cookie ?? "")
    .split(";")
    .map((entry) => entry.trim())
    .filter((entry) => entry.startsWith(META_REVIEW_COOKIE + "="));
  return matches.length === 1
    ? matches[0]!.slice(META_REVIEW_COOKIE.length + 1)
    : undefined;
}
export function registerMetaReview(
  app: FastifyInstance,
  portal?: MetaReviewPortal,
) {
  const root = "/control/api/meta-review";
  app.register(async (scoped) => {
    scoped.addHook("onRequest", async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      if (!portal) throw new ControlRejected(404, "META_REVIEW_DISABLED");
      if (
        request.headers.authorization !== undefined ||
        request.headers["sec-fetch-site"] !== "same-origin" ||
        Object.keys(request.query as object).length ||
        (request.method !== "GET" &&
          (request.headers.origin !== portal.origin ||
            request.headers["content-type"]?.split(";")[0]?.trim() !==
              "application/json"))
      )
        throw new ControlRejected(403, "META_REVIEW_REQUEST_REJECTED");
    });
    const empty = (body: unknown) => {
      if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        Object.keys(body).length
      )
        throw new ControlRejected(422, "META_REVIEW_INVALID_REQUEST");
    };
    const principal = (request: FastifyRequest) =>
      portal!.auth.principal(sessionCookie(request));
    scoped.post(
      root + "/login",
      { bodyLimit: 1024 },
      async (request, reply) => {
        const token = await portal!.auth.login(request.body);
        reply.header("Set-Cookie", cookie(token, 3600));
        return { authenticated: true };
      },
    );
    scoped.post(
      root + "/logout",
      { bodyLimit: 512 },
      async (request, reply) => {
        empty(request.body);
        reply.header("Set-Cookie", cookie("", 0));
        await portal!.auth.logout(await principal(request));
        return { authenticated: false };
      },
    );
    scoped.get(root + "/session", async (request) => ({
      authenticated: true,
      sandbox: await portal!.auth.sandbox(await principal(request)),
    }));
    scoped.get(root, async (request) =>
      portal!.review.status(await principal(request)),
    );
    scoped.post(
      root + "/confirmations",
      { bodyLimit: 512 },
      async (request) => {
        empty(request.body);
        return portal!.review.prepare(await principal(request));
      },
    );
    scoped.post(root + "/send", { bodyLimit: 512 }, async (request) =>
      portal!.review.send(await principal(request), request.body),
    );
  });
}

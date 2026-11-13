import type { FastifyReply, FastifyRequest } from "fastify";
import type { ControlIdentity } from "@servinexa/contracts";
import type { ControlPlane } from "../application/control-plane.js";
import { ControlRejected } from "../application/control-policy.js";
import type { AuthPortal } from "../config/google-auth.js";

const session = /^svx_(?:email_)?session_[A-Za-z0-9_-]{43}$/;
const name = (portal: AuthPortal) => `__Host-servinexa-${portal}-session`;

export class BrowserSessions {
  constructor(private readonly control: ControlPlane) {}

  private async trusted(request: FastifyRequest, portal: AuthPortal) {
    const identity = this.control.options.identity;
    const config = await identity.configuration?.(portal);
    if (
      identity.development ||
      config?.flow !== "server_transaction" ||
      typeof config.redirect_uri !== "string" ||
      request.headers["sec-fetch-site"] !== "same-origin"
    )
      return false;
    const redirect = new URL(config.redirect_uri);
    return (
      redirect.protocol === "https:" &&
      request.headers.origin === redirect.origin
    );
  }

  private token(request: FastifyRequest, portal: AuthPortal) {
    const values = (request.headers.cookie ?? "")
      .split(";")
      .map((part) => part.trim())
      .filter((part) => part.startsWith(name(portal) + "="));
    if (values.length !== 1) return undefined;
    const value = values[0]!.slice(name(portal).length + 1);
    return session.test(value) ? value : undefined;
  }

  private clear(reply: FastifyReply, portal: AuthPortal) {
    reply.header(
      "Set-Cookie",
      `${name(portal)}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`,
    );
  }

  private check(actor: ControlIdentity, portal: AuthPortal) {
    if (
      actor.development ||
      !Number.isFinite(actor.session_expires_at) ||
      actor.session_expires_at! <= this.control.options.clock() ||
      (portal === "operator"
        ? actor.role !== "operator"
        : actor.role === "operator" || !actor.tenant_id)
    )
      throw new ControlRejected(401, "AUTH_REQUIRED");
    return actor.session_expires_at!;
  }

  async issue(
    request: FastifyRequest,
    reply: FastifyReply,
    token: string,
    portal: AuthPortal,
  ) {
    if (!(await this.trusted(request, portal))) return;
    if (!session.test(token)) throw new ControlRejected(401, "AUTH_REQUIRED");
    const actor = await this.control.options.identity.verify(token);
    const expires = this.check(actor, portal);
    reply.header(
      "Set-Cookie",
      `${name(portal)}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Expires=${new Date(expires * 1000).toUTCString()}`,
    );
  }

  async restore(
    request: FastifyRequest,
    reply: FastifyReply,
    portal: AuthPortal,
  ) {
    if (!(await this.trusted(request, portal)))
      throw new ControlRejected(403, "SESSION_ORIGIN_REJECTED");
    try {
      const token = this.token(request, portal);
      if (!token) throw new ControlRejected(401, "AUTH_REQUIRED");
      const actor = await this.control.options.identity.verify(token);
      return { token, expires_at: this.check(actor, portal) };
    } catch (error) {
      if (
        error instanceof ControlRejected &&
        [401, 403].includes(error.status)
      ) {
        this.clear(reply, portal);
        throw new ControlRejected(401, "AUTH_REQUIRED");
      }
      throw error;
    }
  }

  async logout(
    request: FastifyRequest,
    reply: FastifyReply,
    token: string | undefined,
    portal?: AuthPortal,
  ) {
    const identity = this.control.options.identity;
    const selected =
      portal ??
      (["customer", "operator"] as const).find(
        (candidate) => token && this.token(request, candidate) === token,
      );
    if (selected && (await this.trusted(request, selected))) {
      const saved = this.token(request, selected);
      if (saved && saved !== token) await identity.revoke?.(saved);
      await identity.revoke?.(token);
      this.clear(reply, selected);
    } else await identity.revoke?.(token);
    return { signed_out: true };
  }
}

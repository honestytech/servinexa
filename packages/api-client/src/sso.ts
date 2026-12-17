export interface SsoConfig {
  configured: boolean;
  development: boolean;
  local_credential?: string;
  flow?: string;
  provider?: string;
  signup_enabled?: boolean;
  session_restore?: boolean;
  native_meta_whatsapp_configured?: true;
  scoped_production_configured?: true;
  meta_onboarding_configured?: true;
  email_code?: { configured: boolean; code_length: number };
  authorization_endpoint?: string;
  client_id?: string;
  redirect_uri?: string;
}
const encode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const fail = () => new Error("SSO sign-in was rejected.");

export function createSsoClient(options: {
  endpoint: () => string;
  storageKey: string;
  portal: "customer" | "operator";
  navigate?: (url: string) => void;
}) {
  async function configuration(): Promise<SsoConfig> {
    const response = await fetch(
      options.endpoint() +
        "/config" +
        (options.portal === "operator" ? "?portal=operator" : ""),
      {
        method: "GET",
        headers: {},
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
      },
    );
    if (!response.ok) throw new Error("SSO configuration is unavailable.");
    const config = await response.json();
    if (
      typeof config.configured !== "boolean" ||
      typeof config.development !== "boolean"
    )
      throw new Error("Invalid SSO configuration.");
    return config;
  }
  async function begin() {
    const config = await configuration();
    if (
      !config.configured ||
      !config.authorization_endpoint ||
      !config.redirect_uri ||
      !config.client_id
    )
      throw new Error("SSO is not configured.");
    const verifier = encode(crypto.getRandomValues(new Uint8Array(48)));
    const state = encode(crypto.getRandomValues(new Uint8Array(32)));
    const nonce = encode(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = encode(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(verifier),
        ),
      ),
    );
    const server = config.flow === "server_transaction";
    if (
      server &&
      new URL(config.redirect_uri).origin !== window.location.origin
    )
      throw fail();
    sessionStorage.setItem(
      options.storageKey,
      JSON.stringify({
        verifier,
        state,
        nonce,
        created: Date.now(),
        server,
        portal: options.portal,
      }),
    );
    try {
      let destination: URL;
      if (server) {
        const response = await fetch(options.endpoint() + "/start", {
          method: "POST",
          cache: "no-store",
          redirect: "error",
          referrerPolicy: "no-referrer",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            portal: options.portal,
            state,
            nonce,
            challenge,
          }),
        });
        if (!response.ok) throw fail();
        const body = await response.json();
        destination = new URL(body.authorization_url);
        if (
          destination.origin !== "https://accounts.google.com" ||
          destination.pathname !== "/o/oauth2/v2/auth"
        )
          throw fail();
      } else {
        destination = new URL(config.authorization_endpoint);
        destination.search = new URLSearchParams({
          response_type: "code",
          client_id: config.client_id,
          redirect_uri: config.redirect_uri,
          scope: "openid email profile",
          state,
          nonce,
          code_challenge: challenge,
          code_challenge_method: "S256",
        }).toString();
      }
      (options.navigate ?? ((url: string) => window.location.assign(url)))(
        destination.href,
      );
    } catch (error) {
      sessionStorage.removeItem(options.storageKey);
      throw error;
    }
  }
  async function complete(config?: SsoConfig): Promise<string | null> {
    const url = new URL(window.location.href),
      code = url.searchParams.get("code"),
      error = url.searchParams.get("error");
    if (!code && !error) {
      if (config?.session_restore === true) {
        const response = await fetch(options.endpoint() + "/session", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          referrerPolicy: "no-referrer",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ portal: options.portal }),
        });
        if (response.status === 401) return null;
        if (!response.ok)
          throw new Error("Your session could not be restored.");
        const result = await response.json();
        const pattern =
          options.portal === "operator"
            ? /^svx_session_[A-Za-z0-9_-]{43}$/
            : /^svx_(?:email_)?session_[A-Za-z0-9_-]{43}$/;
        if (
          typeof result.token !== "string" ||
          !pattern.test(result.token) ||
          !Number.isFinite(result.expires_at) ||
          result.expires_at * 1000 <= Date.now()
        )
          throw fail();
        return result.token;
      }
      const role = options.portal === "operator" ? "operator" : "admin";
      return config?.development === true &&
        config.configured === false &&
        url.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
        url.searchParams.get("local_auth") !== "manual" &&
        typeof config.local_credential === "string" &&
        new RegExp("^fixture-studio-" + role + "-[A-Za-z0-9_-]{40}$").test(
          config.local_credential,
        )
        ? config.local_credential
        : null;
    }
    const raw = sessionStorage.getItem(options.storageKey);
    sessionStorage.removeItem(options.storageKey);
    window.history.replaceState(null, "", url.pathname);
    if (error || !raw) throw new Error("SSO sign-in did not complete.");
    let pending;
    try {
      pending = JSON.parse(raw);
    } catch {
      throw fail();
    }
    if (
      !pending ||
      typeof pending.state !== "string" ||
      pending.state !== url.searchParams.get("state") ||
      !Number.isFinite(pending.created) ||
      pending.created > Date.now() ||
      Date.now() - pending.created > 600000 ||
      typeof pending.verifier !== "string" ||
      !/^[A-Za-z0-9._~-]{43,128}$/.test(pending.verifier) ||
      typeof pending.nonce !== "string" ||
      pending.nonce.length < 32 ||
      (pending.server && pending.portal !== options.portal)
    )
      throw new Error("SSO state expired or did not match.");
    const response = await fetch(options.endpoint() + "/exchange", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code,
        verifier: pending.verifier,
        nonce: pending.nonce,
        ...(pending.server
          ? { state: pending.state, portal: pending.portal }
          : {}),
      }),
    });
    if (!response.ok) throw fail();
    const result = await response.json();
    if (
      typeof result.token !== "string" ||
      !result.token ||
      (pending.server && !/^svx_session_[A-Za-z0-9_-]{43}$/.test(result.token))
    )
      throw fail();
    return result.token;
  }
  return { configuration, begin, complete };
}
export const ssoEndpoint = () =>
  process.env.NEXT_PUBLIC_SERVINEXA_SINGLE_HOST === "true"
    ? (process.env.NEXT_PUBLIC_SERVINEXA_OPERATOR_BASE_PATH ?? "") +
      "/servinexa-api/control/api/auth"
    : (process.env.NEXT_PUBLIC_API_BASE || "/backend").replace(/\/$/, "") +
      "/admin/api/auth";
const customer = createSsoClient({
  endpoint: ssoEndpoint,
  storageKey: "signal-sso",
  portal: "customer",
});
export const ssoConfiguration = customer.configuration;
export const beginSso = customer.begin;
export const completeSso = customer.complete;

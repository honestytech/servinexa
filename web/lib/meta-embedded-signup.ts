import type { MetaSignupLaunch } from "@servinexa/api-client";

interface MetaSdk {
  init(options: {
    appId: string;
    version: string;
    xfbml: false;
    cookie: false;
  }): void;
  login(
    callback: (response: {
      authResponse?: { code?: string; state?: string };
    }) => void,
    options: Record<string, unknown>,
  ): void;
}
declare global {
  interface Window {
    FB?: MetaSdk;
  }
}
let loading: Promise<MetaSdk> | undefined;

export function trustedMetaSignupEvent(event: MessageEvent): boolean {
  if (
    !["https://www.facebook.com", "https://web.facebook.com"].includes(
      event.origin,
    ) ||
    !event.source ||
    event.source === window
  )
    return false;
  try {
    const data: unknown =
      typeof event.data === "string" ? JSON.parse(event.data) : event.data;
    return (
      !!data &&
      typeof data === "object" &&
      "type" in data &&
      data.type === "WA_EMBEDDED_SIGNUP" &&
      "event" in data &&
      data.event === "FINISH"
    );
  } catch {
    return false;
  }
}

/** Loaded only after a customer explicitly prepares onboarding. */
export function prepareMetaSdk(): Promise<MetaSdk> {
  if (window.FB) return Promise.resolve(window.FB);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const timer = window.setTimeout(() => {
      script.remove();
      loading = undefined;
      reject(new Error("META_SDK_UNAVAILABLE"));
    }, 15000);
    script.src = "https://connect.facebook.net/en_US/sdk.js";
    script.async = true;
    script.referrerPolicy = "no-referrer";
    script.onload = () => {
      window.clearTimeout(timer);
      if (window.FB) resolve(window.FB);
      else {
        loading = undefined;
        reject(new Error("META_SDK_UNAVAILABLE"));
      }
    };
    script.onerror = () => {
      window.clearTimeout(timer);
      script.remove();
      loading = undefined;
      reject(new Error("META_SDK_UNAVAILABLE"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export function launchMetaSignup(
  launch: MetaSignupLaunch,
  callback: (code: string | null) => void,
) {
  if (
    !window.FB ||
    launch.embeddedSignupVersion !== "v4" ||
    launch.expiresAt * 1000 <= Date.now()
  ) {
    callback(null);
    return;
  }
  try {
    window.FB.init({
      appId: launch.appId,
      version: launch.graphVersion,
      xfbml: false,
      cookie: false,
    });
    window.FB.login(
      (response) => {
        const auth = response.authResponse;
        // The SDK owns the popup callback; message events never supply a code/state.
        callback(
          auth &&
            (!auth.state || auth.state === launch.state) &&
            typeof auth.code === "string" &&
            /^[\x21-\x7e]{1,8192}$/.test(auth.code)
            ? auth.code
            : null,
        );
      },
      {
        config_id: launch.configurationId,
        response_type: "code",
        override_default_response_type: true,
        state: launch.state,
        extras: { version: "v4", sessionInfoVersion: "3" },
      },
    );
  } catch {
    callback(null);
  }
}

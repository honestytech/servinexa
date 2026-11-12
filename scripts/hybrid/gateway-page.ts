export function gatewayHtml(locale: "en" | "fr") {
  return `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Servinexa WebChat</title><link rel="stylesheet" href="/gateway.css"><script defer src="/gateway.js"></script></head>
<body><header><span>Servinexa WebChat</span><nav aria-label="Language"><button type="button" id="english" lang="en">English</button><button type="button" id="french" lang="fr">Français</button></nav></header>
<main><h1 id="title">WebChat</h1><p id="privacy"></p><p id="status" role="status"></p><section id="conversation" aria-labelledby="message"><h2 id="message" tabindex="-1"></h2><div id="controls"></div></section><footer><button type="button" id="refresh"></button><button type="button" id="restart"></button></footer></main>
</body></html>`;
}
export const gatewayCss = `
:root{font:100%/1.6 system-ui,sans-serif;color:#142638;background:#f4f7fb;color-scheme:light}
*{box-sizing:border-box}body{margin:0}header,main{max-width:48rem;margin:auto;padding:1rem}
header,nav,footer{display:flex;flex-wrap:wrap;gap:.75rem;align-items:center}header{justify-content:space-between}
main{padding-bottom:3rem}h1{font-size:clamp(1.7rem,5vw,2.4rem)}h2{font-size:1.3rem;white-space:pre-wrap;overflow-wrap:anywhere}
section{padding:1.25rem;background:#fff;border:1px solid #9cadbd;border-radius:.75rem}
button,input,select{font:inherit;min-height:44px;max-width:100%;border:1px solid #516579;border-radius:.4rem;padding:.5rem .85rem}
button{cursor:pointer;background:#fff;color:#142638}button.primary{color:#fff;background:#174b81;border-color:#174b81}
button:disabled{opacity:.65;cursor:wait}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid #a74800;outline-offset:3px}
label,input,select{display:block;width:100%}form,fieldset{display:grid;gap:.75rem}fieldset{border:0;padding:0}
#controls{display:grid;gap:.75rem}#status{min-height:1.6em;overflow-wrap:anywhere}#privacy{color:#394e62}
footer{margin-top:1rem}dt{font-weight:700}dd{margin:0 0 .75rem;overflow-wrap:anywhere}
@media(prefers-reduced-motion:no-preference){button{transition:background .1s}}`;

export const gatewayJavascript = `
"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const messages = {
    en: { title:"Customer WebChat", privacy:"Your service runs in the customer Runtime. A fresh phone verification is required before each confirmed action.",
      start:"Start conversation", wait:"Please wait…", unavailable:"The operation was refused. Refresh the status before trying again; an uncertain action must not be repeated.",
      refresh:"Refresh status", restart:"New conversation", input:"Your answer", send:"Continue", confirm:"Confirm action", decline:"Decline",
      phone:"Your phone number", code:"Verification code", verify:"Verify code", sendCode:"Send verification code", resend:"Resend code", cancel:"Cancel verification",
      execute:"Execute verified action", finished:"Conversation complete", unknown:"The outcome is uncertain. Contact the service operator for reconciliation. Do not repeat this action.",
      cancelled:"Verification cancelled. Start a new conversation if needed.", invalidCode:"Verification was not accepted. Check the number or code and try again.",
      unavailablePhone:"Phone verification is temporarily unavailable. Try again later.", limited:"Too many verification attempts. Wait for verification to expire before trying again.", expired:"Verification expired. Start a fresh phone verification.",
      ready:"Phone verified. Execute this action before the verification expires.", disconnected:"Session unavailable. Reload this page to start again.", language:"Language" },
    fr: { title:"Conversation client", privacy:"Votre service s’exécute dans le Runtime du client. Une nouvelle vérification du téléphone est requise avant chaque action confirmée.",
      start:"Démarrer la conversation", wait:"Veuillez patienter…", unavailable:"L’opération a été refusée. Actualisez son état avant de réessayer ; ne répétez pas une action dont le résultat est incertain.",
      refresh:"Actualiser l’état", restart:"Nouvelle conversation", input:"Votre réponse", send:"Continuer", confirm:"Confirmer l’action", decline:"Refuser",
      phone:"Votre numéro de téléphone", code:"Code de vérification", verify:"Vérifier le code", sendCode:"Envoyer le code de vérification", resend:"Renvoyer le code", cancel:"Annuler la vérification",
      execute:"Exécuter l’action vérifiée", finished:"Conversation terminée", unknown:"Le résultat est incertain. Contactez l’opérateur du service pour le rapprochement. Ne répétez pas cette action.",
      cancelled:"Vérification annulée. Démarrez une nouvelle conversation si nécessaire.", invalidCode:"La vérification n’a pas été acceptée. Vérifiez le numéro ou le code, puis réessayez.",
      unavailablePhone:"La vérification du téléphone est temporairement indisponible. Réessayez plus tard.", limited:"Trop de tentatives de vérification. Attendez l’expiration de la vérification avant de réessayer.", expired:"La vérification a expiré. Démarrez une nouvelle vérification du téléphone.",
      ready:"Téléphone vérifié. Exécutez cette action avant l’expiration de la vérification.", disconnected:"Session indisponible. Rechargez cette page pour recommencer.", language:"Langue" }
  };
  let locale = document.documentElement.lang === "fr" ? "fr" : "en", csrf, sequence = 0, view = null, started = false, recoveryRequired = false, busy = false;
  const t = (key) => messages[locale][key];
  const node = (tag, text) => { const element = document.createElement(tag); if (text !== undefined) element.textContent = text; return element; };
  const button = (label, action, primary = false) => {
    const control = node("button", label); control.type = "button"; control.disabled = busy || !csrf; if (primary) control.className = "primary";
    control.addEventListener("click", action); $("controls").append(control); return control;
  };
  const form = (label, action, options = {}) => {
    const element = node("form"), input = node("input"), caption = node("label", label), submit = node("button", options.submit || t("send"));
    input.id = "answer"; input.name = "answer"; input.required = true; input.maxLength = options.maxLength || 4096;
    input.disabled = busy; caption.htmlFor = input.id; input.autocomplete = options.autocomplete || "off"; input.inputMode = options.inputMode || "text";
    submit.type = "submit"; submit.className = "primary"; submit.disabled = busy;
    element.append(caption, input, submit);
    element.addEventListener("submit", (event) => { event.preventDefault(); const value = input.value; input.value = ""; action(value); });
    $("controls").append(element);
  };
  function render(focus = false) {
    document.documentElement.lang = locale; document.title = t("title"); $("title").textContent = t("title");
    $("privacy").textContent = t("privacy"); $("refresh").textContent = t("refresh"); $("restart").textContent = t("restart");
    document.querySelector("nav").setAttribute("aria-label", t("language"));
    $("english").setAttribute("aria-pressed", String(locale === "en")); $("french").setAttribute("aria-pressed", String(locale === "fr"));
    $("refresh").disabled = busy || (!started && !recoveryRequired); $("restart").disabled = busy || !csrf;
    $("controls").replaceChildren();
    $("message").textContent = view?.interaction?.message || (started ? t("finished") : t("start"));
    if (!started) button(t("start"), () => operate("open", {}), true);
    else if (recoveryRequired) $("controls").append(node("p", t("unavailable")));
    else if (view?.invocationStatus === "unknown") $("controls").append(node("p", t("unknown")));
    else if (view?.phone?.step === "phone") form(t("phone"), value => operate("phone", {value}), {submit:t("sendCode"), autocomplete:"tel", inputMode:"tel", maxLength:64});
    else if (view?.phone?.step === "code") {
      form(t("code"), value => operate("phone", {value}), {submit:t("verify"), autocomplete:"one-time-code", inputMode:"numeric", maxLength:16});
      button(t("resend"), () => operate("phone", {value:"resend"}));
      button(t("cancel"), () => operate("phone", {value:"0"}));
    } else if (view?.phone?.step === "cancelled") $("controls").append(node("p", t("cancelled")));
    else if (view?.permissionReady) {
      $("controls").append(node("p", t("ready"))); button(t("execute"), () => operate("execute", {}), true);
    } else if (view?.interaction?.type === "menu") {
      for (const choice of view.interaction.choices || []) {
        const control = button(choice.label, () => operate("input", {event:{type:"selection", choice_id:choice.id}})); control.disabled = busy || !choice.enabled;
      }
    } else if (view?.interaction?.type === "collect") form(t("input"), value => operate("input", {event:{type:"value", value}}));
    else if (view?.pending) {
      button(t("confirm"), () => operate("confirm", {confirmed:true}), true);
      button(t("decline"), () => operate("input", {event:{type:"confirmation", confirmed:false}}));
    }
    if (view?.interaction?.data) {
      const details = node("dl"); for (const [key, value] of Object.entries(view.interaction.data)) details.append(node("dt", key), node("dd", String(value)));
      $("controls").append(details);
    }
    if (view?.phone?.error) $("status").textContent = t({invalid:"invalidCode",unavailable:"unavailablePhone",limited:"limited",expired:"expired"}[view.phone.error] || "unavailablePhone");
    if (focus) $("message").focus();
  }
  async function session() {
    const response = await fetch("/session", {credentials:"same-origin", cache:"no-store"});
    if (!response.ok) throw new Error("session");
    const result = await response.json(); csrf = result.csrfToken; sequence = result.sequence; started = result.started; recoveryRequired = result.recoveryRequired;
  }
  async function operate(operation, input) {
    if (busy || !csrf) return;
    busy = true; $("status").textContent = t("wait"); render();
    try {
      const response = await fetch("/operation", {method:"POST", credentials:"same-origin", headers:{"content-type":"application/json","x-csrf-token":csrf},
        body:JSON.stringify({sequence:sequence + 1, operation, input})});
      const result = await response.json(); if (Number.isSafeInteger(result.sequence)) sequence = result.sequence;
      if (!response.ok) throw new Error("refused");
      view = result.view; started = true; recoveryRequired = false; $("status").textContent = "";
    } catch { recoveryRequired = true; $("status").textContent = t("unavailable"); }
    finally { busy = false; render(true); }
  }
  $("english").addEventListener("click", () => { locale = "en"; render(); });
  $("french").addEventListener("click", () => { locale = "fr"; render(); });
  $("refresh").addEventListener("click", () => operate("status", {}));
  $("restart").addEventListener("click", async () => {
    if (busy || !csrf) return;
    busy = true; render();
    try {
      const response = await fetch("/session", {method:"DELETE", credentials:"same-origin", headers:{"x-csrf-token":csrf}});
      if (!response.ok) throw new Error("refused");
      view = null; started = false; await session(); $("status").textContent = "";
    } catch { $("status").textContent = t("unavailable"); }
    finally { busy = false; render(true); }
  });
  render(); session().then(() => started ? operate("status", {}) : render()).catch(() => { $("status").textContent = t("disconnected"); });
})();
`;

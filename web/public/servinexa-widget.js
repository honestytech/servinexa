(() => {
  "use strict";
  const script = document.currentScript;
  const binding = script?.dataset.binding;
  if (!binding || !/^[a-f0-9]{32}$/.test(binding) || !script.src) return;
  const source = new URL(script.src);
  if (
    source.protocol !== "https:" ||
    document.querySelector(`[data-servinexa-chat="${binding}"]`)
  )
    return;
  const api = new URL(
    "/servinexa-public/" + binding + "/conversations",
    source.origin,
  ).href;
  const host = document.createElement("div");
  host.dataset.servinexaChat = binding;
  const shadow = host.attachShadow({ mode: "open" });
  const words = {
    en: {
      open: "Chat with us",
      close: "Close chat",
      title: "How can we help?",
      intro: "Get answers and complete your request, right here.",
      start: "Start a conversation",
      send: "Send",
      input: "Your message",
      language: "Language",
      privacy: "Privacy notice",
      expired: "This conversation has expired. Start a new one.",
      error: "We couldn't reach the service. Retry your last request.",
      unavailable:
        "This chat is not available right now. Please contact the company directly.",
      quota: "The service is busy. Please try again shortly.",
      retry: "Retry request",
      invalid: "Please check your answer and try again.",
      complete: "Conversation complete",
      again: "Start a new conversation",
      safety:
        "Chat expires after 30 minutes. Never send passwords or payment details.",
      pending: "Sending...",
      powered: "Powered by Servinexa",
    },
    fr: {
      open: "Discuter avec nous",
      close: "Fermer la discussion",
      title: "Comment vous aider ?",
      intro: "Obtenez des réponses et effectuez votre demande ici.",
      start: "Démarrer une discussion",
      send: "Envoyer",
      input: "Votre message",
      language: "Langue",
      privacy: "Confidentialité",
      expired: "Cette discussion a expiré. Démarrez-en une nouvelle.",
      error: "Le service est injoignable. Réessayez votre dernière demande.",
      unavailable:
        "Cette discussion est indisponible. Contactez directement l'entreprise.",
      quota: "Le service est occupé. Réessayez dans quelques instants.",
      retry: "Réessayer la demande",
      invalid: "Vérifiez votre réponse et réessayez.",
      complete: "Discussion terminée",
      again: "Nouvelle discussion",
      safety:
        "La discussion expire après 30 minutes. N'envoyez jamais de mots de passe ni de données de paiement.",
      pending: "Envoi...",
      powered: "Propulsé par Servinexa",
    },
  };
  let language = script.dataset.language === "fr" ? "fr" : "en",
    nonce,
    token,
    view,
    pending,
    busy = false,
    history = [],
    privacy;
  const random = (size) =>
    Array.from(crypto.getRandomValues(new Uint8Array(size)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  nonce = random(32);
  const style = document.createElement("link");
  style.rel = "stylesheet";
  style.href = new URL("/servinexa-widget.css", source.origin).href;
  const element = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const button = (text, action, className = "primary") => {
    const node = element("button", text, className);
    node.type = "button";
    node.onclick = action;
    return node;
  };
  const launcher = button(
    "",
    () => {
      panel.hidden = !panel.hidden;
      launcher.setAttribute("aria-expanded", String(!panel.hidden));
      if (!panel.hidden) close.focus();
    },
    "launcher",
  );
  const panel = element("section", undefined, "panel");
  panel.id = "servinexa-chat-" + binding;
  launcher.setAttribute("aria-controls", panel.id);
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "false");
  const header = element("header", undefined, "header"),
    mark = element("span", "S", "mark"),
    heading = element("div", undefined, "heading"),
    title = element("strong", "Servinexa"),
    subtitle = element("span", "", "sub");
  const close = button(
    "×",
    () => {
      panel.hidden = true;
      launcher.setAttribute("aria-expanded", "false");
      launcher.focus();
    },
    "close",
  );
  heading.append(title, subtitle);
  header.append(mark, heading, close);
  const body = element("div", undefined, "body"),
    content = element("div"),
    status = element("div");
  content.setAttribute("role", "log");
  content.setAttribute("aria-live", "polite");
  content.setAttribute("aria-relevant", "additions text");
  status.setAttribute("role", "status");
  body.append(content, status);
  const composer = element("form", undefined, "composer"),
    input = element("textarea"),
    send = element("button", "", "primary");
  input.rows = 1;
  input.maxLength = 2048;
  send.type = "submit";
  composer.append(input, send);
  composer.onsubmit = (event) => {
    event.preventDefault();
    if (view && !busy && !pending && input.value.trim())
      transmit({ type: "text", text: input.value }, input.value);
  };
  const footer = element("footer", undefined, "footer");
  panel.append(header, body, composer, footer);
  shadow.append(style, launcher, panel);
  document.body.append(host);
  shadow.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      event.preventDefault();
      close.click();
    }
  });
  function chrome() {
    const t = words[language];
    host.lang = language;
    launcher.textContent = "◌  " + t.open;
    launcher.setAttribute("aria-label", t.open);
    launcher.setAttribute("aria-expanded", String(!panel.hidden));
    panel.setAttribute("aria-label", t.open);
    close.setAttribute("aria-label", t.close);
    content.setAttribute("aria-label", t.open);
    subtitle.textContent = t.powered;
    send.textContent = t.send;
    input.placeholder = t.input;
    input.setAttribute("aria-label", t.input);
    composer.hidden = view?.interaction.type !== "collect";
    footer.replaceChildren(element("p", t.safety));
    if (privacy) {
      const link = element("a", t.privacy);
      link.href = privacy;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      footer.append(link);
    } else footer.append(element("span", t.powered));
  }
  function welcome(focus = false) {
    chrome();
    content.replaceChildren();
    status.replaceChildren();
    const t = words[language],
      intro = element("div", undefined, "welcome");
    intro.append(
      element("div", "◌", "orb"),
      element("h2", t.title),
      element("p", t.intro, "muted"),
    );
    const label = element("label", undefined, "language"),
      select = element("select");
    label.append(element("span", t.language));
    select.setAttribute("aria-label", t.language);
    for (const [value, name] of [
      ["en", "English"],
      ["fr", "Français"],
    ]) {
      const option = element("option", name);
      option.value = value;
      select.append(option);
    }
    select.value = language;
    select.onchange = () => {
      language = select.value;
      welcome();
      content.querySelector("select").focus();
    };
    label.append(select);
    const start = button(t.start, () =>
      request({ body: { client_nonce: nonce, locale: language } }),
    );
    intro.append(label, start);
    content.append(intro);
    if (focus) start.focus();
  }
  function restart() {
    token = undefined;
    view = undefined;
    pending = undefined;
    history = [];
    privacy = undefined;
    title.textContent = "Servinexa";
    nonce = random(32);
    input.value = "";
    welcome(true);
  }
  function draw() {
    chrome();
    content.replaceChildren();
    status.replaceChildren();
    const t = words[language];
    for (const item of history) {
      if (item.user !== undefined)
        content.append(element("p", item.user, "bubble user"));
      const bubble = element("div", undefined, "bubble");
      bubble.append(element("span", item.view.interaction.message));
      if (item.view.interaction.data) {
        const data = element("dl", undefined, "data");
        for (const [name, value] of Object.entries(item.view.interaction.data))
          data.append(element("dt", name), element("dd", value));
        bubble.append(data);
      }
      content.append(bubble);
    }
    if (view.invalid) content.append(element("p", t.invalid, "error"));
    if (view.interaction.choices) {
      const choices = element("div", undefined, "choices");
      for (const choice of view.interaction.choices) {
        const node = button(
          choice.label,
          () =>
            transmit({ type: "selection", choice_id: choice.id }, choice.label),
          "choice",
        );
        node.disabled = !choice.enabled || busy;
        choices.append(node);
      }
      content.append(choices);
    }
    if (view.interaction.type === "end") {
      content.append(
        element("p", "✓ " + t.complete, "complete"),
        button(t.again, restart),
      );
    }
    input.disabled = busy;
    send.disabled = busy || !!pending;
    body.scrollTop = body.scrollHeight;
  }
  function transmit(value, user) {
    if (busy || pending || !view) return;
    request({
      path: "/" + view.id + "/messages",
      body: {
        message_id: random(16),
        sequence: view.sequence + 1,
        input: value,
      },
      user,
    });
  }
  async function request(operation) {
    if (busy) return;
    busy = true;
    content.setAttribute("aria-busy", "true");
    pending = operation;
    status.replaceChildren(element("p", words[language].pending, "muted"));
    shadow.querySelectorAll("button,select,textarea").forEach((node) => {
      if (node !== close && node !== launcher) node.disabled = true;
    });
    const controller = new AbortController(),
      timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(api + (operation.path || ""), {
        method: "POST",
        mode: "cors",
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        body: JSON.stringify(operation.body),
        signal: controller.signal,
      });
      if (!response.ok)
        throw Object.assign(new Error("Chat request failed"), {
          status: response.status,
        });
      const result = await response.json();
      if (result.token) {
        token = result.token;
        title.textContent = result.title;
        const target = new URL(result.privacy_url);
        if (
          target.protocol === "https:" &&
          !target.username &&
          !target.password
        )
          privacy = target.href;
      }
      view = result.view || result;
      history.push({
        view,
        ...(operation.user === undefined ? {} : { user: operation.user }),
      });
      input.value = "";
      pending = undefined;
      busy = false;
      draw();
      if (view.interaction.type === "collect") input.focus();
      else (content.querySelector("button:not(:disabled)") || close).focus();
    } catch (error) {
      busy = false;
      const t = words[language],
        terminal = [401, 403, 404, 409, 410].includes(error.status);
      const box = element("div", undefined, "error");
      box.append(
        element(
          "div",
          error.status === 410
            ? t.expired
            : terminal
              ? t.unavailable
              : error.status === 429
                ? t.quota
                : t.error,
        ),
      );
      if (!terminal)
        box.append(button(t.retry, () => request(pending), "primary retry"));
      else box.append(button(t.again, restart));
      status.replaceChildren(box);
      box.querySelector("button")?.focus();
      body.scrollTop = body.scrollHeight;
    } finally {
      content.removeAttribute("aria-busy");
      clearTimeout(timeout);
    }
  }
  welcome();
})();

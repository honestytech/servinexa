import { expect, it } from "vitest";
import { renderWhatsApp } from "./application/channels.js";
import type { ChannelConversation } from "@servinexa/contracts";

const view: ChannelConversation = {
  id: "a".repeat(32),
  binding_id: "b".repeat(32),
  version_id: "c".repeat(32),
  fingerprint: "f".repeat(64),
  sequence: 0,
  invalid: false,
  expires_at: 1800000000,
  mode: "mock",
  interaction: {
    type: "menu",
    locale: "fr",
    message: "Choisissez",
    choices: [
      { id: "yes", label: "Oui", enabled: true },
      { id: "no", label: "Non", enabled: false },
    ],
  },
};
it("uses bounded interactive replies or numbered text fallback, without enabling disabled choices", () => {
  expect(renderWhatsApp(view)).toEqual({
    type: "interactive",
    text: "Choisissez",
    replies: [{ id: "yes", title: "Oui" }],
  });
  const fallback = renderWhatsApp({
    ...view,
    interaction: {
      ...view.interaction,
      choices: Array.from({ length: 5 }, (_, index) => ({
        id: "choice" + index,
        label: "Choix " + index,
        enabled: index !== 1,
      })),
    },
  });
  expect(fallback.type).toBe("text");
  expect("text" in fallback && fallback.text).toContain(
    "2. Choix 1 (indisponible)",
  );
});
it("renders localized confirmations and rejects oversized messages even when interactive buttons fit", () => {
  expect(
    renderWhatsApp({
      ...view,
      interaction: { type: "confirmation", locale: "fr", message: "Confirmez" },
    }),
  ).toMatchObject({
    type: "interactive",
    replies: [
      { id: "confirm", title: "Confirmer" },
      { id: "decline", title: "Refuser" },
    ],
  });
  expect(() =>
    renderWhatsApp({
      ...view,
      interaction: { ...view.interaction, message: "x".repeat(4097) },
    }),
  ).toThrow();
});
it("keeps unavailable prices visible and reserves 0/00 in navigation text", () => {
  const result = renderWhatsApp({
    ...view,
    interaction: {
      ...view.interaction,
      choices: [
        { id: "1", label: "Hebdomadaire (2.0 USD)", enabled: false },
        { id: "2", label: "Mensuel (6.0 USD)", enabled: false },
        { id: "0", label: "Retour", enabled: true },
        { id: "00", label: "Menu principal", enabled: true },
      ],
    },
  });
  expect(result).toEqual({
    type: "text",
    text: "Choisissez\n1. Hebdomadaire (2.0 USD) (indisponible)\n2. Mensuel (6.0 USD) (indisponible)\n0. Retour\n00. Menu principal",
  });
});

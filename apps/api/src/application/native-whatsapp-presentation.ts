import type { ChannelConversation, ChannelInput } from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";

export function nativeWhatsAppInput(
  view: ChannelConversation | undefined,
  text: string,
  confirmation: (view: ChannelConversation) => string,
): ChannelInput | undefined {
  if (!view) return undefined;
  const body = text.trim();
  if (view.interaction.type === "menu") {
    const choices = view.interaction.choices ?? [];
    const selected =
      choices.find((choice) => choice.navigation && choice.id === body) ??
      (/^[1-9][0-9]*$/.test(body) ? choices[Number(body) - 1] : undefined);
    let invalid = "invalid_input";
    for (
      let index = 0;
      choices.some((choice) => choice.id === invalid);
      index++
    )
      invalid = "invalid_input_" + index;
    return {
      type: "selection",
      choice_id: selected?.enabled ? selected.id : invalid,
    };
  }
  if (view.interaction.type === "confirmation") {
    if (body === confirmation(view))
      return { type: "confirmation", confirmed: true };
    if (["CANCEL", "ANNULER", "0"].includes(body))
      return { type: "confirmation", confirmed: false };
    return { type: "selection", choice_id: "invalid_input" };
  }
  return { type: "text", text };
}

export function nativeWhatsAppText(
  view: ChannelConversation,
  locale: "en" | "fr",
  confirmation: (view: ChannelConversation) => string,
): string {
  let text =
    (view.invalid
      ? locale === "fr"
        ? "Saisie invalide.\n"
        : "Invalid input.\n"
      : "") + view.interaction.message;
  if (view.interaction.type === "end" && view.interaction.data)
    text +=
      "\n" +
      Object.entries(view.interaction.data)
        .map(([name, value]) => name + ": " + value)
        .join("\n");
  if (view.interaction.type === "confirmation")
    text +=
      "\n" + confirmation(view) + (locale === "fr" ? "\nANNULER" : "\nCANCEL");
  else if (view.interaction.choices)
    text +=
      "\n" +
      view.interaction.choices
        .map((choice, index) =>
          choice.enabled ? `${index + 1}. ${choice.label}` : undefined,
        )
        .filter(Boolean)
        .join("\n");
  if (Array.from(text).length > 4096)
    throw new ControlRejected(422, "CHANNEL_RENDER_LIMIT");
  return text;
}

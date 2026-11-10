import { frenchMessages } from "./messages-fr";

export type Language = "en" | "fr";
export const languageTag = (language: Language) =>
  language === "fr" ? "fr-CD" : "en-US";
export const languagePreference = "servinexa-language";
export const legacyLanguagePreference = "signal-studio-language";

const patterns = Object.entries(frenchMessages)
  .filter(([source]) => /\{\d+\}/.test(source))
  .map(([source, translation]) => {
    const indices: string[] = [];
    const expression = source
      .split(/(\{\d+\})/)
      .map((part) => {
        const match = part.match(/^\{(\d+)\}$/);
        if (match) {
          indices.push(match[1]);
          return "([\\s\\S]+?)";
        }
        return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      })
      .join("");
    return {
      expression: new RegExp(`^${expression}$`),
      indices,
      translation,
      length: source.length,
    };
  })
  .sort((a, b) => b.length - a.length);

// UI-owned sources only; interpolated customer values are never recursively translated.
export function translate(
  source: string,
  language: Language,
  values: Record<string, unknown> = {},
): string {
  let text = source;
  let parameters = values;
  if (language === "fr") {
    const trimmed = source.trim();
    if (Object.hasOwn(frenchMessages, source)) text = frenchMessages[source];
    else if (Object.hasOwn(frenchMessages, trimmed)) {
      text =
        source.slice(0, source.indexOf(trimmed)) +
        frenchMessages[trimmed] +
        source.slice(source.indexOf(trimmed) + trimmed.length);
    } else {
      for (const pattern of patterns) {
        const match = source.match(pattern.expression);
        if (!match) continue;
        parameters = { ...values };
        pattern.indices.forEach((index, position) => {
          parameters[index] = match[position + 1];
        });
        text = pattern.translation;
        break;
      }
    }
  }
  return text.replace(/\{(\d+)\}/g, (placeholder, key: string) =>
    Object.hasOwn(parameters, key) ? String(parameters[key]) : placeholder,
  );
}

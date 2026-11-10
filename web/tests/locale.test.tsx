import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { render } from "./render";
import { useLocale } from "../lib/i18n";
import { translate, languagePreference } from "../lib/locale";
import { frenchMessages } from "../lib/messages-fr";
import LanguageSwitcher from "../components/language-switcher";
import { StatusBadge } from "../components/ui";
import { TemplateText } from "../components/template-text";
import JsonEditor from "../components/json-editor";

function LocalizedExample() {
  const { t, number, date } = useLocale();
  return <><LanguageSwitcher /><StatusBadge status="draft" /><p>{t("Invalid JSON.")}</p>
    <output>{number(12345)}</output><time>{date(1700000000, true)}</time>
    <input aria-label={t("Friendly name")} defaultValue="Cancel" />
    <TemplateText text="Save draft {price}" variables={{ price: "Cancel" }} />
    <JsonEditor label={t("Complete proposed menu JSON")} value={{}} onChange={() => {}} />
  </>;
}

describe("English/French localization", () => {
  it.each(["cookie", "storage"])("migrates a legacy French %s preference without resetting the language", async (source) => {
    if (source === "cookie") document.cookie = "signal-studio-language=fr; Path=/";
    else window.localStorage.setItem("signal-studio-language", "fr");
    render(<LocalizedExample />);
    await waitFor(() => expect(document.documentElement).toHaveAttribute("lang", "fr"));
    expect(window.localStorage.getItem(languagePreference)).toBe("fr");
    expect(document.cookie).toContain(`${languagePreference}=fr`);
    fireEvent.click(screen.getByRole("button", { name: "English — Switch interface to English" }));
    expect(window.localStorage.getItem(languagePreference)).toBe("en");
  });
  it("prefers an existing neutral preference over an obsolete legacy cookie", async () => {
    document.cookie = "signal-studio-language=fr; Path=/";
    window.localStorage.setItem(languagePreference, "en");
    render(<LocalizedExample />);
    await waitFor(() => expect(document.cookie).toContain(`${languagePreference}=en`));
    expect(document.documentElement).toHaveAttribute("lang", "en");
  });
  it("uses decorative flag-only controls with named language actions and selected state", () => {
    render(<LanguageSwitcher />);
    const english = screen.getByRole("button", { name: "English — Switch interface to English" });
    const french = screen.getByRole("button", { name: "Français — Passer l’interface en français" });
    for (const button of [english, french]) {
      expect(button.textContent).toBe("");
      expect(button.querySelector(".language-flag")).toHaveAttribute("aria-hidden", "true");
      expect(button.querySelector(".action-button-label")).toBeNull();
    }
    expect(english).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(french);
    expect(french).toHaveAttribute("aria-pressed", "true");
    expect(english).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(english);
    expect(english).toHaveAttribute("aria-pressed", "true");
  });
  it("preserves interpolated resource names and braces without translating customer values", () => {
    expect(translate("Remove {0} from {1}", "fr", { 0: "Save draft", 1: "Cancel" })).toBe("Retirer Save draft de Cancel");
    expect(translate("  Save draft  ", "fr")).toBe("  Enregistrer le brouillon  ");
    expect(translate("Variable {price}", "fr")).toBe("Variable {price}");
    expect(translate("Save draft", "en")).toBe("Save draft");
  });
  it("translates generated validation messages while preserving IDs", () => {
    expect(translate("menu_123: enabled choices need an existing target.", "fr")).toBe("menu_123 : les choix activés nécessitent une cible existante.");
    expect(translate("Unknown variable: customer_field", "fr")).toBe("Variable inconnue : customer_field");
  });
  it("keeps all French catalog placeholders aligned with their source", () => {
    for (const [source, translation] of Object.entries(frenchMessages)) {
      expect(translation.trim(), source).not.toBe("");
      expect([...translation.matchAll(/\{\d+\}/g)].map(match => match[0]).sort(), source)
        .toEqual([...source.matchAll(/\{\d+\}/g)].map(match => match[0]).sort());
    }
  });
  it("covers source-owned messages referenced by both portals", () => {
    for (const directory of ["components", "../admin-web/components", "../admin-web/app"]) {
      for (const file of readdirSync(path.resolve(directory)).filter(file => file.endsWith(".tsx"))) {
        const source = ts.createSourceFile(file, readFileSync(path.resolve(directory, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
        function visit(node: ts.Node) {
          if (ts.isCallExpression(node) && ["ui", "t"].includes(node.expression.getText(source)) && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
            const message = node.arguments[0].text;
            expect(Object.hasOwn(frenchMessages, message) || Object.hasOwn(frenchMessages, message.trim()), `${directory}/${file}: ${message}`).toBe(true);
          }
          ts.forEachChild(node, visit);
        }
        visit(source);
      }
    }
  });
  it("switches visible messages, formatting and badges without losing edits or translating menu text", async () => {
    render(<LocalizedExample />);
    fireEvent.change(screen.getByRole("textbox", { name: "Friendly name" }), { target: { value: "My edited menu" } });
    fireEvent.click(screen.getByRole("button", { name: "Français — Passer l’interface en français" }));
    await waitFor(() => expect(document.documentElement).toHaveAttribute("lang", "fr"));
    expect(screen.getByText("brouillon")).toBeInTheDocument();
    expect(screen.getByText("JSON invalide.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Nom lisible" })).toHaveValue("My edited menu");
    expect(screen.getByText("Save draft")).toBeInTheDocument();
    expect(screen.getByText("Cancel")).toBeInTheDocument();
    expect(screen.getByRole("status").textContent).toBe(new Intl.NumberFormat("fr-CD").format(12345));
    expect(document.querySelector("time")).toHaveTextContent(new Date(1700000000 * 1000).toLocaleDateString("fr-CD"));
    expect(document.cookie).toContain(`${languagePreference}=fr`);
  });
  it("restores the shared cookie preference on another portal mount", async () => {
    document.cookie = `${languagePreference}=fr; Path=/`;
    render(<LocalizedExample />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Français — Passer l’interface en français" })).toHaveAttribute("aria-pressed", "true"));
    expect(screen.getByText("JSON invalide.")).toBeInTheDocument();
  });
  it("updates JSON validation in the selected language without clearing invalid working text", () => {
    render(<LocalizedExample />);
    fireEvent.change(screen.getByRole("textbox", { name: "Complete proposed menu JSON" }), { target: { value: "{invalid" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Invalid JSON. Check braces, quotes and commas.");
    fireEvent.click(screen.getByRole("button", { name: "Français — Passer l’interface en français" }));
    expect(screen.getByRole("alert")).toHaveTextContent("JSON invalide. Vérifiez les accolades, guillemets et virgules.");
    expect(screen.getByRole("textbox", { name: "JSON complet du menu proposé" })).toHaveValue("{invalid");
  });
});

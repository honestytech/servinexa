import { readFileSync } from "node:fs";
import { fireEvent, waitFor } from "@testing-library/dom";
import { afterEach, describe, expect, it, vi } from "vitest";

const source = readFileSync("public/servinexa-widget.js", "utf8");
const binding = "b".repeat(32);
function mount(language = "en") {
  const script = document.createElement("script");
  script.src = "https://servinexa.example.test/servinexa-widget.js";
  script.dataset.binding = binding;
  script.dataset.language = language;
  vi.spyOn(document, "currentScript", "get").mockReturnValue(script);
  new Function(source)();
  const shadow = document.querySelector(
    `[data-servinexa-chat="${binding}"]`,
  )!.shadowRoot!;
  const button = (name: string) => {
    const node = [...shadow.querySelectorAll("button")].find(
      (item) => (item.getAttribute("aria-label") ?? item.textContent) === name,
    );
    if (!node) throw new Error("Missing widget button: " + name);
    return node;
  };
  return { shadow, button };
}
const result = (type: string, message: string, extra = {}) => ({
  id: "c".repeat(32),
  sequence: 0,
  interaction: { type, message, ...extra },
});
const opened = (view: object) => ({
  token: "synthetic-token",
  title: "Synthetic company",
  privacy_url: "https://company.example.test/privacy",
  view,
});
afterEach(() => {
  document
    .querySelectorAll("[data-servinexa-chat]")
    .forEach((node) => node.remove());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe("public website widget recovery", () => {
  it("preserves keyboard focus when switching welcome language", () => {
    const { shadow, button } = mount();
    fireEvent.click(button("Chat with us"));
    fireEvent.change(shadow.querySelector("select")!, {
      target: { value: "fr" },
    });
    expect(shadow.activeElement).toBe(shadow.querySelector("select"));
    expect(shadow.querySelector("select")).toHaveAttribute(
      "aria-label",
      "Langue",
    );
    expect(shadow.querySelector("[role=dialog]")).toHaveAccessibleName(
      "Discuter avec nous",
    );
  });
  it("retries the same nonce and then focuses the returned choice without persisting visitor credentials", async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Synthetic lost response"))
      .mockResolvedValueOnce(
        Response.json(
          opened(
            result("menu", "Choose", {
              choices: [{ id: "next", label: "Continue", enabled: true }],
            }),
          ),
        ),
      );
    vi.stubGlobal("fetch", fetch);
    const { shadow, button } = mount();
    fireEvent.click(button("Chat with us"));
    fireEvent.click(button("Start a conversation"));
    const retry = await waitFor(() => button("Retry request"));
    expect(shadow.activeElement).toBe(retry);
    fireEvent.click(retry);
    const choice = await waitFor(() => button("Continue"));
    expect(shadow.activeElement).toBe(choice);
    expect(fetch.mock.calls[0]![1].body).toBe(fetch.mock.calls[1]![1].body);
    expect(fetch.mock.calls[1]![1]).toMatchObject({
      credentials: "omit",
      redirect: "error",
    });
  });
  it("clears a terminally rejected visitor's unsent draft and restores French keyboard recovery", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(opened(result("collect", "Synthetic request"))),
      )
      .mockResolvedValueOnce(new Response("", { status: 410 }));
    vi.stubGlobal("fetch", fetch);
    const { shadow, button } = mount("fr");
    fireEvent.click(button("Discuter avec nous"));
    fireEvent.click(button("Démarrer une discussion"));
    const input = await waitFor(() => {
      expect(shadow.querySelector("form")).not.toHaveAttribute("hidden");
      return shadow.querySelector("textarea")!;
    });
    expect(shadow.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "Synthetic rejected draft" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() =>
      expect(shadow.textContent).toContain(
        "Cette discussion a expiré. Démarrez-en une nouvelle.",
      ),
    );
    fireEvent.click(button("Nouvelle discussion"));
    await waitFor(() => {
      expect(shadow.activeElement).toBe(button("Démarrer une discussion"));
    });
    expect((input as HTMLTextAreaElement).value).toBe("");
    expect(shadow.querySelector("a")).toBeNull();
    fireEvent.keyDown(shadow, { key: "Escape" });
    expect(shadow.activeElement).toBe(button("Discuter avec nous"));
  });
});

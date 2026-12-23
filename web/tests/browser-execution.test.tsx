import { expect, it } from "vitest";

it.each(["script", "handler"])(
  "does not execute in-page %s strings",
  (kind) => {
    const element = document.createElement(
      kind === "script" ? "script" : "button",
    );
    const code =
      "document.documentElement.setAttribute('data-inline-ran', 'yes')";
    if (kind === "script") element.textContent = code;
    else element.setAttribute("onclick", code);

    try {
      document.body.appendChild(element);
      if (kind === "handler") element.click();
      expect(document.documentElement.hasAttribute("data-inline-ran")).toBe(
        false,
      );
    } finally {
      element.remove();
      document.documentElement.removeAttribute("data-inline-ran");
    }
  },
);

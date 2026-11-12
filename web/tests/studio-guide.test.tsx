import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { compileOpenApi, readOpenApi } from "@servinexa/contracts";
import StudioGuide from "../components/studio-guide";
import orderStatusOpenApi from "../public/docs/examples/order-status.openapi.json";
import { render } from "./render";

it("offers a public, linked and bilingual design guide without requesting private workspace data", () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  render(<StudioGuide />);
  const contents = screen.getByRole("navigation", { name: "Guide contents" });
  const siteNavigation = screen.getByRole("navigation", {
    name: "Platform navigation",
  });
  expect(
    within(siteNavigation)
      .getAllByRole("link")
      .map((link) => link.getAttribute("href")),
  ).toEqual([
    "/use-cases",
    "/platform",
    "/channels",
    "/pricing",
    "/docs/menu-studio",
    "/faq",
  ]);
  expect(
    within(siteNavigation).getByRole("link", { name: "Studio guide" }),
  ).toHaveAttribute("aria-current", "page");
  for (const link of within(contents).getAllByRole("link")) {
    const target = document.querySelector(link.getAttribute("href")!);
    expect(target).toHaveAccessibleName(link.textContent!);
  }
  for (const link of screen.getAllByRole("link", { name: "Open Menu Studio" }))
    expect(link).toHaveAttribute("href", "/studio");
  expect(
    screen.getByText(/The ordinary phone simulator uses simulated responses/),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", {
      name: "Français — Passer l’interface en français",
    }),
  );
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
    "Guide de conception des menus",
  );
  const frenchContents = screen.getByRole("navigation", {
    name: "Sommaire du guide",
  });
  for (const link of within(frenchContents).getAllByRole("link"))
    expect(
      document.querySelector(link.getAttribute("href")!),
    ).toHaveAccessibleName(link.textContent!);
  expect(
    screen.getByText(/le simulateur ordinaire utilise des réponses simulées/i),
  ).toBeVisible();
  expect(screen.getByText(/Une version publiée est immuable/)).toBeVisible();
  expect(screen.getByText(/Ne répétez pas un paiement/)).not.toBeVisible();
  fireEvent.click(screen.getByText("Le résultat d’une action est inconnu."));
  expect(screen.getByText(/Ne répétez pas un paiement/)).toBeVisible();
  expect(fetcher).not.toHaveBeenCalled();
});

it("illustrates the real authoring screens and offers exact code copying with a safe fallback", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", {
    userAgent: navigator.userAgent,
    clipboard: { writeText },
  });
  render(<StudioGuide />);
  expect(screen.getAllByRole("img")).toHaveLength(4);
  for (const image of screen.getAllByRole("img")) {
    const link = image.closest("a");
    expect(link).toHaveAttribute("href", image.getAttribute("src"));
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  }
  const copy = screen.getByRole("button", {
    name: "Copy code: Example HTTP request",
  });
  fireEvent.click(copy);
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith(
      "curl --request GET \\\n  'https://api.example.com/orders/DEMO-1042' \\\n  --header 'Accept: application/json'",
    ),
  );
  expect(await screen.findByText("Code copied.")).toBeVisible();
  writeText.mockRejectedValueOnce(new Error("Clipboard unavailable"));
  fireEvent.click(copy);
  expect(
    await screen.findByText(
      "Copy unavailable. Select the code and copy it manually.",
    ),
  ).toBeVisible();
  fireEvent.click(screen.getByText("View the importable OpenAPI example"));
  fireEvent.click(
    screen.getByRole("button", {
      name: "Copy code: Order-status OpenAPI contract",
    }),
  );
  await waitFor(() =>
    expect(writeText).toHaveBeenLastCalledWith(
      JSON.stringify(orderStatusOpenApi, null, 2),
    ),
  );
  expect(
    screen.getByRole("link", { name: "Download the OpenAPI example (JSON)" }),
  ).toHaveAttribute("href", "/docs/examples/order-status.openapi.json");
});

it("provides an OpenAPI sample accepted by Studio with the documented input and output mappings", () => {
  const source = readOpenApi(JSON.stringify(orderStatusOpenApi));
  const result = compileOpenApi(source, source.operations[0]!);
  expect(result.capability.policy.effect).toBe("read");
  expect(result.capability.inputs.required).toContain("reference");
  expect(result.capability.outputs.required).toContain("status");
  expect(result.capability.outputs.properties.status).toMatchObject({
    type: "string",
    enum: ["pending", "shipped", "not_found"],
  });
});

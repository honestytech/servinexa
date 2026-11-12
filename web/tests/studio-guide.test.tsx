import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import StudioGuide from "../components/studio-guide";
import { render } from "./render";

it("offers a public, linked and bilingual design guide without requesting private workspace data", () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  render(<StudioGuide />);
  const contents = screen.getByRole("navigation", { name: "Guide contents" });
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

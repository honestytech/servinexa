import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PublicHome from "../components/public-home";
import Dashboard from "../components/dashboard";
import { BRAND_ROUTE } from "../components/brand-mark";
import { render } from "./render";

afterEach(() => vi.unstubAllEnvs());

describe("public Developer experience", () => {
  it("keeps section navigation separate from display preferences and account actions", () => {
    render(<PublicHome />);
    const navigation = screen.getByRole("navigation", {
      name: "Platform navigation",
    });
    expect(
      within(navigation)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "#use-cases",
      "#platform",
      "#channels",
      "#journey",
      "#deployment",
      "#billing",
      "#questions",
    ]);
    expect(within(navigation).queryByRole("button")).not.toBeInTheDocument();
    const preferences = screen.getByRole("group", {
      name: "Display preferences",
    });
    expect(
      within(preferences).getByRole("group", { name: "Interface language" }),
    ).toBeVisible();
    expect(
      within(preferences).getByRole("button", {
        name: "Dark theme",
      }),
    ).toBeVisible();
    expect(within(preferences).queryByRole("link")).not.toBeInTheDocument();
  });

  it("explains the platform, Sandbox, operator activation and billing without authenticating or requesting private data", () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    render(<PublicHome />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Turn everyday requests into connected services.",
    );
    expect(
      screen.getByRole("navigation", { name: "Platform navigation" }),
    ).toBeVisible();
    for (const link of screen.getAllByRole("link", {
      name: "Create your free Sandbox",
    }))
      expect(link).toHaveAttribute("href", "/signup");
    for (const link of screen.getAllByRole("link", { name: "Log in" }))
      expect(link).toHaveAttribute("href", "/login");
    expect(
      screen.getByText(/Production activation handled by Servinexa/),
    ).toBeVisible();
    expect(
      screen.getByText(/Turns and retries are not new conversations/),
    ).toBeVisible();
    expect(
      screen.getByText(/AI credits and channel-provider fees are separate/),
    ).toBeVisible();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("localizes the public journey and billing without changing signup destinations", () => {
    render(<PublicHome />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Transformez les demandes du quotidien en services connectés.",
    );
    expect(
      screen.getByRole("heading", { name: "Sachez ce que vous payez." }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "S’inscrire" })).toHaveAttribute(
      "href",
      "/signup",
    );
  });

  it("connects bilingual starter templates to real product evidence and an explicit no-call versus real API path", () => {
    render(<PublicHome />);
    for (const name of [
      "Job alerts",
      "Customer support",
      "Appointment requests",
      "Order status lookup",
    ])
      expect(screen.getByRole("article", { name })).toBeVisible();
    expect(
      screen.getByRole("img", { name: /^Actual Servinexa Studio canvas/ }),
    ).toHaveAttribute("src", "/images/studio-job-alerts.png");
    expect(
      screen.getByRole("img", { name: /^Actual Studio Create app dialog/ }),
    ).toHaveAttribute("src", "/images/studio-template-picker.png");
    expect(
      screen.getByText(/Templates do not send job alerts, take payments/),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", {
        name: "Your first template, step by step",
      }),
    ).toBeVisible();
    expect(screen.getByText(/Create app > Experience template/)).toBeVisible();
    expect(
      screen.getByText(/phone simulator never calls your API/),
    ).toBeVisible();
    expect(
      screen.getByText(/mapped API outputs drive the following branches/),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "See what you can build" }),
    ).toHaveAttribute("href", "#use-cases");
    expect(
      screen.getByRole("link", { name: "Planning a Production launch?" }),
    ).toHaveAttribute("href", "#production-planning");
    fireEvent.click(
      screen.getByRole("link", { name: "Check channel availability" }),
    );
    expect(document.getElementById("channel-availability")).toHaveAttribute(
      "open",
    );
    expect(
      screen.getByText(
        /Managed Production currently supports approved Web Chat releases/,
      ),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("link", { name: "Plan your Production launch" }),
    );
    expect(document.getElementById("support-and-rollout")).toHaveAttribute(
      "open",
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByRole("article", { name: "Alertes emploi" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", {
        name: "Votre premier modèle, étape par étape",
      }),
    ).toBeVisible();
    expect(
      screen.getByText(/Capture réelle du Studio.*présenté en anglais/),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Préparer votre mise en production" }),
    ).toHaveAttribute("href", "#support-and-rollout");
  });

  it("shows provider routes without presenting pending channels as live integrations", () => {
    render(<PublicHome />);
    const channels = screen.getByRole("region", {
      name: "Your service. The right channel.",
    });
    expect(
      within(channels).getByRole("article", { name: "Web Chat" }),
    ).toHaveTextContent("Available for approved releases");
    for (const name of ["USSD", "WhatsApp"]) {
      const channel = within(channels).getByRole("article", { name });
      expect(channel).toHaveTextContent("Production qualification pending");
      expect(channel).toHaveTextContent(
        "not yet available in managed Production",
      );
    }
    expect(
      within(channels).getByText("Mobile operator or USSD gateway"),
    ).toBeVisible();
    expect(
      within(channels).getByText("Meta or a WhatsApp Business provider"),
    ).toBeVisible();
    expect(
      within(channels).getByText(
        /Signup does not activate a telecom or messaging provider/,
      ),
    ).toBeVisible();
    fireEvent.click(
      within(channels).getByRole("link", {
        name: "Plan a provider connection",
      }),
    );
    expect(document.getElementById("support-and-rollout")).toHaveAttribute(
      "open",
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      within(channels).getByRole("heading", {
        name: "Votre service. Le bon canal.",
      }),
    ).toBeVisible();
    expect(
      within(channels).getByText("Runtime géré par Servinexa"),
    ).toBeVisible();
    expect(
      within(channels).getAllByText("Qualification de production en attente"),
    ).toHaveLength(2);
  });

  it("persists light/dark choice without resetting it on a language change", () => {
    render(<PublicHome />);
    const theme = screen.getByRole("button", {
      name: "Dark theme",
    });
    expect(theme).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(theme);
    expect(theme).toHaveAttribute("aria-pressed", "true");
    expect(window.localStorage.getItem("servinexa-public-theme")).toBe("dark");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByRole("button", { name: "Thème sombre" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("uses one decorative Servinexa mark for every homepage brand link", () => {
    render(<PublicHome />);
    const brandLinks = screen.getAllByRole("link", {
      name: "Servinexa homepage",
    });
    expect(brandLinks).toHaveLength(2);
    for (const link of brandLinks) {
      expect(link).toHaveAttribute("href", "/");
      expect(link).toHaveTextContent(/^servinexa$/);
      const mark = link.querySelector("svg");
      expect(mark).toHaveAttribute("aria-hidden", "true");
      expect(mark?.querySelector("path")).toHaveAttribute("d", BRAND_ROUTE);
    }
  });

  it("restores a saved dark theme", () => {
    window.localStorage.setItem("servinexa-public-theme", "dark");
    render(<PublicHome />);
    expect(screen.getByRole("button", { name: "Dark theme" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  function signup(config: Record<string, unknown>) {
    vi.stubEnv("NEXT_PUBLIC_SERVINEXA_SINGLE_HOST", "true");
    const fetcher = vi.fn(async () => Response.json(config));
    vi.stubGlobal("fetch", fetcher);
    render(<Dashboard canonical signup />);
    return fetcher;
  }

  it("offers real Google signup only when the server enables isolated registration", async () => {
    const fetcher = signup({
      configured: true,
      development: false,
      provider: "google",
      signup_enabled: true,
    });
    expect(
      await screen.findByRole("button", { name: "Sign up with Google" }),
    ).toBeEnabled();
    expect(
      screen.getByText(/No invitation or payment details required/),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Log in" })).toHaveAttribute(
      "href",
      "/login",
    );
    expect(
      screen.queryByLabelText("Customer-service bearer token"),
    ).not.toBeInTheDocument();
    expect(fetcher.mock.calls).toHaveLength(1);
  });

  it("does not promise or start registration when isolated signup is disabled", async () => {
    signup({
      configured: true,
      development: false,
      provider: "google",
      signup_enabled: false,
    });
    expect(
      await screen.findByRole("button", { name: "Sign up with Google" }),
    ).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Public signup is not enabled",
    );
    expect(screen.getByRole("link", { name: "Log in" })).toHaveAttribute(
      "href",
      "/login",
    );
  });

  it("distinguishes local synthetic access from creating a real Google account", async () => {
    const fetcher = signup({
      configured: false,
      development: true,
      local_credential: "fixture-studio-admin-" + "a".repeat(40),
    });
    expect(
      await screen.findByText(
        "Local preview uses synthetic accounts. Google signup is not enabled here.",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open local Sandbox" }),
    ).toHaveAttribute("href", "/studio");
    expect(
      screen.queryByRole("heading", { name: /^My apps/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Customer-service bearer token"),
    ).not.toBeInTheDocument();
    expect(fetcher.mock.calls).toHaveLength(1);
  });
});

import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PublicHome from "../components/public-home";
import Dashboard from "../components/dashboard";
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
      "/use-cases",
      "/platform",
      "/channels",
      "/pricing",
      "/docs/menu-studio",
      "/faq",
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

  it("keeps the homepage focused on starters with real links to separate public pages", () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    render(<PublicHome />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Build connected customer services — visually.",
    );
    expect(
      screen.getByRole("navigation", { name: "Platform navigation" }),
    ).toBeVisible();
    for (const link of screen.getAllByRole("link", {
      name: "Start free",
    }))
      expect(link).toHaveAttribute("href", "/signup");
    for (const link of screen.getAllByRole("link", { name: "Log in" }))
      expect(link).toHaveAttribute("href", "/login");
    expect(
      screen.getByRole("navigation", { name: "Explore Servinexa" }),
    ).toBeVisible();
    for (const id of [
      "use-cases",
      "platform",
      "channels",
      "billing",
      "questions",
    ])
      expect(document.getElementById(id)).toBeNull();
    expect(
      screen.getAllByRole("link", { name: "Discuss your project" })[0],
    ).toHaveAttribute("href", "/contact");
    expect(
      screen.getByRole("link", { name: "Explore use cases" }),
    ).toHaveAttribute("href", "/use-cases");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Credits" })).toHaveAttribute(
      "href",
      "/credits",
    );
    expect(screen.queryByText(/Font Awesome/)).not.toBeInTheDocument();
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
      "Créez des services connectés pour vos clients — visuellement.",
    );
    expect(
      screen.getByRole("link", { name: /Comprendre les tarifs/ }),
    ).toHaveAttribute("href", "/pricing");
    expect(
      screen.getAllByRole("link", { name: "Commencer gratuitement" })[0],
    ).toHaveAttribute("href", "/signup");
  });

  it("connects bilingual starter templates to real product evidence and an explicit no-call versus real API path", () => {
    render(<PublicHome page="use-cases" />);
    for (const name of [
      "Job alerts",
      "Customer support",
      "Appointment requests",
      "Order status lookup",
    ])
      expect(screen.getByRole("article", { name })).toBeVisible();
    expect(
      screen.getByText(/Templates are editable starting points/),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", {
        name: "Your first template, step by step",
      }),
    ).toBeVisible();
    expect(screen.getByText(/Create app > Experience template/)).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Check channel availability" }),
    ).toHaveAttribute("href", "/faq#channel-availability");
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
      screen.getByRole("link", {
        name: "Vérifier la disponibilité des canaux",
      }),
    ).toHaveAttribute("href", "/faq#channel-availability");
  });

  it("shows provider routes without presenting pending channels as live integrations", () => {
    render(<PublicHome page="channels" />);
    const channels = screen.getByRole("region", {
      name: "Your service. The right channel.",
    });
    expect(
      within(channels).getByRole("article", { name: "Web Chat" }),
    ).toHaveTextContent("Available for approved releases");
    const ussd = within(channels).getByRole("article", { name: "USSD" });
    expect(ussd).toHaveTextContent("Production qualification pending");
    expect(ussd).toHaveTextContent("not yet available in managed Production");
    const whatsapp = within(channels).getByRole("article", {
      name: "WhatsApp",
    });
    expect(whatsapp).toHaveTextContent("Connection planning");
    expect(whatsapp).toHaveTextContent("Meta Cloud API");
    expect(whatsapp).toHaveTextContent(
      "Production availability are confirmed during onboarding",
    );
    expect(whatsapp).not.toHaveTextContent(/App Review|expired/);
    expect(whatsapp).not.toHaveTextContent(/approved rollout/i);
    expect(
      within(channels).getByText("Mobile operator or USSD gateway"),
    ).toBeVisible();
    expect(within(channels).getByText("Meta Cloud API")).toBeVisible();
    expect(
      within(channels).getByText(/Provider contracts and fees are separate/),
    ).toBeVisible();
    expect(
      within(channels).getByRole("link", {
        name: "Plan a provider connection",
      }),
    ).toHaveAttribute("href", "/contact");
    expect(within(channels).getAllByRole("article")).toHaveLength(3);
    for (const name of ["Messenger", "SMS", "Phone"])
      expect(
        within(channels).queryByRole("article", { name }),
      ).not.toBeInTheDocument();
    expect(whatsapp.querySelector("svg")).toHaveAttribute(
      "data-channel-icon",
      "whatsapp",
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
      within(channels).getByText("Qualification de production en attente"),
    ).toBeVisible();
    expect(whatsapp).toHaveTextContent("Préparation de la connexion");
    expect(whatsapp).toHaveTextContent(
      "disponibilité en production sont confirmées",
    );
    expect(whatsapp).not.toHaveTextContent(/examen Meta|expiré/);
    expect(whatsapp).not.toHaveTextContent(/déploiement limité approuvé/i);
    expect(
      within(channels).queryByText("Non disponible"),
    ).not.toBeInTheDocument();
  });

  it("separates planned and candidate integrations from available channels in both languages", () => {
    render(<PublicHome page="channels" />);
    const disclosure = document.getElementById(
      "channel-roadmap",
    ) as HTMLDetailsElement;
    expect(disclosure.open).toBe(false);
    fireEvent.click(
      within(disclosure).getByText("Future channel integrations"),
    );
    expect(disclosure).toHaveAttribute("open");
    const roadmap = screen.getByRole("region", {
      name: "Future channel integrations",
    });
    for (const name of ["Messenger", "SMS", "Phone"])
      expect(within(roadmap).getByRole("article", { name })).toHaveTextContent(
        "Not available",
      );
    expect(
      within(roadmap).getByRole("article", { name: "Telegram" }),
    ).toHaveTextContent("Planned adapter");
    expect(
      within(roadmap).getByRole("article", { name: "Instagram Direct" }),
    ).toHaveTextContent("Roadmap candidate");
    expect(
      within(roadmap).getByRole("article", { name: "Push notifications" }),
    ).toHaveTextContent("not a two-way conversation adapter");
    expect(
      within(roadmap).getByRole("article", { name: "AI agents & MCP" }),
    ).toHaveTextContent("does not grant automatic access");
    expect(
      within(roadmap).getByText(/No launch dates are committed/),
    ).toBeVisible();
    expect(
      within(roadmap).queryByText("Available for approved releases"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "See the integration roadmap" }),
    ).toHaveAttribute("href", "#channel-roadmap");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      within(roadmap).getByRole("heading", {
        name: "Intégrations de canaux futures",
      }),
    ).toBeVisible();
    expect(
      within(roadmap).getByRole("article", { name: "Telegram" }),
    ).toHaveTextContent("Adaptateur prévu");
    expect(
      within(roadmap).getByRole("article", { name: "Instagram Direct" }),
    ).toHaveTextContent("Piste d’intégration");
    expect(
      within(roadmap).getByRole("article", { name: "Notifications push" }),
    ).toHaveTextContent("pas un adaptateur de conversation bidirectionnelle");
    expect(
      within(roadmap).getByRole("article", { name: "Agents IA et MCP" }),
    ).toHaveTextContent("aucun accès automatique");
    expect(
      within(roadmap).getByText(/Aucune date de lancement n’est engagée/),
    ).toBeVisible();
  });

  it("keeps product evidence, release controls and deployment on the platform page", () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    render(<PublicHome page="platform" />);
    expect(
      screen.getByRole("img", { name: /^Actual Servinexa Studio canvas/ }),
    ).toHaveAttribute("src", "/images/studio-job-alerts.png");
    expect(
      screen.getByRole("img", { name: /^Actual Studio Create app dialog/ }),
    ).toHaveAttribute("src", "/images/studio-template-picker.png");
    expect(
      screen.getByText(/phone simulator never calls your API/),
    ).toBeVisible();
    expect(
      screen.getByText(/mapped API outputs drive the following branches/),
    ).toBeVisible();
    expect(
      screen.getByText(/Production activation handled by Servinexa/),
    ).toBeVisible();
    const future = screen
      .getByText("Future deployment options")
      .closest("details")!;
    expect(future).not.toHaveAttribute("open");
    expect(future).toHaveTextContent(
      "planned option, not an available installation",
    );
    expect(
      screen.getAllByRole("link", { name: "Discuss your project" })[0],
    ).toHaveAttribute("href", "/contact");
    expect(
      screen.getByRole("link", { name: "Platform", current: "page" }),
    ).toHaveAttribute("href", "/platform");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("preserves honest Production terms and translates the pricing page", () => {
    render(<PublicHome page="pricing" />);
    expect(
      screen.getByText(/Turns and retries are not new conversations/),
    ).toBeVisible();
    expect(
      screen.getByText(/Channel-provider charges are separate/),
    ).toBeVisible();
    expect(screen.getByText(/No automatic card collection/)).toBeVisible();
    for (const link of screen.getAllByRole("link", {
      name: "Create your free Sandbox",
    }))
      expect(link).toHaveAttribute("href", "/signup");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Des conditions claires avant la mise en production.",
    );
    expect(
      screen.getByRole("heading", { name: "Sachez ce que vous payez." }),
    ).toBeVisible();
    expect(screen.getByText(/crédits IA séparés/)).toHaveTextContent(
      "qui le facture",
    );
  });

  it("orders the release gates and keeps verification distinct from exact-publication activation in both languages", () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    render(<PublicHome page="platform" />);
    const journey = screen.getByRole("region", {
      name: "A simple path to Production.",
    });
    const headings = () =>
      within(journey)
        .getAllByRole("heading", { level: 3 })
        .map((node) => node.textContent);
    expect(headings()).toEqual([
      "Build your service",
      "Test in Sandbox",
      "Connect your systems",
      "Launch with Servinexa",
    ]);
    expect(journey).toHaveTextContent(
      "verification is reused across your apps and channels",
    );
    expect(journey).toHaveTextContent(
      "Sandbox testing needs no business documents",
    );
    expect(journey).toHaveTextContent(
      "Your business owns its provider accounts",
    );
    expect(journey).toHaveTextContent(
      "qualified connection and activates the agreed workflow version",
    );
    expect(journey).toHaveTextContent(
      "A later publication needs its own release approval",
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(headings().slice(2)).toEqual([
      "Connecter vos systèmes",
      "Lancer avec Servinexa",
    ]);
    expect(journey).toHaveTextContent(
      "réutilisée pour vos applications et canaux",
    );
    expect(journey).toHaveTextContent("version convenue du workflow");
    expect(journey).toHaveTextContent(
      "publication ultérieure nécessite sa propre autorisation",
    );
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("provides an explicit bilingual commercial contact without submitting data or using the privacy inbox", () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    render(<PublicHome page="contact" />);
    const email = screen.getByRole("link", { name: "sales@servinexa.com" });
    expect(email.getAttribute("href")).toBe(
      "mailto:sales@servinexa.com?subject=Planning%20a%20service%20with%20Servinexa",
    );
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "admin@servinexa.com" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Préparons votre service connecté.",
    );
    expect(email.getAttribute("href")).toBe(
      `mailto:sales@servinexa.com?subject=${encodeURIComponent("Préparer un service avec Servinexa")}`,
    );
    expect(fetcher).not.toHaveBeenCalled();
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

  it("uses the supplied decorative Nexus lockups without changing homepage link names", () => {
    render(<PublicHome />);
    const brandLinks = screen.getAllByRole("link", {
      name: "Servinexa homepage",
    });
    expect(brandLinks).toHaveLength(2);
    for (const link of brandLinks) {
      expect(link).toHaveAttribute("href", "/");
      expect(link).toHaveTextContent(/^servinexa$/);
      const logos = link.querySelectorAll("img");
      expect(logos).toHaveLength(2);
      expect(logos[0]).toHaveAttribute("src", "/brand/servinexa-logo.svg");
      expect(logos[1]).toHaveAttribute("src", "/brand/servinexa-logo-dark.svg");
      for (const logo of logos) expect(logo).toHaveAttribute("alt", "");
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

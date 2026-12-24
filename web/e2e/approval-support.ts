import {
  expect,
  type APIRequestContext,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { controlApiPathname } from "./control-paths";

export type ApprovalActor =
  "customer" | "operator" | "editor" | "viewer" | "outsider";
interface ProjectFixture {
  api: string;
  tenant: string;
  tokens: Record<ApprovalActor, string>;
}
const fixture = JSON.parse(process.env.SERVINEXA_APPROVAL_FIXTURE ?? "{}") as {
  preview: string;
  projects: Record<string, ProjectFixture>;
};
export function fixtureFor(info: TestInfo) {
  const project = fixture.projects?.[info.project.name];
  if (
    !project ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(project.api) ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(fixture.preview)
  )
    throw new Error("Owned loopback approval fixture required");
  return { ...project, preview: fixture.preview };
}
const routed = new WeakSet<Page>();
export async function ownedApi(page: Page, info: TestInfo) {
  if (routed.has(page)) return;
  routed.add(page);
  const current = fixtureFor(info);
  const origin = new URL(current.preview).origin;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort("blockedbyclient");
    const prefix = url.pathname.startsWith("/admin/servinexa-api/")
      ? "/admin/servinexa-api"
      : url.pathname.startsWith("/servinexa-api/")
        ? "/servinexa-api"
        : null;
    if (prefix) {
      const path = url.pathname.slice(prefix.length) + url.search;
      if (controlApiPathname(url.pathname) === "/auth/config")
        return route.fulfill({
          json: {
            configured: false,
            development: true,
            production_allowed: false,
          },
        });
      const response = await route.fetch({
        url: current.api + path,
        maxRedirects: 0,
      });
      return route.fulfill({ response });
    }
    if (!["GET", "HEAD"].includes(route.request().method()))
      return route.abort("blockedbyclient");
    return route.continue();
  });
}
export async function login(
  page: Page,
  info: TestInfo,
  actor: ApprovalActor = "customer",
) {
  await ownedApi(page, info);
  const current = fixtureFor(info);
  await page.goto(
    current.preview + (actor === "operator" ? "/admin" : "/studio"),
  );
  await page
    .getByLabel(
      actor === "operator"
        ? /^(Development operator token|Jeton opérateur de développement)$/
        : /^(Customer-service bearer token|Jeton bearer du service client)$/,
    )
    .fill(current.tokens[actor]);
  await page
    .getByRole("button", {
      name:
        actor === "operator"
          ? /^(Connect operator portal|Connecter le portail opérateur)$/
          : /^(Connect workspace|Connecter l’espace)$/,
      exact: true,
    })
    .click();
  await expect(
    page
      .getByRole("button", {
        name: /^(Sign out|Déconnexion)$/,
        includeHidden: true,
      })
      .first(),
  ).toBeAttached();
}
export async function apiRequest(
  info: TestInfo,
  request: APIRequestContext,
  path: string,
  options: { actor?: ApprovalActor; data?: object; method?: string } = {},
) {
  const current = fixtureFor(info);
  return request.fetch(current.api + "/control/api" + path, {
    method: options.method ?? (options.data ? "POST" : "GET"),
    headers: {
      authorization: "Bearer " + current.tokens[options.actor ?? "customer"],
    },
    ...(options.data ? { data: options.data } : {}),
  });
}

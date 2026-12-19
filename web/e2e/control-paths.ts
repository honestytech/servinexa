import { API_PATHS } from "../../packages/contracts/src/api-paths";

const scopes = [API_PATHS.control, "/control/api"];
export const controlApiRoot = "/servinexa-api" + API_PATHS.control;

export function controlApiRoute(path = "**") {
  return `**/servinexa-api/{${scopes.map((scope) => scope.slice(1)).join(",")}}/${path}`;
}

export function controlApiPathname(pathname: string) {
  for (const proxy of ["/servinexa-api", "/admin/servinexa-api"])
    for (const scope of scopes) {
      const prefix = proxy + scope;
      if (pathname === prefix || pathname.startsWith(prefix + "/"))
        return pathname.slice(prefix.length);
    }
}

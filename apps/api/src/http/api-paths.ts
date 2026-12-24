import type { FastifyInstance } from "fastify";
import { canonicalApiPath } from "@servinexa/contracts";

export function registerApiPaths(app: FastifyInstance) {
  app.addHook("onRoute", function (route) {
    const canonical = canonicalApiPath(route.url);
    if (canonical === route.url) return;
    if (this.prefix && !canonical.startsWith(this.prefix + "/"))
      throw new Error("API aliases require an unprefixed registration scope");
    this.route({
      ...route,
      url: canonical.slice(this.prefix.length),
      // The original GET registers its own HEAD, which is aliased separately.
      exposeHeadRoute: false,
    });
  });
}

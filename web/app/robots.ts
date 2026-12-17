import type { MetadataRoute } from "next";
import { publicOrigin } from "../lib/site-metadata";

export default function robots(): MetadataRoute.Robots {
  return {
    // Account pages must remain crawlable so their noindex metadata can be read.
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/", "/backend/", "/servinexa-api/"],
    },
    sitemap: `${publicOrigin}/sitemap.xml`,
  };
}

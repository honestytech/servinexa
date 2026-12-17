import type { MetadataRoute } from "next";
import { privatePaths, publicOrigin } from "../lib/site-metadata";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: [...privatePaths] },
    sitemap: `${publicOrigin}/sitemap.xml`,
  };
}

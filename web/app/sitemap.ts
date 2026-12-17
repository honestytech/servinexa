import type { MetadataRoute } from "next";
import { publicOrigin, publicPaths } from "../lib/site-metadata";

export default function sitemap(): MetadataRoute.Sitemap {
  return publicPaths.map((pathname) => ({
    url: new URL(pathname, publicOrigin).href,
  }));
}

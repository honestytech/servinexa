import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import robots from "../app/robots";
import sitemap from "../app/sitemap";
import {
  privatePageMetadata,
  privatePaths,
  publicOrigin,
  publicPageMetadata,
  publicPaths,
} from "../lib/site-metadata";

describe("public discovery metadata", () => {
  it("uses canonical public URLs and branded raster previews on every public page", () => {
    for (const pathname of publicPaths) {
      const metadata = publicPageMetadata(pathname);
      const url = new URL(pathname, publicOrigin).href;
      expect(metadata.alternates?.canonical).toBe(url);
      expect(metadata.openGraph).toMatchObject({
        url,
        title: metadata.title,
        description: metadata.description,
        images: [
          {
            url: `${publicOrigin}/images/servinexa-share.png`,
            width: 1200,
            height: 630,
          },
        ],
      });
      expect(metadata.twitter).toMatchObject({ card: "summary_large_image" });
    }
    const png = readFileSync("public/images/servinexa-share.png");
    expect(png.toString("hex", 0, 8)).toBe("89504e470d0a1a0a");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  });

  it("lists public content including contact, never account or development pages", () => {
    const urls = sitemap().map(({ url }) => url);
    expect(urls).toContain(`${publicOrigin}/contact`);
    expect(urls).toEqual(
      publicPaths.map((pathname) => new URL(pathname, publicOrigin).href),
    );
    for (const pathname of privatePaths) {
      expect(urls).not.toContain(`${publicOrigin}${pathname}`);
    }
    expect(privatePageMetadata).toMatchObject({
      robots: { index: false, follow: false },
      alternates: { canonical: null },
    });
  });

  it("allows crawlers to read account-page noindex while excluding API transports", () => {
    const policy = robots();
    expect(policy.sitemap).toBe(`${publicOrigin}/sitemap.xml`);
    const rules = Array.isArray(policy.rules) ? policy.rules : [policy.rules];
    for (const rule of rules) {
      expect(rule.allow).toBe("/");
      const disallowed = [rule.disallow ?? []].flat();
      for (const pathname of privatePaths) {
        expect(
          disallowed.some((prefix) => pathname.startsWith(prefix)),
          `${pathname} must remain crawlable for its noindex metadata`,
        ).toBe(false);
      }
      for (const pathname of [
        "/api/internal",
        "/backend/health",
        "/servinexa-api/health",
      ]) {
        expect(disallowed.some((prefix) => pathname.startsWith(prefix))).toBe(
          true,
        );
      }
    }
  });
});

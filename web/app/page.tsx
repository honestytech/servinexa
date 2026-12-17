import PublicHome from "../components/public-home";
import { redirect } from "next/navigation";
import { publicPageMetadata } from "../lib/site-metadata";

export const metadata = publicPageMetadata("/");

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  if (query.code || query.error) {
    const callback = new URLSearchParams();
    for (const key of ["code", "state", "error", "error_description"]) {
      if (typeof query[key] === "string") callback.set(key, query[key]);
    }
    redirect("/login?" + callback.toString());
  }
  return <PublicHome />;
}

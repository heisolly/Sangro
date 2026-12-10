import { cacheLife } from "next/cache";
import { getApiBaseUrl, type HomepageCatalog } from "@/lib/marketplace";

export async function getHomepageCatalog(): Promise<HomepageCatalog> {
  "use cache";
  cacheLife({ stale: 60, revalidate: 60, expire: 3600 });

  const response = await fetch(
    new URL("/v1/catalog/landing", `${getApiBaseUrl()}/`),
    { headers: { Accept: "application/json" } },
  );
  if (!response.ok) {
    throw new Error(
      `Homepage catalog request failed with status ${response.status}.`,
    );
  }
  return (await response.json()) as HomepageCatalog;
}

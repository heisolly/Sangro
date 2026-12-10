import { Suspense } from "react";
import Storefront from "../storefront";

type MarketSearchParams = Promise<{
  search?: string | string[] | undefined;
}>;

export default function MarketPage({
  searchParams,
}: {
  searchParams: MarketSearchParams;
}) {
  return (
    <Suspense fallback={<Storefront key="market-shell" headerOnly />}>
      <MarketContent searchParams={searchParams} />
    </Suspense>
  );
}

async function MarketContent({
  searchParams,
}: {
  searchParams: MarketSearchParams;
}) {
  const { search } = await searchParams;
  const initialSearch = typeof search === "string" ? search.trim() : "";

  return (
    <Storefront key={`market-${initialSearch}`} initialSearch={initialSearch} />
  );
}

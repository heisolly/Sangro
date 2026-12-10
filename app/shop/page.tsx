import { Suspense } from "react";
import Storefront from "../storefront";

type ShopSearchParams = Promise<{
  category?: string | string[] | undefined;
  search?: string | string[] | undefined;
}>;

export default function ShopPage({
  searchParams,
}: {
  searchParams: ShopSearchParams;
}) {
  return (
    <Suspense fallback={<Storefront key="shop-shell" headerOnly />}>
      <ShopContent searchParams={searchParams} />
    </Suspense>
  );
}

async function ShopContent({
  searchParams,
}: {
  searchParams: ShopSearchParams;
}) {
  const { category, search } = await searchParams;
  const initialCategory = typeof category === "string" ? category.trim() : "";
  const initialSearch = typeof search === "string" ? search.trim() : "";

  return (
    <Storefront
      key={`shop-${initialCategory}-${initialSearch}`}
      catalogOnly
      initialCategory={initialCategory}
      initialSearch={initialSearch}
    />
  );
}

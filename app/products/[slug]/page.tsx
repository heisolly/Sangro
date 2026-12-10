import { Suspense } from "react";
import Storefront from "../../storefront";

export default function ProductPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  return (
    <Suspense
      fallback={
        <Storefront headerOnly>
          <main
            className="product-detail-main"
            id="main-content"
            tabIndex={-1}
            aria-busy="true"
          >
            <section className="product-detail-state" aria-live="polite">
              <p className="eyebrow">LOADING PRODUCT</p>
              <div className="product-detail-skeleton" aria-hidden="true" />
            </section>
          </main>
        </Storefront>
      }
    >
      <ProductDetailRoute params={params} />
    </Suspense>
  );
}

async function ProductDetailRoute({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return <Storefront key={slug} productDetailSlug={slug} />;
}

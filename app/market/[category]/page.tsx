import { notFound } from "next/navigation";
import Storefront from "../../storefront";
import { marketCategories } from "@/lib/market-categories";

export function generateStaticParams() {
  return marketCategories.map(({ slug }) => ({ category: slug }));
}

export default async function CategoryPage({
  params,
}: {
  params: Promise<{ category: string }>;
}) {
  const { category } = await params;
  if (!marketCategories.some(({ slug }) => slug === category)) notFound();

  return <Storefront key={category} initialCategory={category} />;
}

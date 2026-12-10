import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import Storefront from "./storefront";
import { SplashScreen } from "@/components/splash-screen";
import { MarketSearch } from "@/components/market-search";
import { getHomepageCatalog } from "./landing-data";
import type { HomepageCatalog } from "@/lib/marketplace";

const popularSearches = ["Tomatoes", "Rice", "Yam", "Beans"] as const;

export const metadata: Metadata = {
  title: "Sangro | Fresh produce from Nigerian farmers",
  description:
    "Shop fresh produce from Nigerian farmers, with clear per-unit prices and convenient delivery or farm pickup.",
  openGraph: {
    title: "Sangro | Fresh produce from Nigerian farmers",
    description:
      "Shop fresh produce from Nigerian farmers, with clear per-unit prices and convenient delivery or farm pickup.",
    images: [
      {
        url: "/images/heroes/fresh-produce-hero.png",
        width: 1376,
        height: 768,
        alt: "Fresh produce from Nigerian farmers",
      },
    ],
  },
};

export default async function Home() {
  let homeCatalog: HomepageCatalog | null = null;
  let homeCatalogError = "";
  try {
    homeCatalog = await getHomepageCatalog();
  } catch (error) {
    console.error("Could not load Sangro homepage catalog.", error);
    homeCatalogError = "Marketplace listings are unavailable right now.";
  }

  return (
    <SplashScreen>
      <Storefront
        headerOnly
        homeSections
        splashTarget
        initialHomeCatalog={homeCatalog}
        initialHomeCatalogError={homeCatalogError}
      >
        <section className="home-hero" aria-labelledby="home-hero-title">
          <div
            className="home-hero-produce home-hero-produce--ugu"
            aria-hidden="true"
          >
            <Image
              src="/HeroIMGS/optimized/ugu.webp"
              alt=""
              width={660}
              height={434}
              sizes="(max-width: 800px) 22vw, 30vw"
              loading="lazy"
              fetchPriority="low"
              data-splash-media
            />
          </div>
          <div
            className="home-hero-produce home-hero-produce--plantain"
            aria-hidden="true"
          >
            <Image
              src="/HeroIMGS/optimized/plantain.webp"
              alt=""
              width={660}
              height={495}
              sizes="(max-width: 800px) 22vw, 30vw"
              loading="lazy"
              fetchPriority="low"
              data-splash-media
            />
          </div>
          <div
            className="home-hero-produce home-hero-produce--pepper"
            aria-hidden="true"
          >
            <Image
              src="/HeroIMGS/optimized/pepper.webp"
              alt=""
              width={600}
              height={400}
              sizes="(max-width: 800px) 1px, (max-width: 1200px) 240px, (max-width: 1500px) 20vw, 300px"
              loading="lazy"
              fetchPriority="low"
              data-splash-media
            />
          </div>
          <div
            className="home-hero-produce home-hero-produce--yam"
            aria-hidden="true"
          >
            <Image
              src="/HeroIMGS/optimized/yam.webp"
              alt=""
              width={600}
              height={400}
              sizes="(max-width: 800px) 1px, 26vw"
              loading="lazy"
              fetchPriority="low"
              data-splash-media
            />
          </div>
          <div
            className="home-hero-produce home-hero-produce--okra"
            aria-hidden="true"
          >
            <Image
              src="/HeroIMGS/optimized/okra.webp"
              alt=""
              width={600}
              height={400}
              sizes="(max-width: 800px) 1px, 26vw"
              loading="lazy"
              fetchPriority="low"
              data-splash-media
            />
          </div>
          <div
            className="home-hero-produce home-hero-produce--tomatoes"
            aria-hidden="true"
          >
            <Image
              src="/HeroIMGS/optimized/tomatoes.webp"
              alt=""
              width={660}
              height={454}
              sizes="(max-width: 800px) 1px, 30vw"
              loading="lazy"
              fetchPriority="low"
              data-splash-media
            />
          </div>
          <div
            className="home-hero-produce home-hero-produce--maize"
            aria-hidden="true"
          >
            <Image
              src="/HeroIMGS/optimized/maize.webp"
              alt=""
              width={660}
              height={513}
              sizes="(max-width: 800px) 26vw, 30vw"
              loading="lazy"
              fetchPriority="low"
              data-splash-media
            />
          </div>
          <div className="home-hero-content">
            <h1 className="home-hero-title" id="home-hero-title">
              Good food,
              <br />
              within reach.
            </h1>
            <p className="home-hero-description">
              Find fresh produce from farms near you.
            </p>
            <MarketSearch />
            <nav className="home-hero-searches" aria-label="Popular searches">
              {popularSearches.map((term) => (
                <Link
                  key={term}
                  href={`/market?search=${encodeURIComponent(term)}#market`}
                  prefetch={false}
                >
                  {term}
                </Link>
              ))}
            </nav>
          </div>
        </section>
      </Storefront>
    </SplashScreen>
  );
}

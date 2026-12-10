"use client";

import Image from "next/image";
import Link from "next/link";
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Leaf,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingCart,
  Tag,
  Truck,
} from "lucide-react";
import { FacebookLogo, InstagramLogo, XLogo } from "@phosphor-icons/react";
import { BrandLogo } from "@/components/brand-logo";
import { FluidHoverHighlight } from "@/components/fluid-hover-highlight";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  DropdownContent,
  DropdownMenu,
  DropdownTrigger,
} from "@/components/ui/dropdown";
import { MenuItem } from "@/components/ui/menu-item";
import { ShapeProvider } from "@/lib/shape-context";
import {
  useFluidHover,
  useRegisterFluidHoverItem,
} from "@/hooks/use-fluid-hover";
import {
  apiRequest,
  formatNaira,
  formatQuantity,
  getErrorMessage,
  milliToQuantity,
  quantityToMilli,
  type Address,
  type Cart,
  type CartItem,
  type Category,
  type CursorPage,
  type HomepageCatalog,
  type OrderGroup,
  type Product,
  type StartPaymentResult,
} from "../lib/marketplace";
import { marketCategories } from "../lib/market-categories";
import {
  addGuestProduct,
  asGuestCart,
  emptyCart,
  mergeCartViews,
  persistGuestCart,
  readGuestCart,
  removeGuestCartItem,
  updateGuestCartItem,
} from "../lib/guest-cart";
import { getSupabaseBrowserClient } from "../lib/supabase-browser";
import { toast } from "sonner";

type AddressForm = {
  recipient: string;
  phone: string;
  addressLine1: string;
  city: string;
  state: string;
  lga: string;
};

const emptyAddress: AddressForm = {
  recipient: "",
  phone: "",
  addressLine1: "",
  city: "",
  state: "",
  lga: "",
};

const compactFooterQuery = "(max-width: 639px)";

function subscribeToCompactFooter(callback: () => void) {
  const media = window.matchMedia(compactFooterQuery);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

function getCompactFooterSnapshot() {
  return window.matchMedia(compactFooterQuery).matches;
}

function getServerCompactFooterSnapshot() {
  return false;
}

function getUserName(session: Session): {
  firstName: string;
  lastName: string;
} {
  const metadata = session.user.user_metadata;
  return {
    firstName:
      typeof metadata.first_name === "string" ? metadata.first_name.trim() : "",
    lastName:
      typeof metadata.last_name === "string" ? metadata.last_name.trim() : "",
  };
}

async function loadBuyerData(token: string): Promise<{
  cart: Cart;
  addresses: Address[];
}> {
  const [cart, addressResponse] = await Promise.all([
    apiRequest<Cart>("/v1/cart", { token }),
    apiRequest<{ addresses: Address[] }>("/v1/users/me/addresses", { token }),
  ]);
  return { cart, addresses: addressResponse.addresses };
}

async function syncGuestBasket(
  token: string,
  accountCart: Cart,
  guestCart: Cart,
): Promise<{ cart: Cart; guestCart: Cart; error: string }> {
  let cart = accountCart;
  const unsyncedItems: CartItem[] = [];
  const failures: string[] = [];

  for (const guestItem of guestCart.items) {
    const accountItem = cart.items.find(
      (item) => item.productId === guestItem.productId,
    );
    if (
      accountItem &&
      quantityToMilli(accountItem.quantity) >=
        quantityToMilli(guestItem.quantity)
    ) {
      continue;
    }

    try {
      cart = await apiRequest<Cart>(`/v1/cart/items/${guestItem.productId}`, {
        method: "PUT",
        token,
        body: { quantity: guestItem.quantity },
      });
    } catch (error) {
      unsyncedItems.push(guestItem);
      failures.push(`${guestItem.productName}: ${getErrorMessage(error)}`);
    }
  }

  return {
    cart,
    guestCart: {
      ...guestCart,
      items: unsyncedItems,
      subtotalKobo: unsyncedItems
        .reduce((total, item) => total + BigInt(item.lineTotalKobo), BigInt(0))
        .toString(),
    },
    error:
      failures.length > 0
        ? `Some basket items could not be saved to your account: ${failures.join("; ")}`
        : "",
  };
}

async function fetchCatalogPage(
  search: string,
  category: string,
  cursor?: string,
  limit = 20,
): Promise<CursorPage<Product>> {
  const query = new URLSearchParams({ limit: String(limit) });
  if (search) query.set("search", search);
  if (category) query.set("category", category);
  if (cursor) query.set("cursor", cursor);
  return apiRequest<CursorPage<Product>>(
    `/v1/catalog/products?${query.toString()}`,
  );
}

function ProductCard({
  product,
  busy,
  ready,
  onAdd,
  landingStyle = false,
  revealChild = false,
}: {
  product: Product;
  busy: boolean;
  ready: boolean;
  onAdd: (product: Product) => Promise<boolean>;
  landingStyle?: boolean;
  revealChild?: boolean;
}) {
  const image = product.images[0];
  const [imageFallback, setImageFallback] = useState(image ? 0 : 1);
  const availableMilli = quantityToMilli(product.availableStock);
  const minimumMilli = quantityToMilli(product.minimumOrderQuantity);
  const available = availableMilli >= minimumMilli;
  const lowStock = available && availableMilli <= minimumMilli * 2;
  const daysSinceHarvest = getDaysSinceHarvest(product.harvestDate);
  const [added, setAdded] = useState(false);
  const addedResetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (addedResetTimer.current) clearTimeout(addedResetTimer.current);
    },
    [],
  );

  async function handleAdd() {
    if (!available || busy || !ready || added) return;
    if (await onAdd(product)) {
      setAdded(true);
      addedResetTimer.current = setTimeout(() => setAdded(false), 1800);
    }
  }

  const categoryImage = `/images/categories/${product.category.slug}.webp`;
  const imageSource = landingStyle
    ? imageFallback === 0
      ? image?.url
      : imageFallback === 1
        ? categoryImage
        : ""
    : image?.url;
  const handleImageError = () =>
    setImageFallback((fallback) => Math.min(fallback + 1, 2));

  return (
    <article
      className={`product-card${landingStyle ? " home-product-card" : ""}`}
      data-reveal-child={revealChild ? "" : undefined}
    >
      <Link
        className="product-card-link"
        href={`/products/${encodeURIComponent(product.slug)}`}
      >
        <div className="product-image">
          {imageSource ? (
            <Image
              src={imageSource}
              alt={imageFallback === 0 ? image?.altText || product.name : ""}
              fill
              sizes="(max-width: 639px) 48vw, (max-width: 1023px) 32vw, 25vw"
              className="product-photo"
              unoptimized={landingStyle && imageFallback === 0}
              onError={landingStyle ? handleImageError : undefined}
            />
          ) : (
            <div className="image-placeholder" aria-hidden="true">
              {landingStyle ? (
                <Leaf size={88} strokeWidth={1.2} />
              ) : (
                <span>Produce image coming soon</span>
              )}
            </div>
          )}
          <span className="product-category">{product.category.name}</span>
          {(daysSinceHarvest !== null || lowStock) && (
            <span className="product-badges">
              {daysSinceHarvest !== null && (
                <span className="product-harvest-badge">
                  Harvested{" "}
                  {daysSinceHarvest === 0
                    ? "today"
                    : `${daysSinceHarvest} ${daysSinceHarvest === 1 ? "day" : "days"} ago`}
                </span>
              )}
              {lowStock && (
                <span className="product-stock-badge" data-stock-state="low">
                  Low stock
                </span>
              )}
            </span>
          )}
        </div>
        <div className="product-information">
          <div className="product-title-row">
            <h3>{product.name}</h3>
          </div>
          <p className="product-seller">
            {landingStyle && (
              <Leaf size={16} aria-hidden="true" strokeWidth={1.8} />
            )}
            <span>From {product.seller.displayName || "local grower"}</span>
          </p>
          <div className="product-bottom-row">
            <div>
              <PriceDisplay
                amountKobo={product.pricePerUnitKobo}
                unit={product.unit}
              />
              <span className="minimum-quantity">
                Minimum {formatQuantity(product.minimumOrderQuantity)}{" "}
                {product.unit.toLowerCase()}
              </span>
            </div>
          </div>
        </div>
      </Link>
      <div className="product-card-action">
        <button
          type="button"
          className="add-button"
          onClick={() => void handleAdd()}
          disabled={!available || busy || !ready || added}
          aria-label={
            added
              ? `${product.name} added to cart`
              : `Add ${product.name} to cart`
          }
        >
          {landingStyle &&
            (added ? (
              <Check aria-hidden="true" size={18} />
            ) : (
              <ShoppingCart aria-hidden="true" size={18} />
            ))}
          {landingStyle ? (
            <span>
              {!ready
                ? "Loading…"
                : busy
                  ? "Adding…"
                  : added
                    ? "Added to cart"
                    : available
                      ? "Add to cart"
                      : "Sold out"}
            </span>
          ) : (
            <>
              {!ready
                ? "Loading…"
                : busy
                  ? "Adding…"
                  : added
                    ? "Added"
                    : available
                      ? "Add +"
                      : "Sold out"}
            </>
          )}
        </button>
      </div>
    </article>
  );
}

function PriceDisplay({
  amountKobo,
  unit,
}: {
  amountKobo: string;
  unit: string;
}) {
  const amount = BigInt(amountKobo);
  const wholeNaira = amount / BigInt(100);
  const fraction = amount % BigInt(100);
  const formattedAmount = new Intl.NumberFormat("en-NG").format(wholeNaira);

  return (
    <span className="price-display">
      <strong>
        ₦{formattedAmount}
        {fraction === BigInt(0)
          ? ""
          : `.${fraction.toString().padStart(2, "0")}`}
      </strong>{" "}
      <span>/ {unit.toLowerCase()}</span>
    </span>
  );
}

function getDaysSinceHarvest(harvestDate: string | null) {
  if (!harvestDate) return null;
  const harvestedAt = Date.parse(`${harvestDate}T00:00:00.000Z`);
  if (Number.isNaN(harvestedAt)) return null;
  const today = new Date();
  const todayUtc = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate(),
  );
  const days = Math.floor((todayUtc - harvestedAt) / 86_400_000);
  return days >= 0 ? days : null;
}

function HomeMarketSections({
  catalog,
  catalogError,
  products,
  productsLoading,
  productError,
  cartBusyProductId,
  cartReady,
  signedIn,
  onAdd,
  onRetry,
  onSignIn,
  onSignUp,
}: {
  catalog: HomepageCatalog | null;
  catalogError: string;
  products: Product[];
  productsLoading: boolean;
  productError: string;
  cartBusyProductId: string;
  cartReady: boolean;
  signedIn: boolean;
  onAdd: (product: Product) => Promise<boolean>;
  onRetry: () => void;
  onSignIn: () => void;
  onSignUp: () => void;
}) {
  const featuredProducts = products.slice(0, 8);
  const categories = catalog?.categories ?? [];
  const categoryRows = catalog?.categoryRows ?? [];
  const categoryCount = Math.min(categories.length, 6);
  const sectionRootRef = useRef<HTMLDivElement>(null);
  const contactHref = process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim()
    ? `mailto:${process.env.NEXT_PUBLIC_SUPPORT_EMAIL.trim()}`
    : "#home-footer";

  useEffect(() => {
    const root = sectionRootRef.current;
    if (!root || !("IntersectionObserver" in window)) return;
    const revealTargets = document.querySelectorAll<HTMLElement>(
      "[data-reveal-section]",
    );
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-revealed");
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -32px 0px" },
    );
    revealTargets.forEach((target) => observer.observe(target));
    document.documentElement.classList.add("home-reveal-enabled");
    return () => {
      observer.disconnect();
      document.documentElement.classList.remove("home-reveal-enabled");
    };
  }, []);

  return (
    <div className="home-market-sections" ref={sectionRootRef}>
      <section
        className="home-category-section"
        data-reveal-section
        aria-labelledby="home-category-title"
      >
        <div className="home-section-heading home-category-heading">
          <div data-reveal-child>
            <p className="eyebrow">FIND YOUR FAVOURITES</p>
            <h2 id="home-category-title">Shop by category</h2>
          </div>
          <Link className="home-section-link" href="/shop" data-reveal-child>
            Browse all <ArrowRight aria-hidden="true" size={18} />
          </Link>
        </div>
        {catalogError ? (
          <CatalogRecoveryMessage error={catalogError} onRetry={onRetry} />
        ) : categories.length ? (
          <nav
            className={`home-category-grid category-count-${categoryCount}`}
            aria-label="Shop by category"
          >
            {categories.slice(0, 6).map((category) => (
              <HomeCategoryTile
                category={category}
                key={category.id}
                revealChild
              />
            ))}
          </nav>
        ) : productsLoading ? (
          <div className="home-category-grid" aria-busy="true">
            {Array.from({ length: 5 }, (_, index) => (
              <div
                className="home-category-skeleton"
                key={index}
                aria-hidden="true"
              />
            ))}
          </div>
        ) : (
          <p className="home-section-status">
            Categories will appear when growers have products in stock.
          </p>
        )}
      </section>

      <section
        className="home-fresh-section"
        data-reveal-section
        aria-labelledby="home-fresh-title"
      >
        <div className="home-section-heading">
          <div data-reveal-child>
            <p className="eyebrow">PICKED FOR YOU</p>
            <h2 id="home-fresh-title">Fresh on Sangro</h2>
          </div>
          <Link className="home-section-link" href="/shop" data-reveal-child>
            See all products <ArrowRight aria-hidden="true" size={18} />
          </Link>
        </div>
        {productError || catalogError ? (
          <CatalogRecoveryMessage
            error={productError || catalogError}
            onRetry={onRetry}
          />
        ) : productsLoading ? (
          <div className="product-grid home-fresh-grid" aria-busy="true">
            {Array.from({ length: 4 }, (_, index) => (
              <div className="product-skeleton" key={index} aria-hidden="true">
                <div />
                <span />
                <span />
              </div>
            ))}
          </div>
        ) : featuredProducts.length > 0 ? (
          <div
            className={`product-grid home-fresh-grid home-product-count-${featuredProducts.length}`}
          >
            {featuredProducts.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                busy={cartBusyProductId === product.id}
                ready={cartReady}
                onAdd={onAdd}
                landingStyle
                revealChild
              />
            ))}
          </div>
        ) : (
          <p className="home-section-status">
            No fresh listings just yet. Check back soon or browse the market.
          </p>
        )}
        <Link className="home-view-all" href="/shop">
          View all products <ArrowRight aria-hidden="true" size={18} />
        </Link>
      </section>

      {categoryRows.slice(0, 2).map((row) => (
        <HomeCategoryRow
          key={row.category.id}
          row={row}
          cartBusyProductId={cartBusyProductId}
          cartReady={cartReady}
          onAdd={onAdd}
          titleId={`home-category-row-${row.category.id}`}
        />
      ))}

      <section
        className="home-trust-section"
        data-reveal-section
        aria-labelledby="home-trust-title"
      >
        <div className="home-section-heading">
          <div data-reveal-child>
            <p className="eyebrow">GOOD FOOD, GROWN CLOSE</p>
            <h2 id="home-trust-title">Why shop on Sangro</h2>
          </div>
        </div>
        <div className="home-trust-strip">
          <article className="home-trust-item" data-reveal-child>
            <span className="home-trust-icon" aria-hidden="true">
              <ShieldCheck size={28} strokeWidth={1.8} />
            </span>
            <div>
              <h3>Local growers</h3>
              <p>Discover food from growing businesses.</p>
            </div>
          </article>
          <article className="home-trust-item" data-reveal-child>
            <span className="home-trust-icon" aria-hidden="true">
              <Tag size={28} strokeWidth={1.8} />
            </span>
            <div>
              <h3>Upfront prices</h3>
              <p>See prices before placing an order.</p>
            </div>
          </article>
          <article className="home-trust-item" data-reveal-child>
            <span className="home-trust-icon" aria-hidden="true">
              <Truck size={28} strokeWidth={1.8} />
            </span>
            <div>
              <h3>Delivery details</h3>
              <p>Review delivery details before checkout.</p>
            </div>
          </article>
        </div>
      </section>

      <section className="home-farmer-section" data-reveal-section>
        <div className="home-farmer-panel">
          <div className="home-farmer-image-wrap" data-reveal-child>
            <Image
              className="home-farmer-image"
              src="/images/landing/farmer.webp"
              alt="A local grower tending a field"
              fill
              sizes="(max-width: 767px) 100vw, 50vw"
            />
          </div>
          <div className="home-farmer-copy" data-reveal-child>
            <p className="eyebrow">GROW WITH SANGRO</p>
            <h2>Good food starts with the people who grow it.</h2>
            <ul className="home-farmer-benefits">
              <li>
                <span aria-hidden="true">
                  <Check size={16} />
                </span>
                Reach shoppers in your community
              </li>
              <li>
                <span aria-hidden="true">
                  <Check size={16} />
                </span>
                Showcase your seasonal produce
              </li>
              <li>
                <span aria-hidden="true">
                  <Check size={16} />
                </span>
                Manage your listings in one place
              </li>
            </ul>
            <div className="home-farmer-actions">
              <Link className="home-primary-link" href="/sell">
                Apply to sell <ArrowRight aria-hidden="true" size={18} />
              </Link>
              <button
                className="home-farmer-sign-in"
                type="button"
                onClick={onSignIn}
              >
                Already selling? Sign in
              </button>
            </div>
          </div>
        </div>
      </section>

      <section
        className="home-faq-section"
        data-reveal-section
        aria-labelledby="home-faq-title"
      >
        <div className="home-faq-layout">
          <div className="home-faq-intro" data-reveal-child>
            <p className="eyebrow">GOOD TO KNOW</p>
            <h2 id="home-faq-title">Frequently asked questions</h2>
            <p>
              Everything you need to know about shopping and selling on Sangro.
            </p>
            <Link className="home-faq-contact" href={contactHref}>
              Contact us <ArrowRight aria-hidden="true" size={18} />
            </Link>
          </div>
          <Accordion
            className="home-faq-accordion"
            type="single"
            defaultValue="buying"
          >
            <AccordionItem className="home-faq-item" value="buying">
              <AccordionTrigger className="home-faq-trigger">
                <span className="home-faq-question">
                  How do I buy from Sangro?
                </span>
                <span className="home-faq-toggle" aria-hidden="true">
                  <Plus size={20} />
                  <Minus size={20} className="home-faq-minus" />
                </span>
              </AccordionTrigger>
              <AccordionContent className="home-faq-answer">
                Browse the market, choose what you need, and add it to your
                cart. Review your order and the seller’s details before
                checkout.
              </AccordionContent>
            </AccordionItem>
            <AccordionItem className="home-faq-item" value="payment">
              <AccordionTrigger className="home-faq-trigger">
                <span className="home-faq-question">
                  How does payment work?
                </span>
                <span className="home-faq-toggle" aria-hidden="true">
                  <Plus size={20} />
                  <Minus size={20} className="home-faq-minus" />
                </span>
              </AccordionTrigger>
              <AccordionContent className="home-faq-answer">
                Payment options and timing will be shown at checkout. Review the
                draft refund policy before placing an order.
                {/* TODO: Verify payment/refund policy before launch. */}
              </AccordionContent>
            </AccordionItem>
            <AccordionItem className="home-faq-item" value="delivery">
              <AccordionTrigger className="home-faq-trigger">
                <span className="home-faq-question">
                  How does delivery work?
                </span>
                <span className="home-faq-toggle" aria-hidden="true">
                  <Plus size={20} />
                  <Minus size={20} className="home-faq-minus" />
                </span>
              </AccordionTrigger>
              <AccordionContent className="home-faq-answer">
                Delivery arrangements depend on the grower and your location.
                Check the delivery details shown for each order before checkout.
              </AccordionContent>
            </AccordionItem>
            <AccordionItem className="home-faq-item" value="refunds">
              <AccordionTrigger className="home-faq-trigger">
                <span className="home-faq-question">
                  Can I cancel or get a refund?
                </span>
                <span className="home-faq-toggle" aria-hidden="true">
                  <Plus size={20} />
                  <Minus size={20} className="home-faq-minus" />
                </span>
              </AccordionTrigger>
              <AccordionContent className="home-faq-answer">
                Eligibility and timing depend on the order. The refund policy is
                a draft and will be confirmed before launch.
                {/* TODO: Verify payment/refund policy before launch. */}
              </AccordionContent>
            </AccordionItem>
            <AccordionItem className="home-faq-item" value="selling">
              <AccordionTrigger className="home-faq-trigger">
                <span className="home-faq-question">
                  How can I sell on Sangro?
                </span>
                <span className="home-faq-toggle" aria-hidden="true">
                  <Plus size={20} />
                  <Minus size={20} className="home-faq-minus" />
                </span>
              </AccordionTrigger>
              <AccordionContent className="home-faq-answer">
                Start with the seller registration form. Our team will guide you
                through setting up your grower profile and listings.
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </div>
      </section>

      <section className="home-account-cta" data-reveal-section>
        <Image
          className="home-cta-produce home-cta-tomatoes"
          src="/HeroIMGS/optimized/tomatoes.webp"
          alt=""
          aria-hidden="true"
          width={660}
          height={454}
          sizes="(max-width: 639px) 1px, (max-width: 1023px) 24vw, 300px"
        />
        <Image
          className="home-cta-produce home-cta-maize"
          src="/HeroIMGS/optimized/maize.webp"
          alt=""
          aria-hidden="true"
          width={660}
          height={513}
          sizes="(max-width: 639px) 150px, (max-width: 1023px) 24vw, 300px"
        />
        <div className="home-account-copy" data-reveal-child>
          <p className="eyebrow">A BETTER WAY TO SHOP LOCAL</p>
          <h2>Fresh from the farm, ready for your table.</h2>
          <p>
            {signedIn
              ? "Explore fresh produce from local growers."
              : "Create an account to keep your favourite growers close."}
          </p>
        </div>
        <div className="home-account-actions" data-reveal-child>
          {signedIn ? (
            <Link className="home-cta-primary" href="/shop">
              Start shopping <ArrowRight aria-hidden="true" size={18} />
            </Link>
          ) : (
            <>
              <button
                className="home-cta-primary"
                type="button"
                onClick={onSignUp}
              >
                Create an account <ArrowRight aria-hidden="true" size={18} />
              </button>
              <button
                className="home-cta-secondary"
                type="button"
                onClick={onSignIn}
              >
                Sign in
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

function HomeFooter({ catalog }: { catalog: HomepageCatalog | null }) {
  const compactFooter = useSyncExternalStore(
    subscribeToCompactFooter,
    getCompactFooterSnapshot,
    getServerCompactFooterSnapshot,
  );
  const categories = catalog?.categories ?? [];
  const supportEmail = process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim();
  const whatsappNumber =
    process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/[^\d]/g, "") ?? "";
  const socialLinks = [
    {
      label: "Instagram",
      href: process.env.NEXT_PUBLIC_INSTAGRAM_URL,
      icon: InstagramLogo,
    },
    {
      label: "Facebook",
      href: process.env.NEXT_PUBLIC_FACEBOOK_URL,
      icon: FacebookLogo,
    },
    {
      label: "X",
      href: process.env.NEXT_PUBLIC_X_URL,
      icon: XLogo,
    },
  ].filter((link): link is typeof link & { href: string } =>
    Boolean(link.href?.trim()),
  );

  return (
    <footer className="home-footer" id="home-footer" data-reveal-section>
      <div className="home-footer-inner">
        <div className="home-footer-top" data-reveal-child>
          <div className="home-footer-brand">
            <BrandLogo />
            <p>
              A marketplace connecting local growers with the people who love
              good food.
            </p>
            {socialLinks.length > 0 && (
              <nav className="home-social-links" aria-label="Follow Sangro">
                {socialLinks.map(({ label, href, icon: Icon }) => (
                  <a
                    href={href}
                    key={label}
                    aria-label={`Sangro on ${label}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Icon aria-hidden="true" size={18} />
                  </a>
                ))}
              </nav>
            )}
          </div>
          <div className="home-footer-columns">
            <details className="home-footer-column" open={!compactFooter}>
              <summary>Explore</summary>
              <div className="home-footer-links">
                <Link href="/shop">Shop all</Link>
                <Link href="/market">Market</Link>
                <Link href="/sell">Sell on Sangro</Link>
              </div>
            </details>
            {categories.length > 0 && (
              <details className="home-footer-column" open={!compactFooter}>
                <summary>Categories</summary>
                <div className="home-footer-links">
                  {categories.slice(0, 5).map((category) => (
                    <Link
                      href={`/shop?category=${encodeURIComponent(category.slug)}`}
                      key={category.id}
                    >
                      {category.name}
                    </Link>
                  ))}
                </div>
              </details>
            )}
            <details className="home-footer-column" open={!compactFooter}>
              <summary>Help & policies</summary>
              <div className="home-footer-links">
                <Link href="/terms">Terms of service</Link>
                <Link href="/privacy">Privacy policy</Link>
                <Link href="/refunds">Refund policy</Link>
                <Link href="/delivery-policy">Delivery policy</Link>
              </div>
            </details>
            {(supportEmail || whatsappNumber) && (
              <details className="home-footer-column" open={!compactFooter}>
                <summary>Contact</summary>
                <div className="home-footer-links">
                  {supportEmail && (
                    <a href={`mailto:${supportEmail}`}>{supportEmail}</a>
                  )}
                  {whatsappNumber && (
                    <a
                      href={`https://wa.me/${whatsappNumber}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      WhatsApp Sangro
                    </a>
                  )}
                </div>
              </details>
            )}
          </div>
        </div>
        <div className="home-footer-bottom" data-reveal-child>
          <p>Sangro. All rights reserved.</p>
          <span>Grown with care, shared with community.</span>
        </div>
      </div>
    </footer>
  );
}

function HomeCategoryRow({
  row,
  cartBusyProductId,
  cartReady,
  onAdd,
  titleId,
}: {
  row: HomepageCatalog["categoryRows"][number];
  cartBusyProductId: string;
  cartReady: boolean;
  onAdd: (product: Product) => Promise<boolean>;
  titleId: string;
}) {
  const productsRef = useRef<HTMLDivElement>(null);

  function scrollProducts(direction: -1 | 1) {
    productsRef.current?.scrollBy({
      left: direction * (productsRef.current.clientWidth * 0.8),
      behavior: "smooth",
    });
  }

  return (
    <section
      className="home-category-row-section"
      data-reveal-section
      aria-labelledby={titleId}
    >
      <div className="home-category-row-heading">
        <div data-reveal-child>
          <p className="eyebrow">FROM LOCAL GROWERS</p>
          <h2 id={titleId}>{row.category.name}</h2>
        </div>
        <div className="home-category-row-actions" data-reveal-child>
          <Link
            className="home-section-link"
            href={`/shop?category=${encodeURIComponent(row.category.slug)}`}
          >
            See more <ArrowRight aria-hidden="true" size={18} />
          </Link>
          {row.products.length > 5 && (
            <div className="home-category-row-controls">
              <button
                type="button"
                aria-label={`Previous ${row.category.name} products`}
                onClick={() => scrollProducts(-1)}
              >
                <ChevronLeft aria-hidden="true" size={20} />
              </button>
              <button
                type="button"
                aria-label={`Next ${row.category.name} products`}
                onClick={() => scrollProducts(1)}
              >
                <ChevronRight aria-hidden="true" size={20} />
              </button>
            </div>
          )}
        </div>
      </div>
      <div
        className={`product-grid home-category-product-grid home-product-count-${row.products.length}`}
        ref={productsRef}
      >
        {row.products.map((product) => (
          <ProductCard
            key={product.id}
            product={product}
            busy={cartBusyProductId === product.id}
            ready={cartReady}
            onAdd={onAdd}
            landingStyle
            revealChild
          />
        ))}
      </div>
    </section>
  );
}

function CatalogRecoveryMessage({
  error,
  onRetry,
}: {
  error: string;
  onRetry: () => void;
}) {
  return (
    <div className="catalog-error" role="alert">
      <p>{error}</p>
      <button className="text-button" type="button" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

function HomeCategoryTile({
  category,
  revealChild = false,
}: {
  category: HomepageCatalog["categories"][number];
  revealChild?: boolean;
}) {
  const [imageSource, setImageSource] = useState(
    `/images/categories/${category.slug}.webp`,
  );
  const [usingProductImage, setUsingProductImage] = useState(false);

  function handleImageError() {
    if (!usingProductImage && category.firstProductImageUrl) {
      setUsingProductImage(true);
      setImageSource(category.firstProductImageUrl);
      return;
    }
    setImageSource("");
  }

  return (
    <Link
      className={`home-category-tile${imageSource ? "" : " is-image-fallback"}`}
      data-reveal-child={revealChild ? "" : undefined}
      href={`/shop?category=${encodeURIComponent(category.slug)}`}
    >
      {imageSource && (
        <Image
          className="home-category-image"
          src={imageSource}
          alt=""
          aria-hidden="true"
          fill
          sizes="(max-width: 639px) 42vw, (max-width: 1023px) 30vw, 18vw"
          unoptimized={imageSource.startsWith("http")}
          onError={handleImageError}
        />
      )}
      <span className="home-category-shade" aria-hidden="true" />
      <span className="home-category-copy">
        <span className="home-category-name">{category.name}</span>
        <span className="home-category-count">
          {category.productCount}{" "}
          {category.productCount === 1 ? "product" : "products"}
        </span>
      </span>
      <ArrowRight
        className="home-category-arrow"
        aria-hidden="true"
        size={20}
      />
    </Link>
  );
}

function ProductDetailView({
  product,
  loading,
  error,
  busy,
  ready,
  onAdd,
  onRetry,
}: {
  product: Product | null;
  loading: boolean;
  error: string;
  busy: boolean;
  ready: boolean;
  onAdd: (product: Product) => void;
  onRetry: () => void;
}) {
  if (loading) {
    return (
      <section className="product-detail-state" aria-live="polite">
        <p className="eyebrow">LOADING PRODUCT</p>
        <div className="product-detail-skeleton" aria-hidden="true" />
      </section>
    );
  }

  if (error) {
    return (
      <section className="product-detail-state" role="alert">
        <p className="eyebrow">PRODUCT UNAVAILABLE</p>
        <h1>We couldn’t load this product.</h1>
        <p>{error}</p>
        <button
          type="button"
          className="button button-outline"
          onClick={onRetry}
        >
          Try again
        </button>
        <Link className="product-detail-back" href="/market#market">
          Back to the market
        </Link>
      </section>
    );
  }

  if (!product) {
    return (
      <section className="product-detail-state">
        <p className="eyebrow">PRODUCT NOT FOUND</p>
        <h1>This listing is no longer available.</h1>
        <Link className="button button-outline" href="/market#market">
          Browse the market
        </Link>
      </section>
    );
  }

  const image = product.images[0];
  const available =
    quantityToMilli(product.availableStock) >=
    quantityToMilli(product.minimumOrderQuantity);

  return (
    <article className="product-detail-layout">
      <figure className="product-detail-image">
        <Image
          src={image?.url || "/images/heroes/fresh-produce-hero.png"}
          alt={
            image
              ? image.altText || product.name
              : "Fresh harvest from a local farm"
          }
          fill
          sizes="(max-width: 760px) 90vw, 55vw"
          className="product-detail-photo"
          loading="eager"
          unoptimized
        />
      </figure>

      <div className="product-detail-copy">
        <Link className="product-detail-back" href="/market#market">
          <span aria-hidden="true">←</span> Back to the market
        </Link>
        <p className="eyebrow">{product.category.name}</p>
        <h1>{product.name}</h1>
        <p className="product-detail-seller">
          From {product.seller.displayName || "local grower"}
        </p>
        {product.description?.trim() && (
          <p className="product-detail-description">
            {product.description.trim()}
          </p>
        )}
        <p className="product-detail-price">
          <strong>{formatNaira(product.pricePerUnitKobo)}</strong>
          <span>/ {product.unit.toLowerCase()}</span>
        </p>
        <p className="product-detail-minimum">
          Minimum order: {formatQuantity(product.minimumOrderQuantity)}{" "}
          {product.unit}
        </p>
        <div className="product-detail-actions">
          <button
            type="button"
            className="add-button"
            onClick={() => onAdd(product)}
            disabled={!available || busy || !ready}
            aria-label={`Add ${product.name} to basket`}
          >
            {!ready
              ? "Loading…"
              : busy
                ? "Adding…"
                : available
                  ? "Add to basket"
                  : "Sold out"}
          </button>
          <Link className="product-detail-category-link" href="/market#market">
            Browse the market
          </Link>
        </div>
      </div>
    </article>
  );
}

type HeaderNavRegisterItem = ReturnType<typeof useFluidHover>["registerItem"];

function HeaderNavItem({
  href,
  index,
  label,
  registerItem,
}: {
  href: string;
  index: number;
  label: string;
  registerItem: HeaderNavRegisterItem;
}) {
  const linkRef = useRef<HTMLAnchorElement>(null);
  useRegisterFluidHoverItem(registerItem, index, linkRef);

  return (
    <Link ref={linkRef} href={href} className="header-nav-link">
      {label}
    </Link>
  );
}

function HeaderCategoryMenu({
  index,
  registerItem,
}: {
  index: number;
  registerItem: HeaderNavRegisterItem;
}) {
  const router = useRouter();
  const triggerRef = useRef<HTMLButtonElement>(null);
  useRegisterFluidHoverItem(registerItem, index, triggerRef);

  return (
    <ShapeProvider defaultShape="rounded">
      <DropdownMenu>
        <DropdownTrigger
          render={
            <button ref={triggerRef} type="button" className="header-nav-link">
              Categories
              <span
                className="material-icon header-category-chevron"
                aria-hidden="true"
              >
                expand_more
              </span>
            </button>
          }
        />
        <DropdownContent
          side="bottom"
          align="center"
          sideOffset={4}
          collisionPadding={16}
          className="category-dropdown-content w-[min(240px,calc(100vw-32px))]"
        >
          {marketCategories.map((category, itemIndex) => (
            <MenuItem
              key={category.slug}
              index={itemIndex}
              label={category.label}
              className="category-menu-item"
              onSelect={() => router.push(`/market/${category.slug}#market`)}
            />
          ))}
        </DropdownContent>
      </DropdownMenu>
    </ShapeProvider>
  );
}

function HeaderNavigation() {
  const navRef = useRef<HTMLElement>(null);
  const hover = useFluidHover(navRef, { axis: "x" });
  const items = [
    { type: "link" as const, href: "/market#market", label: "Products" },
    { type: "categories" as const, label: "Categories" },
    { type: "link" as const, href: "/sell", label: "Sell" },
  ];

  return (
    <nav
      ref={navRef}
      {...hover.handlers}
      className="header-links"
      aria-label="Main navigation"
    >
      <FluidHoverHighlight hover={hover} className="header-links-highlight" />
      {items.map((item, index) =>
        item.type === "categories" ? (
          <HeaderCategoryMenu
            key={item.label}
            index={index}
            registerItem={hover.registerItem}
          />
        ) : (
          <HeaderNavItem
            key={item.label}
            href={item.href}
            label={item.label}
            index={index}
            registerItem={hover.registerItem}
          />
        ),
      )}
    </nav>
  );
}

export default function Storefront({
  headerOnly = false,
  homeSections = false,
  catalogOnly = false,
  splashTarget = false,
  initialSearch = "",
  initialCategory = "",
  initialAuthMode = "sign_in",
  initialAuthOpen = false,
  initialCartOpen = false,
  initialCheckoutOpen = false,
  initialHomeCatalog = null,
  initialHomeCatalogError = "",
  children,
  productDetailSlug,
}: {
  headerOnly?: boolean;
  homeSections?: boolean;
  catalogOnly?: boolean;
  splashTarget?: boolean;
  initialSearch?: string;
  initialCategory?: string;
  initialAuthMode?: "sign_in" | "sign_up";
  initialAuthOpen?: boolean;
  initialCartOpen?: boolean;
  initialCheckoutOpen?: boolean;
  initialHomeCatalog?: HomepageCatalog | null;
  initialHomeCatalogError?: string;
  children?: ReactNode;
  productDetailSlug?: string;
}) {
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  const [authError, setAuthError] = useState("");
  const [authNotice, setAuthNotice] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authOpen, setAuthOpen] = useState(initialAuthOpen);
  const [authMode, setAuthMode] = useState<"sign_in" | "sign_up">(
    initialAuthMode,
  );
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState("");

  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryError, setCategoryError] = useState("");
  const [products, setProducts] = useState<Product[]>(
    initialHomeCatalog?.freshProducts ?? [],
  );
  const [productError, setProductError] = useState(initialHomeCatalogError);
  const [productsLoading, setProductsLoading] = useState(
    !initialHomeCatalog && !initialHomeCatalogError,
  );
  const [detailProduct, setDetailProduct] = useState<Product | null>(null);
  const [detailError, setDetailError] = useState("");
  const [detailLoading, setDetailLoading] = useState(
    Boolean(productDetailSlug),
  );
  const [detailReload, setDetailReload] = useState(0);
  const [searchInput, setSearchInput] = useState(initialSearch);
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [headerSearchOpen, setHeaderSearchOpen] = useState(false);
  const headerSearchInputRef = useRef<HTMLInputElement>(null);
  const headerSearchTriggerRef = useRef<HTMLButtonElement>(null);
  const focusHeaderSearchInput = useRef(false);
  const restoreHeaderSearchTriggerFocus = useRef(false);
  const suppressHeaderSearchFocusOpen = useRef(false);
  const wasHeaderSearchOpen = useRef(false);
  const [activeCategory, setActiveCategory] = useState(initialCategory);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const catalogRequestId = useRef(0);
  const sessionUserId = useRef<string | null>(null);
  const accountDataUserId = useRef<string | null>(null);
  const checkoutAfterAuth = useRef(false);
  const initialCartOpenRef = useRef(initialCartOpen);

  const [cart, setCart] = useState<Cart | null>(null);
  const [guestCart, setGuestCart] = useState<Cart>(emptyCart);
  const guestCartRef = useRef(guestCart);
  const [guestCartReady, setGuestCartReady] = useState(false);
  const [guestCartSyncBusy, setGuestCartSyncBusy] = useState(false);
  const [guestCartSyncError, setGuestCartSyncError] = useState("");
  const [cartError, setCartError] = useState("");
  const [cartBusyProductId, setCartBusyProductId] = useState("");
  const [cartOpen, setCartOpen] = useState(initialCartOpen);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState("");
  const [checkoutNotice, setCheckoutNotice] = useState("");
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState("");
  const [addressFormOpen, setAddressFormOpen] = useState(false);
  const [addressBusy, setAddressBusy] = useState(false);
  const [addressError, setAddressError] = useState("");
  const [addressForm, setAddressForm] = useState<AddressForm>(emptyAddress);
  const [sellerChoices, setSellerChoices] = useState<
    Record<string, "DELIVERY" | "FARM_GATE_PICKUP">
  >({});
  const [preparedOrder, setPreparedOrder] = useState<OrderGroup | null>(null);
  const checkoutAttempt = useRef<{ signature: string; key: string } | null>(
    null,
  );
  const paymentKey = useRef<string | null>(null);

  const activeCart = useMemo(
    () => mergeCartViews(session ? cart : null, guestCart),
    [cart, guestCart, session],
  );
  const sellerGroups = useMemo(() => {
    const groups = new Map<
      string,
      { id: string; name: string; farmGatePickup: boolean }
    >();
    for (const item of activeCart.items) {
      if (!groups.has(item.sellerId)) {
        groups.set(item.sellerId, {
          id: item.sellerId,
          name: item.sellerName,
          farmGatePickup: item.farmGatePickup,
        });
      }
    }
    return [...groups.values()];
  }, [activeCart]);
  const sessionName = session ? getUserName(session) : null;
  const needsProfile = Boolean(
    session && (!sessionName?.firstName || !sessionName.lastName),
  );
  const shouldLoadCatalog = (!headerOnly || homeSections) && !productDetailSlug;
  const catalogSearch = homeSections ? "" : searchQuery;

  const openHeaderSearch = (focusInput: boolean) => {
    if (headerSearchOpen) {
      if (focusInput) headerSearchInputRef.current?.focus();
      return;
    }

    setSearchInput(searchQuery);
    focusHeaderSearchInput.current = focusInput;
    setHeaderSearchOpen(true);
  };

  const closeHeaderSearch = (restoreFocus = false) => {
    restoreHeaderSearchTriggerFocus.current ||= restoreFocus;
    setHeaderSearchOpen(false);
  };

  useEffect(() => {
    if (headerSearchOpen) {
      if (focusHeaderSearchInput.current) {
        headerSearchInputRef.current?.focus();
      }
      focusHeaderSearchInput.current = false;
    } else if (
      wasHeaderSearchOpen.current &&
      restoreHeaderSearchTriggerFocus.current
    ) {
      suppressHeaderSearchFocusOpen.current = true;
      headerSearchTriggerRef.current?.focus();
      restoreHeaderSearchTriggerFocus.current = false;
    }
    wasHeaderSearchOpen.current = headerSearchOpen;
  }, [headerSearchOpen]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      try {
        setGuestCart(readGuestCart(window.localStorage));
      } catch (error) {
        setGuestCart(emptyCart());
        setCartError(
          `Your saved basket could not be restored. ${getErrorMessage(error)}`,
        );
      } finally {
        setGuestCartReady(true);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    guestCartRef.current = guestCart;
    if (!guestCartReady) return;
    void Promise.resolve()
      .then(() => persistGuestCart(window.localStorage, guestCart))
      .catch((error: unknown) =>
        setCartError(
          `Your basket could not be saved on this device. ${getErrorMessage(error)}`,
        ),
      );
  }, [guestCart, guestCartReady]);

  function replaceGuestCart(nextCart: Cart) {
    guestCartRef.current = nextCart;
    setGuestCart(nextCart);
  }

  const showCheckoutDialog = useCallback((addressList: Address[]) => {
    setCartOpen(false);
    setCheckoutOpen(true);
    setCheckoutError("");
    setCheckoutNotice("");
    setAddressError("");
    setAddressFormOpen(addressList.length === 0);
  }, []);

  const refreshCatalog = useCallback(
    async (
      search: string,
      category: string,
      cursor?: string,
      append = false,
    ) => {
      const requestId = ++catalogRequestId.current;
      try {
        const page = await fetchCatalogPage(search, category, cursor);
        if (requestId !== catalogRequestId.current) return;
        setProducts((current) =>
          append ? [...current, ...page.items] : page.items,
        );
        setNextCursor(page.nextCursor);
      } catch (error) {
        if (requestId === catalogRequestId.current) {
          setProductError(getErrorMessage(error));
          if (!append) setProducts([]);
          setNextCursor(null);
        }
      } finally {
        if (requestId === catalogRequestId.current) setProductsLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    void Promise.resolve()
      .then(() => {
        if (!active) return null;
        const supabase = getSupabaseBrowserClient();
        const { data } = supabase.auth.onAuthStateChange(
          (_event, nextSession) => {
            if (!active) return;
            const nextUserId = nextSession?.user.id ?? null;
            if (sessionUserId.current !== nextUserId) {
              const previousUserId = sessionUserId.current;
              sessionUserId.current = nextUserId;
              accountDataUserId.current = null;
              setCart(null);
              setAddresses([]);
              setSelectedAddressId("");
              setSellerChoices({});
              setCartError("");
              if (!initialCartOpenRef.current || previousUserId !== null) {
                setCartOpen(false);
              }
              setCheckoutOpen(false);
              setPreparedOrder(null);
              setCheckoutNotice("");
              checkoutAttempt.current = null;
              paymentKey.current = null;
            }
            setSession(nextSession);
            if (nextSession) {
              setAuthOpen(false);
            }
          },
        );
        unsubscribe = () => data.subscription.unsubscribe();
        return supabase.auth.getSession();
      })
      .then((result) => {
        if (!active || !result) return;
        const { data: sessionData, error } = result;
        if (error) throw error;
        sessionUserId.current = sessionData.session?.user.id ?? null;
        setSession(sessionData.session);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAuthError(getErrorMessage(error));
      });

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if ((headerOnly && !homeSections) || productDetailSlug) return;
    let active = true;
    const loadCategories = async () => {
      setCategoryError("");
      try {
        const page = await apiRequest<CursorPage<Category>>(
          "/v1/catalog/categories?limit=50",
        );
        if (!active) return;
        setCategories(page.items);
      } catch (error) {
        if (active) setCategoryError(getErrorMessage(error));
      }
    };
    void loadCategories();
    return () => {
      active = false;
    };
  }, [headerOnly, homeSections, productDetailSlug]);

  useEffect(() => {
    if (initialAuthOpen && session) router.replace("/");
  }, [initialAuthOpen, router, session]);

  useEffect(() => {
    if (!productDetailSlug) return;
    let active = true;

    const loadProduct = async () => {
      try {
        const product = await apiRequest<Product>(
          `/v1/catalog/products/${encodeURIComponent(productDetailSlug)}`,
        );
        if (active) setDetailProduct(product);
      } catch (error) {
        if (active) setDetailError(getErrorMessage(error));
      } finally {
        if (active) setDetailLoading(false);
      }
    };

    void loadProduct();
    return () => {
      active = false;
    };
  }, [detailReload, productDetailSlug]);

  useEffect(() => {
    if (!headerSearchOpen) return;
    const nextSearch = searchInput.trim();
    const timeout = window.setTimeout(() => {
      if (nextSearch === searchQuery) return;
      setProductError("");
      setProductsLoading(true);
      setSearchQuery(nextSearch);
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [headerSearchOpen, searchInput, searchQuery]);

  useEffect(() => {
    if (!shouldLoadCatalog) return;
    if (homeSections) return;
    if (headerOnly && !homeSections && catalogSearch.trim().length < 2) return;
    let active = true;
    const requestId = ++catalogRequestId.current;
    const loadProducts = async () => {
      try {
        const page = await fetchCatalogPage(
          catalogSearch,
          activeCategory,
          undefined,
          homeSections ? 8 : 20,
        );
        if (!active || requestId !== catalogRequestId.current) return;
        setProducts(page.items);
        setNextCursor(page.nextCursor);
        setProductError("");
      } catch (error) {
        if (!active || requestId !== catalogRequestId.current) return;
        setProductError(getErrorMessage(error));
        setProducts([]);
        setNextCursor(null);
      } finally {
        if (active && requestId === catalogRequestId.current) {
          setProductsLoading(false);
        }
      }
    };
    void loadProducts();
    return () => {
      active = false;
    };
  }, [
    activeCategory,
    catalogSearch,
    headerOnly,
    homeSections,
    shouldLoadCatalog,
  ]);

  useEffect(() => {
    let active = true;
    if (!session || !guestCartReady) return;
    if (accountDataUserId.current === session.user.id) return;
    const name = getUserName(session);
    if (!name.firstName || !name.lastName) {
      return () => {
        active = false;
      };
    }
    void Promise.resolve()
      .then(async () => {
        if (!active) return;
        if (accountDataUserId.current === session.user.id) return;
        accountDataUserId.current = session.user.id;
        setGuestCartSyncBusy(true);
        await apiRequest("/v1/users/me", {
          method: "POST",
          token: session.access_token,
          body: name,
        });
        const buyerData = await loadBuyerData(session.access_token);
        if (!active) return;
        const synced = await syncGuestBasket(
          session.access_token,
          buyerData.cart,
          guestCartRef.current,
        );
        if (!active) return;
        setCart(synced.cart);
        replaceGuestCart(synced.guestCart);
        setGuestCartSyncError(synced.error);
        setAddresses(buyerData.addresses);
        setSelectedAddressId(
          (current) =>
            current ||
            buyerData.addresses.find((address) => address.isDefault)?.id ||
            buyerData.addresses[0]?.id ||
            "",
        );
        setSellerChoices((current) => {
          const next = { ...current };
          for (const item of synced.cart.items) {
            if (!next[item.sellerId]) next[item.sellerId] = "DELIVERY";
          }
          return next;
        });
        if (checkoutAfterAuth.current) {
          if (synced.guestCart.items.length === 0) {
            checkoutAfterAuth.current = false;
            showCheckoutDialog(buyerData.addresses);
          } else {
            setCartOpen(true);
          }
        }
      })
      .catch((error: unknown) => {
        if (active) {
          accountDataUserId.current = null;
          setCartError(getErrorMessage(error));
          setGuestCartSyncError(getErrorMessage(error));
          if (checkoutAfterAuth.current) setCartOpen(true);
        }
      })
      .finally(() => {
        if (active) setGuestCartSyncBusy(false);
      });

    return () => {
      active = false;
    };
  }, [guestCartReady, session, showCheckoutDialog]);

  useEffect(() => {
    if (
      !initialCheckoutOpen ||
      !session ||
      !guestCartReady ||
      accountDataUserId.current !== session.user.id ||
      guestCart.items.length > 0 ||
      !cart?.items.length
    ) {
      return;
    }
    showCheckoutDialog(addresses);
  }, [
    addresses,
    cart,
    guestCart.items.length,
    guestCartReady,
    initialCheckoutOpen,
    session,
    showCheckoutDialog,
  ]);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthBusy(true);
    setAuthError("");
    setAuthNotice("");

    try {
      const supabase = getSupabaseBrowserClient();
      if (authMode === "sign_up") {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: {
              first_name: firstName.trim(),
              last_name: lastName.trim(),
            },
          },
        });
        if (error) throw error;
        if (!data.session) {
          setAuthNotice(
            "Check your inbox to confirm your email, then sign in to continue.",
          );
        } else {
          setAuthNotice("Your account is ready.");
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        setAuthNotice("You are signed in.");
      }
    } catch (error) {
      setAuthError(getErrorMessage(error));
    } finally {
      setAuthBusy(false);
    }
  }

  async function signOut() {
    setAuthError("");
    try {
      const retainedCart = mergeCartViews(cart, guestCartRef.current);
      persistGuestCart(window.localStorage, asGuestCart(retainedCart));
      replaceGuestCart(asGuestCart(retainedCart));
      const { error } = await getSupabaseBrowserClient().auth.signOut();
      if (error) throw error;
      setCartError("");
      setGuestCartSyncError("");
      setCheckoutNotice("");
      setCartOpen(false);
      setCheckoutOpen(false);
    } catch (error) {
      setAuthError(getErrorMessage(error));
    }
  }

  async function completeProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;
    setProfileBusy(true);
    setProfileError("");
    try {
      const formData = new FormData(event.currentTarget);
      const profileName = {
        firstName: String(formData.get("firstName") ?? "").trim(),
        lastName: String(formData.get("lastName") ?? "").trim(),
      };
      await apiRequest("/v1/users/me", {
        method: "POST",
        token: session.access_token,
        body: profileName,
      });
      const { error } = await getSupabaseBrowserClient().auth.updateUser({
        data: {
          first_name: profileName.firstName,
          last_name: profileName.lastName,
        },
      });
      if (error) throw error;
      accountDataUserId.current = session.user.id;
      const buyerData = await loadBuyerData(session.access_token);
      const synced = await syncGuestBasket(
        session.access_token,
        buyerData.cart,
        guestCartRef.current,
      );
      setCart(synced.cart);
      replaceGuestCart(synced.guestCart);
      setGuestCartSyncError(synced.error);
      setAddresses(buyerData.addresses);
      setSelectedAddressId(
        buyerData.addresses.find((address) => address.isDefault)?.id ??
          buyerData.addresses[0]?.id ??
          "",
      );
      if (checkoutAfterAuth.current) {
        if (synced.guestCart.items.length === 0) {
          checkoutAfterAuth.current = false;
          showCheckoutDialog(buyerData.addresses);
        } else {
          setCartOpen(true);
        }
      }
    } catch (error) {
      setProfileError(getErrorMessage(error));
    } finally {
      setProfileBusy(false);
    }
  }

  async function addProduct(product: Product): Promise<boolean> {
    if (preparedOrder) {
      setCheckoutError(
        "Complete payment for your prepared order before starting another basket.",
      );
      setCheckoutOpen(true);
      return false;
    }
    if (!session) {
      if (!guestCartReady) return false;
      setCartBusyProductId(product.id);
      setCartError("");
      try {
        replaceGuestCart(addGuestProduct(guestCartRef.current, product));
        toast.success("Added to cart", {
          duration: Infinity,
          closeButton: true,
          description: product.name,
          action: {
            label: "View cart",
            onClick: () => router.push("/cart"),
          },
        });
        return true;
      } catch (error) {
        const message = getErrorMessage(error);
        setCartError(message);
        toast.error("Couldn't add this product", { description: message });
        return false;
      } finally {
        setCartBusyProductId("");
      }
    }
    setCartBusyProductId(product.id);
    setCartError("");
    try {
      const token = session.access_token;
      const existing = cart?.items.find(
        (item) => item.productId === product.id,
      );
      const currentMilli = existing ? quantityToMilli(existing.quantity) : 0;
      const addMilli = quantityToMilli(product.minimumOrderQuantity);
      const updatedCart = await apiRequest<Cart>(
        `/v1/cart/items/${product.id}`,
        {
          method: "PUT",
          token,
          body: { quantity: milliToQuantity(currentMilli + addMilli) },
        },
      );
      setCart(updatedCart);
      setCartError("");
      toast.success("Added to cart", {
        duration: Infinity,
        closeButton: true,
        description: product.name,
        action: {
          label: "View cart",
          onClick: () => router.push("/cart"),
        },
      });
      return true;
    } catch (error) {
      const message = getErrorMessage(error);
      setCartError(message);
      toast.error("Couldn't add this product", { description: message });
      return false;
    } finally {
      setCartBusyProductId("");
    }
  }

  async function updateCartItem(item: CartItem, delta: number) {
    if (item.id.startsWith("guest:")) {
      setCartError("");
      try {
        replaceGuestCart(
          updateGuestCartItem(guestCartRef.current, item.id, delta),
        );
      } catch (error) {
        setCartError(getErrorMessage(error));
      }
      return;
    }
    if (!session) return;
    setCartError("");
    try {
      const quantity =
        quantityToMilli(item.quantity) +
        delta * quantityToMilli(item.minimumOrderQuantity);
      if (quantity <= 0) {
        const updatedCart = await apiRequest<Cart>(
          `/v1/cart/items/${item.productId}`,
          { method: "DELETE", token: session.access_token },
        );
        setCart(updatedCart);
        return;
      }
      const updatedCart = await apiRequest<Cart>(
        `/v1/cart/items/${item.productId}`,
        {
          method: "PUT",
          token: session.access_token,
          body: { quantity: milliToQuantity(quantity) },
        },
      );
      setCart(updatedCart);
    } catch (error) {
      setCartError(getErrorMessage(error));
    }
  }

  async function removeCartItem(item: CartItem) {
    if (item.id.startsWith("guest:")) {
      replaceGuestCart(removeGuestCartItem(guestCartRef.current, item.id));
      setCartError("");
      return;
    }
    if (!session) return;
    setCartError("");
    try {
      const updatedCart = await apiRequest<Cart>(
        `/v1/cart/items/${item.productId}`,
        { method: "DELETE", token: session.access_token },
      );
      setCart(updatedCart);
    } catch (error) {
      setCartError(getErrorMessage(error));
    }
  }

  async function createAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;
    setAddressBusy(true);
    setAddressError("");
    try {
      const address = await apiRequest<Address>("/v1/users/me/addresses", {
        method: "POST",
        token: session.access_token,
        body: {
          ...addressForm,
          isDefault: addresses.length === 0,
        },
      });
      setAddresses((current) => [address, ...current]);
      setSelectedAddressId(address.id);
      setAddressFormOpen(false);
      setAddressForm(emptyAddress);
    } catch (error) {
      setAddressError(getErrorMessage(error));
    } finally {
      setAddressBusy(false);
    }
  }

  function openCheckout() {
    if (!session) {
      checkoutAfterAuth.current = true;
      setCartOpen(false);
      setCheckoutOpen(false);
      setAuthMode("sign_up");
      setAuthError("");
      setAuthNotice(
        "Create an account or sign in to continue. Your basket will be saved.",
      );
      setAuthOpen(true);
      return;
    }

    if (guestCart.items.length > 0) {
      checkoutAfterAuth.current = true;
      setCartOpen(true);
      void retryGuestCartSync();
      return;
    }

    showCheckoutDialog(addresses);
  }

  async function retryGuestCartSync() {
    if (!session || guestCartSyncBusy) return;
    setGuestCartSyncBusy(true);
    setGuestCartSyncError("");
    try {
      const buyerData = await loadBuyerData(session.access_token);
      const synced = await syncGuestBasket(
        session.access_token,
        buyerData.cart,
        guestCartRef.current,
      );
      setCart(synced.cart);
      replaceGuestCart(synced.guestCart);
      setGuestCartSyncError(synced.error);
      setAddresses(buyerData.addresses);
      if (checkoutAfterAuth.current) {
        if (synced.guestCart.items.length === 0) {
          checkoutAfterAuth.current = false;
          showCheckoutDialog(buyerData.addresses);
        } else {
          setCartOpen(true);
        }
      }
    } catch (error) {
      setGuestCartSyncError(getErrorMessage(error));
    } finally {
      setGuestCartSyncBusy(false);
    }
  }

  function closeAuthDialog() {
    setAuthOpen(false);
    if (initialAuthOpen) router.replace("/");
    if (!session) checkoutAfterAuth.current = false;
  }

  async function submitCheckout() {
    if (!session || !cart?.items.length) return;
    setCheckoutBusy(true);
    setCheckoutError("");
    setCheckoutNotice("");
    try {
      let order = preparedOrder;
      if (!order) {
        const fulfillment = sellerGroups.map((seller) => ({
          sellerId: seller.id,
          method: sellerChoices[seller.id] ?? "DELIVERY",
        }));
        const needsDelivery = fulfillment.some(
          (choice) => choice.method === "DELIVERY",
        );
        if (needsDelivery && !selectedAddressId) {
          throw new Error("Choose or add a delivery address to continue.");
        }

        const checkoutBody = {
          ...(needsDelivery ? { addressId: selectedAddressId } : {}),
          walletAmountKobo: "0",
          fulfillment,
        };
        const signature = JSON.stringify(checkoutBody);
        const key =
          checkoutAttempt.current?.signature === signature
            ? checkoutAttempt.current.key
            : crypto.randomUUID();
        checkoutAttempt.current = { signature, key };
        order = await apiRequest<OrderGroup>("/v1/checkout", {
          method: "POST",
          token: session.access_token,
          headers: { "Idempotency-Key": key },
          body: checkoutBody,
        });
        setPreparedOrder(order);
        setCart({
          cartId: null,
          items: [],
          subtotalKobo: "0",
          updatedAt: null,
        });
      }

      paymentKey.current ??= crypto.randomUUID();
      const payment = await apiRequest<StartPaymentResult>(
        `/v1/orders/${order.id}/payments`,
        {
          method: "POST",
          token: session.access_token,
          headers: { "Idempotency-Key": paymentKey.current },
        },
      );
      if ("authorizationUrl" in payment && payment.authorizationUrl) {
        if (payment.status === "FAILED") {
          paymentKey.current = null;
          throw new Error("That payment attempt failed. Please try again.");
        }
        window.location.assign(payment.authorizationUrl);
        return;
      }
      if ("authorizationUrl" in payment && payment.status === "SUCCESS") {
        setCheckoutNotice("Payment complete. Your order is confirmed.");
        setCartOpen(false);
        setCart({
          cartId: null,
          items: [],
          subtotalKobo: "0",
          updatedAt: null,
        });
        setPreparedOrder(null);
        checkoutAttempt.current = null;
        paymentKey.current = null;
        return;
      }
      if ("status" in payment && payment.status === "PAID") {
        setCheckoutNotice("Payment complete. Your order is confirmed.");
        setCartOpen(false);
        setCart({
          cartId: null,
          items: [],
          subtotalKobo: "0",
          updatedAt: null,
        });
        setPreparedOrder(null);
        checkoutAttempt.current = null;
        paymentKey.current = null;
        return;
      }
      setCheckoutNotice(
        "Your order is prepared. Payment is pending; try continuing again.",
      );
    } catch (error) {
      setCheckoutError(getErrorMessage(error));
    } finally {
      setCheckoutBusy(false);
    }
  }

  const cartCount = activeCart.items.length;
  const deliveryRequired = sellerGroups.some(
    (seller) => (sellerChoices[seller.id] ?? "DELIVERY") === "DELIVERY",
  );

  return (
    <div
      className={
        headerOnly ? "storefront storefront-header-only" : "storefront"
      }
    >
      {(!headerOnly || children) && (
        <a className="skip-to-content" href="#main-content">
          Skip to content
        </a>
      )}
      <header className="site-header">
        <Link className="brand" href="/" aria-label="Sangro home">
          <BrandLogo splashTarget={splashTarget} />
        </Link>
        <HeaderNavigation />
        <div className="header-actions">
          <div
            className={`header-search${headerSearchOpen ? " is-open" : ""}`}
            onMouseLeave={(event) => {
              if (!event.currentTarget.contains(document.activeElement)) {
                closeHeaderSearch();
              }
            }}
            onBlur={(event) => {
              const nextTarget = event.relatedTarget;
              if (
                (!(nextTarget instanceof Node) ||
                  !event.currentTarget.contains(nextTarget)) &&
                !event.currentTarget.matches(":hover")
              ) {
                closeHeaderSearch();
              }
            }}
          >
            <button
              ref={headerSearchTriggerRef}
              type="button"
              className="header-search-trigger"
              aria-label="Search products"
              aria-expanded={headerSearchOpen}
              aria-controls={
                headerSearchOpen ? "header-search-form" : undefined
              }
              onFocus={() => {
                if (suppressHeaderSearchFocusOpen.current) {
                  suppressHeaderSearchFocusOpen.current = false;
                  return;
                }
                openHeaderSearch(false);
              }}
              onClick={() => openHeaderSearch(true)}
            >
              <span className="material-icon" aria-hidden="true">
                search
              </span>
            </button>
            <AnimatePresence initial={false}>
              {headerSearchOpen && (
                <motion.form
                  id="header-search-form"
                  className="header-search-form"
                  role="search"
                  initial={{ opacity: 0, scaleX: 0.14 }}
                  animate={{ opacity: 1, scaleX: 1 }}
                  exit={{
                    opacity: 0,
                    scaleX: 0.14,
                    transition: {
                      type: "tween",
                      duration: 0.18,
                      ease: "easeOut",
                    },
                  }}
                  transition={{ type: "spring", duration: 0.34, bounce: 0 }}
                  style={{ transformOrigin: "right center" }}
                  onSubmit={(event) => {
                    event.preventDefault();
                    const nextSearch = searchInput.trim();
                    if (nextSearch.length < 2) return;
                    if (!headerOnly) {
                      setProductsLoading(true);
                      setProductError("");
                    }
                    if (nextSearch === searchQuery) {
                      if (!headerOnly) {
                        void refreshCatalog(nextSearch, activeCategory);
                      }
                    } else {
                      setSearchQuery(nextSearch);
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      closeHeaderSearch(true);
                    }
                  }}
                >
                  <label
                    className="visually-hidden"
                    htmlFor="header-product-search"
                  >
                    Search products
                  </label>
                  <input
                    ref={headerSearchInputRef}
                    id="header-product-search"
                    type="search"
                    value={searchInput}
                    onChange={(event) => setSearchInput(event.target.value)}
                    placeholder="Search produce"
                    autoComplete="off"
                  />
                </motion.form>
              )}
            </AnimatePresence>
          </div>
          <span className="header-tools-divider" aria-hidden="true" />
          {session ? (
            <details className="account-menu">
              <summary className="account-trigger" aria-label="Account menu">
                <span className="material-icon" aria-hidden="true">
                  account_circle
                </span>
              </summary>
              <div className="account-popover">
                <span>{session.user.email}</span>
                <button type="button" className="text-button" onClick={signOut}>
                  Sign out
                </button>
              </div>
            </details>
          ) : (
            <button
              type="button"
              className="header-sign-in"
              onClick={() => {
                checkoutAfterAuth.current = false;
                setAuthMode("sign_in");
                setAuthError("");
                setAuthNotice("");
                setAuthOpen(true);
              }}
            >
              Sign in
            </button>
          )}
          <button
            type="button"
            className="basket-button"
            onClick={() => setCartOpen(true)}
            disabled={!session && !guestCartReady}
            aria-label={`Open basket, ${cartCount} ${
              cartCount === 1 ? "item" : "items"
            }`}
          >
            <span className="material-icon basket-icon" aria-hidden="true">
              shopping_bag
            </span>
            {cartCount > 0 && (
              <span className="basket-count" aria-hidden="true">
                {cartCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {!headerOnly && preparedOrder && !checkoutOpen && (
        <div className="pending-order-banner">
          <span>
            You have an unpaid order for{" "}
            <strong>{formatNaira(preparedOrder.totalKobo)}</strong>.
          </span>
          <button
            type="button"
            className="text-button"
            onClick={() => setCheckoutOpen(true)}
          >
            Continue payment <span aria-hidden="true">→</span>
          </button>
        </div>
      )}

      {headerOnly && children && (
        <div className="storefront-custom-content">
          {homeSections ? (
            <>
              <main className="home-landing" id="main-content" tabIndex={-1}>
                {children}
                <HomeMarketSections
                  catalog={initialHomeCatalog}
                  catalogError={initialHomeCatalogError}
                  products={initialHomeCatalog?.freshProducts ?? []}
                  productsLoading={
                    !initialHomeCatalog && !initialHomeCatalogError
                  }
                  productError={initialHomeCatalogError}
                  cartBusyProductId={cartBusyProductId}
                  cartReady={Boolean(session) || guestCartReady}
                  signedIn={Boolean(session)}
                  onAdd={addProduct}
                  onSignIn={() => {
                    setAuthMode("sign_in");
                    setAuthOpen(true);
                  }}
                  onSignUp={() => {
                    setAuthMode("sign_up");
                    setAuthOpen(true);
                  }}
                  onRetry={() => router.refresh()}
                />
              </main>
              <HomeFooter catalog={initialHomeCatalog} />
            </>
          ) : (
            children
          )}
        </div>
      )}

      {!headerOnly &&
        (productDetailSlug ? (
          <main className="product-detail-main" id="main-content" tabIndex={-1}>
            <ProductDetailView
              product={detailProduct}
              loading={detailLoading}
              error={detailError}
              busy={cartBusyProductId === detailProduct?.id}
              ready={Boolean(session) || guestCartReady}
              onAdd={addProduct}
              onRetry={() => {
                setDetailLoading(true);
                setDetailError("");
                setDetailProduct(null);
                setDetailReload((current) => current + 1);
              }}
            />
          </main>
        ) : (
          <main id="main-content" tabIndex={-1}>
            {!catalogOnly && (
              <section className="hero">
                <div className="hero-copy">
                  <p className="eyebrow">
                    <span className="eyebrow-dot" />
                    GOOD FOOD, GROWN CLOSE
                  </p>
                  <h1>
                    From the farm
                    <br />
                    <span>to your table.</span>
                  </h1>
                  <p className="hero-description">
                    Shop fresh, seasonal produce directly from the people who
                    grow it. Better food for you, better returns for local
                    farms.
                  </p>
                  <a className="button button-primary hero-cta" href="#market">
                    Explore the market <span aria-hidden="true">→</span>
                  </a>
                  <div className="hero-trust">
                    <span className="trust-icon" aria-hidden="true">
                      ✳
                    </span>
                    Fresh from local growers
                  </div>
                </div>
                <div
                  className="hero-art"
                  aria-label="Fresh vegetables from local farms"
                >
                  <div className="hero-sun" />
                  <div className="hero-leaf hero-leaf-one" />
                  <div className="hero-leaf hero-leaf-two" />
                  <div
                    className="hero-produce produce-tomato"
                    aria-hidden="true"
                  >
                    🍅
                  </div>
                  <div
                    className="hero-produce produce-greens"
                    aria-hidden="true"
                  >
                    🥬
                  </div>
                  <div
                    className="hero-produce produce-carrot"
                    aria-hidden="true"
                  >
                    🥕
                  </div>
                  <div className="hero-art-label">
                    <span className="label-dot" />
                    Harvested with care
                  </div>
                  <span className="art-sparkle sparkle-one" aria-hidden="true">
                    ✳
                  </span>
                  <span className="art-sparkle sparkle-two" aria-hidden="true">
                    ✦
                  </span>
                </div>
              </section>
            )}

            <section className="market-section" id="market">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">THE SANGRO MARKET</p>
                  <h2>Good things are growing.</h2>
                  <p className="section-description">
                    Seasonal picks from growers in your community.
                  </p>
                </div>
                <form
                  className="search-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    setProductsLoading(true);
                    setProductError("");
                    const nextSearch = searchInput.trim();
                    if (nextSearch === searchQuery) {
                      void refreshCatalog(nextSearch, activeCategory);
                    } else {
                      setSearchQuery(nextSearch);
                    }
                  }}
                  role="search"
                >
                  <label className="visually-hidden" htmlFor="market-search">
                    Search the market
                  </label>
                  <span className="search-symbol" aria-hidden="true">
                    ⌕
                  </span>
                  <input
                    id="market-search"
                    value={searchInput}
                    onChange={(event) => setSearchInput(event.target.value)}
                    placeholder="Try tomatoes, greens…"
                  />
                  <button type="submit" className="search-submit">
                    Search
                  </button>
                </form>
              </div>

              <div
                className="category-row"
                id="categories"
                aria-label="Filter by category"
              >
                <button
                  type="button"
                  className={`category-chip${activeCategory ? "" : " active"}`}
                  onClick={() => {
                    setProductsLoading(true);
                    setProductError("");
                    if (activeCategory) {
                      setActiveCategory("");
                    } else {
                      void refreshCatalog(searchQuery, "");
                    }
                  }}
                >
                  All produce
                </button>
                {categories.map((category) => (
                  <button
                    type="button"
                    className={`category-chip${activeCategory === category.slug ? " active" : ""}`}
                    key={category.id}
                    onClick={() => {
                      setProductsLoading(true);
                      setProductError("");
                      if (activeCategory === category.slug) {
                        void refreshCatalog(searchQuery, category.slug);
                      } else {
                        setActiveCategory(category.slug);
                      }
                    }}
                  >
                    {category.name}
                  </button>
                ))}
              </div>

              {categoryError && (
                <p className="inline-error" role="status">
                  Categories could not be loaded: {categoryError}
                </p>
              )}
              {cartError && (
                <p className="inline-error" role="alert">
                  {cartError}
                </p>
              )}
              {productError && (
                <div className="catalog-error" role="alert">
                  <p>{productError}</p>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      setProductsLoading(true);
                      setProductError("");
                      void refreshCatalog(searchQuery, activeCategory);
                    }}
                  >
                    Try again
                  </button>
                </div>
              )}

              <div className="product-grid">
                {products.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    busy={cartBusyProductId === product.id}
                    ready={Boolean(session) || guestCartReady}
                    onAdd={addProduct}
                  />
                ))}
                {!productsLoading && !productError && products.length === 0 && (
                  <div className="empty-products">
                    <span aria-hidden="true">🌱</span>
                    <h3>
                      {searchQuery.trim()
                        ? `Nothing for '${searchQuery.trim()}' yet.`
                        : "No produce found just yet"}
                    </h3>
                    <p>
                      {searchQuery.trim()
                        ? "Browse categories"
                        : "Try a different search or browse another category."}
                    </p>
                    {searchQuery.trim() && (
                      <nav
                        className="empty-products-categories"
                        aria-label="Browse market categories"
                      >
                        {marketCategories.map((category) => (
                          <Link
                            key={category.slug}
                            href={`/market/${category.slug}#market`}
                          >
                            {category.label}
                          </Link>
                        ))}
                      </nav>
                    )}
                  </div>
                )}
                {productsLoading &&
                  products.length === 0 &&
                  Array.from({ length: 4 }, (_, index) => (
                    <div
                      className="product-skeleton"
                      key={index}
                      aria-hidden="true"
                    >
                      <div />
                      <span />
                      <span />
                    </div>
                  ))}
              </div>
              {nextCursor && (
                <div className="load-more-row">
                  <button
                    type="button"
                    className="button button-outline"
                    onClick={() => {
                      setProductsLoading(true);
                      void refreshCatalog(
                        searchQuery,
                        activeCategory,
                        nextCursor,
                        true,
                      );
                    }}
                    disabled={productsLoading}
                  >
                    {productsLoading ? "Loading…" : "Load more"}
                  </button>
                </div>
              )}
            </section>

            {!catalogOnly && (
              <section className="promise-section" id="how-it-works">
                <div>
                  <span className="promise-number">01</span>
                  <h3>Meet your growers</h3>
                  <p>Know who grew your food and where it comes from.</p>
                </div>
                <div>
                  <span className="promise-number">02</span>
                  <h3>Choose what’s fresh</h3>
                  <p>Browse seasonal harvests and order what you need.</p>
                </div>
                <div>
                  <span className="promise-number">03</span>
                  <h3>Enjoy the good stuff</h3>
                  <p>Arrange delivery or pick up directly from the farm.</p>
                </div>
              </section>
            )}
          </main>
        ))}

      {!headerOnly && (
        <footer className="site-footer">
          <Link
            className="brand footer-brand"
            href="/"
            aria-label="Sangro home"
          >
            <BrandLogo />
          </Link>
          <p>Growing a better food system, together.</p>
          <span>© Sangro</span>
        </footer>
      )}

      {cartOpen && (
        <div
          className="overlay"
          onClick={() => setCartOpen(false)}
          role="presentation"
        >
          <aside
            className="cart-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cart-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="dialog-heading">
              <div>
                <p className="eyebrow">YOUR SELECTION</p>
                <h2 id="cart-title">Your basket</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setCartOpen(false)}
                aria-label="Close basket"
              >
                ×
              </button>
            </div>
            {cartError && (
              <p className="inline-error" role="alert">
                {cartError}
              </p>
            )}
            {guestCartSyncError && (
              <>
                <p className="inline-error" role="alert">
                  {guestCartSyncError}
                </p>
                {session && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => void retryGuestCartSync()}
                    disabled={guestCartSyncBusy}
                  >
                    {guestCartSyncBusy
                      ? "Saving basket…"
                      : guestCart.items.length > 0
                        ? "Retry saving items"
                        : "Retry checkout"}
                  </button>
                )}
              </>
            )}
            <div className="cart-items">
              {activeCart.items.map((item) => (
                <div className="cart-item" key={item.id}>
                  <div className="cart-item-image">
                    {item.imageUrl ? (
                      <Image
                        src={item.imageUrl}
                        alt=""
                        fill
                        sizes="80px"
                        unoptimized
                      />
                    ) : (
                      <span aria-hidden="true">🥬</span>
                    )}
                  </div>
                  <div className="cart-item-content">
                    <div className="cart-item-title">
                      <strong>{item.productName}</strong>
                      <button
                        type="button"
                        className="remove-button"
                        onClick={() => void removeCartItem(item)}
                        aria-label={`Remove ${item.productName}`}
                      >
                        Remove
                      </button>
                    </div>
                    <span className="product-seller">{item.sellerName}</span>
                    <div className="cart-item-bottom">
                      <div className="quantity-control">
                        <button
                          type="button"
                          aria-label={`Reduce ${item.productName} quantity`}
                          onClick={() => void updateCartItem(item, -1)}
                          disabled={
                            quantityToMilli(item.quantity) <=
                            quantityToMilli(item.minimumOrderQuantity)
                          }
                        >
                          −
                        </button>
                        <span>
                          {formatQuantity(item.quantity)} {item.unit}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increase ${item.productName} quantity`}
                          onClick={() => void updateCartItem(item, 1)}
                          disabled={
                            quantityToMilli(item.quantity) +
                              quantityToMilli(item.minimumOrderQuantity) >
                            quantityToMilli(item.availableQuantity)
                          }
                        >
                          +
                        </button>
                      </div>
                      <strong>{formatNaira(item.lineTotalKobo)}</strong>
                    </div>
                    {!item.available && (
                      <span className="availability-warning">
                        No longer available in this quantity
                      </span>
                    )}
                  </div>
                </div>
              ))}
              {cartCount === 0 && (
                <div className="empty-cart">
                  <span aria-hidden="true">🧺</span>
                  <h3>Your basket is waiting</h3>
                  <p>Find something fresh to bring home.</p>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setCartOpen(false)}
                  >
                    Explore produce
                  </button>
                </div>
              )}
            </div>
            {cartCount > 0 && (
              <div className="cart-summary">
                <div className="summary-line">
                  <span>Subtotal</span>
                  <strong>{formatNaira(activeCart.subtotalKobo)}</strong>
                </div>
                <p>
                  Delivery fees are calculated from your address at checkout.
                </p>
                <button
                  type="button"
                  className="button button-primary full-width"
                  onClick={openCheckout}
                  disabled={
                    activeCart.items.some((item) => !item.available) ||
                    guestCartSyncBusy ||
                    (Boolean(session) && guestCart.items.length > 0)
                  }
                >
                  Continue to checkout <span aria-hidden="true">→</span>
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      {checkoutOpen && (
        <div
          className="overlay"
          onClick={() => setCheckoutOpen(false)}
          role="presentation"
        >
          <section
            className="checkout-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="checkout-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="dialog-heading">
              <div>
                <p className="eyebrow">ONE LAST THING</p>
                <h2 id="checkout-title">Delivery & payment</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setCheckoutOpen(false)}
                aria-label="Close checkout"
              >
                ×
              </button>
            </div>

            {checkoutError && (
              <p className="inline-error" role="alert">
                {checkoutError}
              </p>
            )}
            {checkoutNotice && (
              <p className="inline-success" role="status">
                {checkoutNotice}
              </p>
            )}

            {preparedOrder ? (
              <div className="prepared-order">
                <div className="prepared-icon" aria-hidden="true">
                  ✓
                </div>
                <h3>Your order is ready</h3>
                <p>
                  Order total{" "}
                  <strong>{formatNaira(preparedOrder.totalKobo)}</strong>
                </p>
                {preparedOrder.expiresAt && (
                  <p className="muted-copy">
                    Complete payment before{" "}
                    {new Date(preparedOrder.expiresAt).toLocaleString()}
                  </p>
                )}
              </div>
            ) : (
              <>
                <div className="checkout-block">
                  <h3>How would you like to receive your order?</h3>
                  <div className="seller-choices">
                    {sellerGroups.map((seller) => (
                      <fieldset className="seller-choice" key={seller.id}>
                        <legend>{seller.name}</legend>
                        <label className="radio-option">
                          <input
                            type="radio"
                            name={`fulfillment-${seller.id}`}
                            value="DELIVERY"
                            checked={
                              (sellerChoices[seller.id] ?? "DELIVERY") ===
                              "DELIVERY"
                            }
                            onChange={() =>
                              setSellerChoices((current) => ({
                                ...current,
                                [seller.id]: "DELIVERY",
                              }))
                            }
                          />
                          <span>
                            <strong>Deliver to me</strong>
                            <small>Fee calculated for your area</small>
                          </span>
                        </label>
                        {seller.farmGatePickup && (
                          <label className="radio-option">
                            <input
                              type="radio"
                              name={`fulfillment-${seller.id}`}
                              value="FARM_GATE_PICKUP"
                              checked={
                                sellerChoices[seller.id] === "FARM_GATE_PICKUP"
                              }
                              onChange={() =>
                                setSellerChoices((current) => ({
                                  ...current,
                                  [seller.id]: "FARM_GATE_PICKUP",
                                }))
                              }
                            />
                            <span>
                              <strong>Pick up at the farm</strong>
                              <small>
                                Coordinate collection with the grower
                              </small>
                            </span>
                          </label>
                        )}
                      </fieldset>
                    ))}
                  </div>
                </div>

                {deliveryRequired && (
                  <div className="checkout-block">
                    <div className="block-heading">
                      <h3>Delivery address</h3>
                      {addresses.length > 0 && (
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => {
                            setAddressError("");
                            setAddressFormOpen((open) => !open);
                          }}
                        >
                          {addressFormOpen ? "Choose saved address" : "Add new"}
                        </button>
                      )}
                    </div>
                    {!addressFormOpen && addresses.length > 0 && (
                      <label className="field-label">
                        Saved address
                        <select
                          value={selectedAddressId}
                          onChange={(event) =>
                            setSelectedAddressId(event.target.value)
                          }
                        >
                          {addresses.map((address) => (
                            <option key={address.id} value={address.id}>
                              {address.label || address.addressLine1} —{" "}
                              {address.city}, {address.state}
                              {address.isDefault ? " (default)" : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {addressFormOpen && (
                      <form className="address-form" onSubmit={createAddress}>
                        <div className="form-grid">
                          <label className="field-label">
                            Recipient name
                            <input
                              value={addressForm.recipient}
                              onChange={(event) =>
                                setAddressForm((current) => ({
                                  ...current,
                                  recipient: event.target.value,
                                }))
                              }
                              required
                              maxLength={120}
                            />
                          </label>
                          <label className="field-label">
                            Phone number
                            <input
                              type="tel"
                              placeholder="+2348012345678"
                              value={addressForm.phone}
                              onChange={(event) =>
                                setAddressForm((current) => ({
                                  ...current,
                                  phone: event.target.value,
                                }))
                              }
                              required
                            />
                          </label>
                        </div>
                        <label className="field-label">
                          Street address
                          <input
                            value={addressForm.addressLine1}
                            onChange={(event) =>
                              setAddressForm((current) => ({
                                ...current,
                                addressLine1: event.target.value,
                              }))
                            }
                            required
                            maxLength={200}
                          />
                        </label>
                        <div className="form-grid form-grid-three">
                          <label className="field-label">
                            City
                            <input
                              value={addressForm.city}
                              onChange={(event) =>
                                setAddressForm((current) => ({
                                  ...current,
                                  city: event.target.value,
                                }))
                              }
                              required
                              maxLength={100}
                            />
                          </label>
                          <label className="field-label">
                            State
                            <input
                              value={addressForm.state}
                              onChange={(event) =>
                                setAddressForm((current) => ({
                                  ...current,
                                  state: event.target.value,
                                }))
                              }
                              required
                              maxLength={100}
                            />
                          </label>
                          <label className="field-label">
                            LGA
                            <input
                              value={addressForm.lga}
                              onChange={(event) =>
                                setAddressForm((current) => ({
                                  ...current,
                                  lga: event.target.value,
                                }))
                              }
                              required
                              maxLength={100}
                            />
                          </label>
                        </div>
                        <p className="muted-copy">
                          Delivery is available only in areas served by the
                          grower.
                        </p>
                        {addresses.length > 0 && (
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => setAddressFormOpen(false)}
                          >
                            Use a saved address instead
                          </button>
                        )}
                        <button
                          type="submit"
                          className="button button-outline full-width"
                          disabled={addressBusy}
                        >
                          {addressBusy ? "Saving address…" : "Save address"}
                        </button>
                      </form>
                    )}
                    {addressError && (
                      <p className="inline-error" role="alert">
                        {addressError}
                      </p>
                    )}
                  </div>
                )}
              </>
            )}

            <div className="checkout-total">
              <span>{preparedOrder ? "Order total" : "Basket subtotal"}</span>
              <strong>
                {formatNaira(
                  preparedOrder?.totalKobo ?? activeCart.subtotalKobo,
                )}
              </strong>
            </div>
            <p className="payment-note">
              Secure card payment is handled by Paystack. Sangro never stores
              your card details.
            </p>
            <button
              type="button"
              className="button button-primary full-width"
              onClick={() => void submitCheckout()}
              disabled={
                checkoutBusy ||
                !activeCart.items.length ||
                guestCart.items.length > 0 ||
                (!preparedOrder &&
                  deliveryRequired &&
                  (!selectedAddressId || addressFormOpen))
              }
            >
              {checkoutBusy
                ? "Preparing secure payment…"
                : preparedOrder
                  ? "Continue to payment"
                  : "Place order & pay"}
              {!checkoutBusy && <span aria-hidden="true">→</span>}
            </button>
          </section>
        </div>
      )}

      {authOpen && !session && (
        <div className="overlay" onClick={closeAuthDialog} role="presentation">
          <section
            className="auth-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="auth-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="dialog-heading">
              <div>
                <p className="eyebrow">WELCOME TO SANGRO</p>
                <h2 id="auth-title">
                  {authMode === "sign_up" ? "Join the table." : "Welcome back."}
                </h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={closeAuthDialog}
                aria-label="Close sign-in dialog"
              >
                ×
              </button>
            </div>
            <p className="dialog-description">
              {authMode === "sign_up"
                ? "Create an account to complete checkout. Your basket will be saved."
                : "Sign in to continue to checkout or access your saved basket."}
            </p>
            <form className="auth-form" onSubmit={submitAuth}>
              {authMode === "sign_up" && (
                <div className="form-grid">
                  <label className="field-label">
                    First name
                    <input
                      name="firstName"
                      value={firstName}
                      onChange={(event) => setFirstName(event.target.value)}
                      required
                      maxLength={80}
                      autoComplete="given-name"
                    />
                  </label>
                  <label className="field-label">
                    Last name
                    <input
                      name="lastName"
                      value={lastName}
                      onChange={(event) => setLastName(event.target.value)}
                      required
                      maxLength={80}
                      autoComplete="family-name"
                    />
                  </label>
                </div>
              )}
              <label className="field-label">
                Email address
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                  autoComplete="email"
                />
              </label>
              <label className="field-label">
                Password
                <input
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  minLength={authMode === "sign_up" ? 8 : undefined}
                  autoComplete={
                    authMode === "sign_up" ? "new-password" : "current-password"
                  }
                />
              </label>
              {authError && (
                <p className="inline-error" role="alert">
                  {authError}
                </p>
              )}
              {authNotice && (
                <p className="inline-success" role="status">
                  {authNotice}
                </p>
              )}
              <button
                type="submit"
                className="button button-primary full-width"
                disabled={authBusy}
              >
                {authBusy
                  ? "Please wait…"
                  : authMode === "sign_up"
                    ? "Create account"
                    : "Sign in"}
              </button>
            </form>
            <p className="switch-auth">
              {authMode === "sign_up"
                ? "Already have an account?"
                : "New to Sangro?"}{" "}
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setAuthMode((mode) =>
                    mode === "sign_up" ? "sign_in" : "sign_up",
                  );
                  setAuthError("");
                  setAuthNotice("");
                }}
              >
                {authMode === "sign_up" ? "Sign in" : "Create an account"}
              </button>
            </p>
          </section>
        </div>
      )}

      {needsProfile && session && (
        <div className="overlay">
          <section
            className="auth-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="profile-title"
          >
            <p className="eyebrow">FINISH SETTING UP</p>
            <h2 id="profile-title">Tell us your name.</h2>
            <p className="dialog-description">
              We need this to create your buyer profile and prepare orders.
            </p>
            <form className="auth-form" onSubmit={completeProfile}>
              <div className="form-grid">
                <label className="field-label">
                  First name
                  <input
                    value={firstName}
                    onChange={(event) => setFirstName(event.target.value)}
                    required
                    maxLength={80}
                    autoComplete="given-name"
                  />
                </label>
                <label className="field-label">
                  Last name
                  <input
                    value={lastName}
                    onChange={(event) => setLastName(event.target.value)}
                    required
                    maxLength={80}
                    autoComplete="family-name"
                  />
                </label>
              </div>
              {profileError && (
                <p className="inline-error" role="alert">
                  {profileError}
                </p>
              )}
              <button
                type="submit"
                className="button button-primary full-width"
                disabled={profileBusy}
              >
                {profileBusy ? "Saving…" : "Continue"}
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

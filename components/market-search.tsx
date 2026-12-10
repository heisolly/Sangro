"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  apiRequest,
  formatNaira,
  type CursorPage,
  type Product,
} from "@/lib/marketplace";

const RECENT_SEARCHES_KEY = "sangro.recent-searches.v1";
const MAX_RECENT_SEARCHES = 5;

function readRecentSearches(): { searches: string[]; error: string } {
  try {
    const stored = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!stored) return { searches: [], error: "" };

    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) {
      return { searches: [], error: "Recent searches could not be loaded." };
    }

    return {
      searches: [
        ...new Set(
          parsed
            .filter(
              (value): value is string =>
                typeof value === "string" && value.trim().length > 0,
            )
            .map((value) => value.trim()),
        ),
      ].slice(0, MAX_RECENT_SEARCHES),
      error: "",
    };
  } catch {
    return { searches: [], error: "Recent searches could not be loaded." };
  }
}

export function MarketSearch() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [productsForQuery, setProductsForQuery] = useState("");
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [suggestionError, setSuggestionError] = useState("");
  const [storageError, setStorageError] = useState("");

  const trimmedQuery = query.trim();
  const showProducts = trimmedQuery.length >= 2;
  const matchingProducts = productsForQuery === trimmedQuery ? products : [];
  const optionCount = showProducts
    ? matchingProducts.length
    : recentSearches.length;

  useEffect(() => {
    if (!isOpen || !showProducts) return;

    let active = true;
    const timeout = window.setTimeout(() => {
      setSuggestionError("");
      const params = new URLSearchParams({ search: trimmedQuery, limit: "6" });
      void apiRequest<CursorPage<Product>>(
        `/v1/catalog/products?${params.toString()}`,
      )
        .then((page) => {
          if (active) {
            setProducts(page.items);
            setProductsForQuery(trimmedQuery);
          }
        })
        .catch((error: unknown) => {
          if (active) {
            setProducts([]);
            setSuggestionError(
              error instanceof Error
                ? error.message
                : "Product suggestions could not be loaded.",
            );
          }
        })
        .finally(() => {
          if (active) setIsLoading(false);
        });
    }, 200);

    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [isOpen, showProducts, trimmedQuery]);

  const rememberSearch = (search: string) => {
    const nextSearches = [
      search,
      ...recentSearches.filter(
        (recentSearch) => recentSearch.toLowerCase() !== search.toLowerCase(),
      ),
    ].slice(0, MAX_RECENT_SEARCHES);

    setRecentSearches(nextSearches);
    try {
      window.localStorage.setItem(
        RECENT_SEARCHES_KEY,
        JSON.stringify(nextSearches),
      );
      setStorageError("");
    } catch {
      setStorageError("Recent searches could not be saved on this device.");
    }
  };

  const submitSearch = (search: string) => {
    const nextSearch = search.trim();
    if (!nextSearch) return;

    rememberSearch(nextSearch);
    setQuery(nextSearch);
    setIsOpen(false);
    router.push(`/market?search=${encodeURIComponent(nextSearch)}#market`);
  };

  const selectProduct = (product: Product) => {
    setIsOpen(false);
    router.push(`/products/${encodeURIComponent(product.slug)}`);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" && optionCount > 0) {
      event.preventDefault();
      setIsOpen(true);
      setActiveIndex((index) => (index + 1) % optionCount);
    } else if (event.key === "ArrowUp" && optionCount > 0) {
      event.preventDefault();
      setIsOpen(true);
      setActiveIndex((index) => (index <= 0 ? optionCount - 1 : index - 1));
    } else if (event.key === "Enter" && activeIndex >= 0) {
      event.preventDefault();
      if (showProducts) {
        const product = matchingProducts[activeIndex];
        if (product) selectProduct(product);
      } else {
        const recentSearch = recentSearches[activeIndex];
        if (recentSearch) submitSearch(recentSearch);
      }
    } else if (event.key === "Escape") {
      setIsOpen(false);
      setActiveIndex(-1);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (activeIndex >= 0 && showProducts && matchingProducts[activeIndex]) {
      selectProduct(matchingProducts[activeIndex]);
      return;
    }
    if (activeIndex >= 0 && !showProducts && recentSearches[activeIndex]) {
      submitSearch(recentSearches[activeIndex]);
      return;
    }
    submitSearch(query);
  };

  return (
    <div
      className="home-market-search"
      onBlur={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          setIsOpen(false);
          setActiveIndex(-1);
        }
      }}
    >
      <form className="home-hero-search" role="search" onSubmit={handleSubmit}>
        <label className="visually-hidden" htmlFor="home-market-search">
          Search the market
        </label>
        <input
          ref={inputRef}
          id="home-market-search"
          type="text"
          inputMode="search"
          autoComplete="off"
          placeholder="Search tomatoes, rice, yam"
          value={query}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={isOpen ? "home-market-suggestions" : undefined}
          aria-activedescendant={
            activeIndex >= 0
              ? showProducts
                ? `product-suggestion-${matchingProducts[activeIndex]?.id}`
                : `recent-search-${activeIndex}`
              : undefined
          }
          onFocus={() => {
            const result = readRecentSearches();
            setRecentSearches(result.searches);
            setStorageError(result.error);
            setIsOpen(true);
          }}
          onChange={(event) => {
            const nextQuery = event.target.value;
            setQuery(nextQuery);
            setActiveIndex(-1);
            setIsLoading(nextQuery.trim().length >= 2);
            setSuggestionError("");
            setIsOpen(true);
          }}
          onKeyDown={handleKeyDown}
        />
        {query && (
          <button
            type="button"
            className="home-hero-search-clear"
            aria-label="Clear search"
            onClick={() => {
              setQuery("");
              setActiveIndex(-1);
              setIsLoading(false);
              setSuggestionError("");
              setIsOpen(true);
              inputRef.current?.focus();
            }}
          >
            <span className="material-icon" aria-hidden="true">
              close
            </span>
          </button>
        )}
        <button className="home-hero-search-button" type="submit">
          <span className="material-icon" aria-hidden="true">
            search
          </span>
          Search
        </button>
      </form>

      {isOpen && (
        <div
          className="home-search-suggestions"
          id="home-market-suggestions"
          role="listbox"
          aria-label={showProducts ? "Product suggestions" : "Recent searches"}
        >
          {showProducts ? (
            <>
              {matchingProducts.map((product, index) => {
                const image = product.images[0];
                return (
                  <button
                    className="home-search-suggestion"
                    id={`product-suggestion-${product.id}`}
                    key={product.id}
                    type="button"
                    role="option"
                    aria-selected={activeIndex === index}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => selectProduct(product)}
                  >
                    {image ? (
                      <Image
                        className="home-search-suggestion-image"
                        src={image.url}
                        alt=""
                        width={52}
                        height={52}
                        unoptimized
                      />
                    ) : (
                      <span
                        className="home-search-suggestion-placeholder"
                        aria-hidden="true"
                      >
                        <span className="material-icon">eco</span>
                      </span>
                    )}
                    <span className="home-search-suggestion-details">
                      <span className="home-search-suggestion-name">
                        {product.name}
                      </span>
                      <span className="home-search-suggestion-seller">
                        {product.seller.displayName || "Local grower"}
                      </span>
                    </span>
                    <span className="home-search-suggestion-price">
                      {formatNaira(product.pricePerUnitKobo)}
                      <small>/ {product.unit.toLowerCase()}</small>
                    </span>
                  </button>
                );
              })}
              {!isLoading &&
                productsForQuery === trimmedQuery &&
                !suggestionError &&
                matchingProducts.length === 0 && (
                  <p className="home-search-suggestion-status">
                    No matching produce found.
                  </p>
                )}
            </>
          ) : recentSearches.length > 0 ? (
            recentSearches.map((recentSearch, index) => (
              <button
                className="home-search-suggestion home-search-recent"
                id={`recent-search-${index}`}
                key={`${recentSearch}-${index}`}
                type="button"
                role="option"
                aria-selected={activeIndex === index}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => submitSearch(recentSearch)}
              >
                <span className="material-icon" aria-hidden="true">
                  history
                </span>
                <span>{recentSearch}</span>
              </button>
            ))
          ) : (
            <p className="home-search-suggestion-status">
              Start typing to find fresh produce.
            </p>
          )}
          {isLoading && (
            <p className="home-search-suggestion-status" role="status">
              Finding produce…
            </p>
          )}
          {suggestionError && (
            <p className="home-search-suggestion-status" role="status">
              {suggestionError}
            </p>
          )}
          {storageError && (
            <p className="home-search-suggestion-status" role="status">
              {storageError}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

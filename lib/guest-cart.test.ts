import { describe, expect, it } from "vitest";
import {
  addGuestProduct,
  emptyCart,
  mergeCartViews,
  readGuestCart,
  updateGuestCartItem,
} from "./guest-cart";
import type { Cart, Product } from "./marketplace";

const product: Product = {
  id: "product-1",
  seller: { id: "seller-1", displayName: "Green Acres" },
  category: { id: "category-1", name: "Vegetables", slug: "vegetables" },
  name: "Tomatoes",
  slug: "tomatoes",
  description: null,
  unit: "KG",
  pricePerUnitKobo: "125050",
  minimumOrderQuantity: "0.5",
  availableStock: "2",
  harvestDate: null,
  bestBeforeDate: null,
  images: [{ id: "image-1", url: "/tomatoes.jpg", altText: null }],
};

describe("guest cart", () => {
  it("adds products at their minimum quantity and totals with integer kobo", () => {
    const cart = addGuestProduct(emptyCart(), product);

    expect(cart.items).toHaveLength(1);
    expect(cart.items[0].quantity).toBe("0.5");
    expect(cart.items[0].lineTotalKobo).toBe("62525");
    expect(cart.subtotalKobo).toBe("62525");
  });

  it("rejects quantities above available stock", () => {
    const cart = addGuestProduct(emptyCart(), product);
    const incremented = updateGuestCartItem(cart, cart.items[0].id, 1);
    expect(incremented.items[0].quantity).toBe("1");
    expect(() =>
      updateGuestCartItem(incremented, incremented.items[0].id, 3),
    ).toThrow("not enough stock");
  });

  it("merges guest and account baskets without duplicating a product", () => {
    const guest = addGuestProduct(emptyCart(), product);
    const account: Cart = {
      ...guest,
      cartId: "account-cart",
      items: [
        {
          ...guest.items[0],
          id: "account-item",
          quantity: "1.5",
          lineTotalKobo: "187575",
        },
      ],
      subtotalKobo: "187575",
    };

    const merged = mergeCartViews(account, guest);

    expect(merged.items).toHaveLength(1);
    expect(merged.items[0].id).toBe("account-item");
    expect(merged.items[0].quantity).toBe("1.5");
    expect(merged.subtotalKobo).toBe("187575");
  });

  it("normalizes persisted guest item IDs when restoring a basket", () => {
    const guest = addGuestProduct(emptyCart(), product);
    const restored = readGuestCart({
      getItem: () => JSON.stringify(guest),
    });

    expect(restored.items[0].id).toBe("guest:product-1");
  });
});

import {
  quantityToMilli,
  type Cart,
  type CartItem,
  type Product,
} from "./marketplace";

export const guestCartStorageKey = "sangro:guest-cart";

export function emptyCart(): Cart {
  return {
    cartId: null,
    items: [],
    subtotalKobo: "0",
    updatedAt: null,
  };
}

function lineTotalKobo(unitPriceKobo: string, quantity: string): string {
  const quantityMilli = BigInt(quantityToMilli(quantity));
  const numerator = BigInt(unitPriceKobo) * quantityMilli;
  return ((numerator + BigInt(999)) / BigInt(1000)).toString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isCartItem(value: unknown): value is CartItem {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.productId === "string" &&
    typeof value.sellerId === "string" &&
    typeof value.productName === "string" &&
    typeof value.sellerName === "string" &&
    typeof value.farmGatePickup === "boolean" &&
    typeof value.unit === "string" &&
    typeof value.quantity === "string" &&
    typeof value.unitPriceKobo === "string" &&
    typeof value.lineTotalKobo === "string" &&
    typeof value.minimumOrderQuantity === "string" &&
    typeof value.availableQuantity === "string" &&
    (typeof value.imageUrl === "string" || value.imageUrl === null) &&
    typeof value.available === "boolean"
  );
}

export function cartFromItems(items: CartItem[]): Cart {
  return {
    cartId: null,
    items,
    subtotalKobo: items
      .reduce(
        (total, item) => total + BigInt(item.lineTotalKobo),
        BigInt(0),
      )
      .toString(),
    updatedAt: null,
  };
}

export function asGuestCart(cart: Cart): Cart {
  return cartFromItems(
    cart.items.map((item) => ({
      ...item,
      id: `guest:${item.productId}`,
    })),
  );
}

export function createGuestCartItem(
  product: Product,
  quantity: string,
): CartItem {
  const quantityMilli = quantityToMilli(quantity);
  const availableMilli = quantityToMilli(product.availableStock);
  return {
    id: `guest:${product.id}`,
    productId: product.id,
    sellerId: product.seller.id,
    productName: product.name,
    sellerName: product.seller.displayName || "Local grower",
    farmGatePickup: false,
    unit: product.unit,
    quantity,
    unitPriceKobo: product.pricePerUnitKobo,
    lineTotalKobo: lineTotalKobo(product.pricePerUnitKobo, quantity),
    minimumOrderQuantity: product.minimumOrderQuantity,
    availableQuantity: product.availableStock,
    imageUrl: product.images[0]?.url ?? null,
    available:
      quantityMilli >= quantityToMilli(product.minimumOrderQuantity) &&
      quantityMilli <= availableMilli,
  };
}

export function addGuestProduct(cart: Cart, product: Product): Cart {
  const existing = cart.items.find((item) => item.productId === product.id);
  const nextQuantity =
    quantityToMilli(existing?.quantity ?? "0") +
    quantityToMilli(product.minimumOrderQuantity);
  if (nextQuantity > quantityToMilli(product.availableStock)) {
    throw new Error("There is not enough stock to add another minimum order.");
  }

  const item = createGuestCartItem(
    product,
    (nextQuantity / 1000).toFixed(3).replace(/\.?0+$/, ""),
  );
  return cartFromItems([
    ...cart.items.filter((cartItem) => cartItem.productId !== product.id),
    item,
  ]);
}

export function updateGuestCartItem(
  cart: Cart,
  itemId: string,
  delta: number,
): Cart {
  const item = cart.items.find((cartItem) => cartItem.id === itemId);
  if (!item) return cart;

  const nextQuantity =
    quantityToMilli(item.quantity) +
    delta * quantityToMilli(item.minimumOrderQuantity);
  const minimumQuantity = quantityToMilli(item.minimumOrderQuantity);
  if (nextQuantity < minimumQuantity) return cart;
  if (nextQuantity > quantityToMilli(item.availableQuantity)) {
    throw new Error("There is not enough stock to increase this quantity.");
  }

  const quantity = (nextQuantity / 1000)
    .toFixed(3)
    .replace(/\.?0+$/, "");
  const updatedItem = {
    ...item,
    quantity,
    lineTotalKobo: lineTotalKobo(item.unitPriceKobo, quantity),
    available: true,
  };
  return cartFromItems(
    cart.items.map((cartItem) =>
      cartItem.id === itemId ? updatedItem : cartItem,
    ),
  );
}

export function removeGuestCartItem(cart: Cart, itemId: string): Cart {
  return cartFromItems(cart.items.filter((item) => item.id !== itemId));
}

export function mergeCartViews(serverCart: Cart | null, guestCart: Cart): Cart {
  if (!serverCart) return guestCart;

  const items = new Map(
    serverCart.items.map((item) => [item.productId, item] as const),
  );
  for (const guestItem of guestCart.items) {
    const serverItem = items.get(guestItem.productId);
    if (!serverItem) {
      items.set(guestItem.productId, guestItem);
      continue;
    }

    const quantity =
      quantityToMilli(serverItem.quantity) >=
      quantityToMilli(guestItem.quantity)
        ? serverItem.quantity
        : guestItem.quantity;
    items.set(guestItem.productId, {
      ...serverItem,
      quantity,
      lineTotalKobo: lineTotalKobo(serverItem.unitPriceKobo, quantity),
      available:
        quantityToMilli(quantity) <=
          quantityToMilli(serverItem.availableQuantity) &&
        quantityToMilli(quantity) >=
          quantityToMilli(serverItem.minimumOrderQuantity),
    });
  }

  return {
    ...serverCart,
    items: [...items.values()],
    subtotalKobo: [...items.values()]
      .reduce(
        (total, item) => total + BigInt(item.lineTotalKobo),
        BigInt(0),
      )
      .toString(),
  };
}

export function readGuestCart(
  storage: Pick<Storage, "getItem">,
): Cart {
  const stored = storage.getItem(guestCartStorageKey);
  if (!stored) return emptyCart();

  const parsed: unknown = JSON.parse(stored);
  if (
    !isRecord(parsed) ||
    !Array.isArray(parsed.items) ||
    !parsed.items.every(isCartItem)
  ) {
    throw new Error("The saved basket has an invalid format.");
  }
  return asGuestCart(cartFromItems(parsed.items));
}

export function persistGuestCart(
  storage: Pick<Storage, "removeItem" | "setItem">,
  cart: Cart,
): void {
  const guestCart = asGuestCart(cart);
  if (guestCart.items.length === 0) {
    storage.removeItem(guestCartStorageKey);
    return;
  }
  storage.setItem(guestCartStorageKey, JSON.stringify(guestCart));
}

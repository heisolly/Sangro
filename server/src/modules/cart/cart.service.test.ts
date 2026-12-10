import { describe, expect, it } from "vitest";
import type { CartRepository } from "./cart.repository";
import { CartService } from "./cart.service";

const userId = "11111111-1111-4111-8111-111111111111";
const productId = "22222222-2222-4222-8222-222222222222";

describe("CartService", () => {
  it("normalizes exact quantity strings before persistence", async () => {
    let savedQuantity: string | null = null;
    const repository: CartRepository = {
      async getCart() {
        return { cartId: null, items: [], subtotalKobo: "0", updatedAt: null };
      },
      async setItem(_userId, _productId, quantity) {
        savedQuantity = quantity;
        return { cartId: null, items: [], subtotalKobo: "0", updatedAt: null };
      },
      async removeItem() {
        return { cartId: null, items: [], subtotalKobo: "0", updatedAt: null };
      },
    };
    const service = new CartService(repository);

    await service.setItem(userId, productId, { quantity: "1.2" });
    expect(savedQuantity).toBe("1.200");
  });

  it("rejects invalid quantities before database access", () => {
    let called = false;
    const repository: CartRepository = {
      async getCart() {
        return { cartId: null, items: [], subtotalKobo: "0", updatedAt: null };
      },
      async setItem() {
        called = true;
        return { cartId: null, items: [], subtotalKobo: "0", updatedAt: null };
      },
      async removeItem() {
        return { cartId: null, items: [], subtotalKobo: "0", updatedAt: null };
      },
    };
    const service = new CartService(repository);

    expect(() =>
      service.setItem(userId, productId, { quantity: "0.000" }),
    ).toThrowError(expect.objectContaining({ statusCode: 400 }));
    expect(called).toBe(false);
  });
});

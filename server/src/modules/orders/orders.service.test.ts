import { describe, expect, it } from "vitest";
import type { OrdersRepository } from "./orders.repository";
import { OrdersService } from "./orders.service";

const buyerId = "11111111-1111-4111-8111-111111111111";
const sellerId = "22222222-2222-4222-8222-222222222222";
const addressId = "33333333-3333-4333-8333-333333333333";

function createService() {
  const calls: unknown[][] = [];
  const repository: OrdersRepository = {
    async createCheckout(...args) {
      calls.push(args);
      throw new Error("recorded");
    },
    async listBuyerOrders(...args) {
      calls.push(args);
      return { items: [], nextCursor: null };
    },
    async getBuyerOrder(...args) {
      calls.push(args);
      return null;
    },
    async listSellerOrders(...args) {
      calls.push(args);
      return { items: [], nextCursor: null };
    },
    async updateSellerOrderStatus(...args) {
      calls.push(args);
      throw new Error("recorded");
    },
    async recordSellerFulfillment(...args) {
      calls.push(args);
      throw new Error("recorded");
    },
    async completeBuyerOrder(...args) {
      calls.push(args);
      throw new Error("recorded");
    },
    async expirePendingOrders(...args) {
      calls.push(args);
      return 0;
    },
  };
  return { service: new OrdersService(repository, 30), calls };
}

describe("OrdersService", () => {
  it("validates checkout fulfillment and kobo amounts before repository access", () => {
    const { service, calls } = createService();
    expect(() =>
      service.createCheckout(buyerId, "checkout-1", {
        walletAmountKobo: "1.5",
        fulfillment: [{ sellerId, method: "DELIVERY" }],
      }),
    ).toThrowError(expect.objectContaining({ statusCode: 400 }));
    expect(() =>
      service.createCheckout(buyerId, "checkout-2", {
        fulfillment: [{ sellerId, method: "DELIVERY" }],
      }),
    ).toThrowError(expect.objectContaining({ statusCode: 400 }));
    expect(calls).toHaveLength(0);
  });

  it("passes the normalized checkout and configured payment timeout to the repository", async () => {
    const { service, calls } = createService();
    await expect(
      service.createCheckout(buyerId, " checkout-3 ", {
        addressId,
        fulfillment: [{ sellerId, method: "DELIVERY" }],
      }),
    ).rejects.toThrow("recorded");

    expect(calls[0]).toEqual([
      buyerId,
      "checkout-3",
      {
        addressId,
        walletAmountKobo: "0",
        fulfillment: [{ sellerId, method: "DELIVERY" }],
      },
      30,
    ]);
  });

  it("bounds expiry batch sizes for future background workers", () => {
    const { service, calls } = createService();
    expect(() => service.expirePendingOrders(new Date(), 0)).toThrowError(
      expect.objectContaining({ statusCode: 400 }),
    );
    expect(calls).toHaveLength(0);
  });

  it("requires a complete and valid seller fulfillment report", () => {
    const { service, calls } = createService();
    expect(() =>
      service.recordSellerFulfillment(sellerId, addressId, {
        items: [
          {
            orderItemId: addressId,
            fulfilledQuantity: "-1",
          },
        ],
      }),
    ).toThrowError(expect.objectContaining({ statusCode: 400 }));
    expect(() =>
      service.recordSellerFulfillment(sellerId, addressId, {
        items: [
          { orderItemId: addressId, fulfilledQuantity: "0" },
          { orderItemId: addressId, fulfilledQuantity: "0" },
        ],
      }),
    ).toThrowError(expect.objectContaining({ statusCode: 400 }));
    expect(calls).toHaveLength(0);
  });
});

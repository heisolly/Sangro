import { describe, expect, it } from "vitest";
import type { InventoryRepository, StockView } from "./inventory.repository";
import { InventoryService } from "./inventory.service";

const stock: StockView = {
  productId: "33333333-3333-4333-8333-333333333333",
  stockOnHand: "4.000",
  stockReserved: "1.000",
  availableStock: "3.000",
};

describe("InventoryService order operation references", () => {
  it("creates stable, operation-scoped idempotency references", async () => {
    const references: string[] = [];
    const repository: InventoryRepository = {
      async receiveForSeller() {
        return stock;
      },
      async adjustForSeller() {
        return stock;
      },
      async reserve(input) {
        references.push(input.reference);
        return stock;
      },
      async release(input) {
        references.push(input.reference);
        return stock;
      },
      async commitSale(input) {
        references.push(input.reference);
        return stock;
      },
    };
    const service = new InventoryService(repository);
    const operation = {
      actorUserId: "11111111-1111-4111-8111-111111111111",
      productId: stock.productId,
      orderId: "22222222-2222-4222-8222-222222222222",
      quantity: "1.250",
      reference: "checkout-attempt-1",
    };

    await service.reserveForOrder(operation);
    await service.reserveForOrder(operation);
    await service.releaseForOrder(operation);
    await service.commitSaleForOrder(operation);

    expect(references[0]).toBe(references[1]);
    expect(new Set(references).size).toBe(3);
    expect(references.every((reference) => reference.length <= 200)).toBe(true);
    expect(
      references.some((reference) => reference.includes(operation.reference)),
    ).toBe(false);
  });

  it("rejects malformed order and quantity inputs before database access", async () => {
    let called = false;
    const repository: InventoryRepository = {
      async receiveForSeller() {
        return stock;
      },
      async adjustForSeller() {
        return stock;
      },
      async reserve() {
        called = true;
        return stock;
      },
      async release() {
        return stock;
      },
      async commitSale() {
        return stock;
      },
    };
    const service = new InventoryService(repository);

    expect(() =>
      service.reserveForOrder({
        actorUserId: "bad-id",
        productId: stock.productId,
        orderId: "22222222-2222-4222-8222-222222222222",
        quantity: "0",
        reference: "bad",
      }),
    ).toThrowError(expect.objectContaining({ statusCode: 400 }));
    expect(called).toBe(false);
  });
});

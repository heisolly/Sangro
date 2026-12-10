import { describe, expect, it } from "vitest";
import {
  CatalogQuerySchema,
  CreateProductSchema,
  UpdateProductSchema,
} from "./catalog.schemas";

const productInput = {
  categoryId: "11111111-1111-4111-8111-111111111111",
  name: "Yellow maize",
  slug: "yellow-maize",
  unit: "KG",
  pricePerUnitKobo: "250000",
  minimumOrderQuantity: "2.5",
  attributes: { moisturePercent: 11 },
};

describe("catalog input schemas", () => {
  it("keeps price in integer kobo and accepts decimal quantities as strings", () => {
    const parsed = CreateProductSchema.parse(productInput);

    expect(parsed.pricePerUnitKobo).toBe("250000");
    expect(parsed.minimumOrderQuantity).toBe("2.5");
    expect(parsed.initialStock).toBe("0");
  });

  it("rejects floating-point prices and invalid product date ranges", () => {
    expect(
      CreateProductSchema.safeParse({
        ...productInput,
        pricePerUnitKobo: "2500.50",
      }).success,
    ).toBe(false);
    expect(
      CreateProductSchema.safeParse({
        ...productInput,
        harvestDate: "2026-03-10",
        bestBeforeDate: "2026-03-09",
      }).success,
    ).toBe(false);
  });

  it("validates price filters and pagination bounds", () => {
    expect(
      CatalogQuerySchema.safeParse({
        minPriceKobo: "200",
        maxPriceKobo: "100",
      }).success,
    ).toBe(false);
    expect(() =>
      CatalogQuerySchema.safeParse({ minPriceKobo: "1.5" }),
    ).not.toThrow();
    expect(CatalogQuerySchema.safeParse({ minPriceKobo: "1.5" }).success).toBe(
      false,
    );
    expect(
      CatalogQuerySchema.parse({ minPriceKobo: "100", limit: "10" }),
    ).toMatchObject({ minPriceKobo: 100n, limit: 10, inStockOnly: false });
    expect(CatalogQuerySchema.parse({ inStockOnly: "true" }).inStockOnly).toBe(
      true,
    );
  });

  it("does not inject create-time defaults into partial product updates", () => {
    const parsed = UpdateProductSchema.parse({ name: "Yellow maize" });

    expect(parsed.attributes).toBeUndefined();
    expect(parsed.initialStock).toBeUndefined();
  });
});

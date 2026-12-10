import { describe, expect, it } from "vitest";
import { AppError } from "../../platform/errors";
import { validateCategoryAttributes } from "./attributes";

describe("category-specific product attributes", () => {
  it("accepts the simple attribute definitions used by the seed data", () => {
    expect(
      validateCategoryAttributes(
        { moisturePercent: "number" },
        { moisturePercent: 12.5 },
      ),
    ).toEqual({ moisturePercent: 12.5 });
  });

  it("rejects missing, mistyped, and unknown attributes", () => {
    for (const attributes of [
      {},
      { moisturePercent: "twelve" },
      { moisturePercent: 12, extra: true },
    ]) {
      expect(() =>
        validateCategoryAttributes({ moisturePercent: "number" }, attributes),
      ).toThrowError(AppError);
    }
  });

  it("applies optional/range/enum constraints from structured category schemas", () => {
    expect(
      validateCategoryAttributes(
        {
          ageMonths: { type: "number", min: 1, max: 120 },
          breed: { type: "string", required: false, enum: ["A", "B"] },
        },
        { ageMonths: 18, breed: "A" },
      ),
    ).toEqual({ ageMonths: 18, breed: "A" });

    expect(() =>
      validateCategoryAttributes(
        { ageMonths: { type: "number", min: 1, max: 120 } },
        { ageMonths: 0 },
      ),
    ).toThrowError(AppError);
  });

  it("fails explicitly when a stored category schema is malformed", () => {
    try {
      validateCategoryAttributes({ moisturePercent: "decimal" }, {});
      throw new Error("Expected invalid schema error");
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).statusCode).toBe(500);
    }
  });
});

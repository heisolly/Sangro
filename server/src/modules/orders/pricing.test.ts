import { describe, expect, it } from "vitest";
import { AppError } from "../../platform/errors";
import { calculateLineTotalKobo } from "../platform/money";

describe("calculateLineTotalKobo", () => {
  it("uses integer arithmetic and rounds fractional kobo up per line", () => {
    expect(calculateLineTotalKobo(1_000n, "0.333")).toBe(333n);
    expect(calculateLineTotalKobo(1n, "0.001")).toBe(1n);
    expect(calculateLineTotalKobo(200n, "1.250")).toBe(250n);
  });

  it("rejects totals outside PostgreSQL BIGINT range", () => {
    expect(() =>
      calculateLineTotalKobo(9_223_372_036_854_775_807n, "2"),
    ).toThrowError(AppError);
  });
});

import { describe, expect, it } from "vitest";
import { EnvironmentSchema } from "./environment.schema";

const developmentEnvironment = {
  NODE_ENV: "development",
  DATABASE_URL:
    "postgresql://postgres.example:password@pooler.example:6543/postgres?pgbouncer=true",
  DIRECT_URL: "postgresql://postgres:password@database.example:5432/postgres",
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "publishable-test-key",
};

describe("payment environment validation", () => {
  it("allows mock mode without Paystack keys in development", () => {
    const result = EnvironmentSchema.safeParse({
      ...developmentEnvironment,
      PAYMENTS_MODE: "mock",
      MOCK_PAYMENT_SECRET: "a".repeat(64),
    });

    expect(result.success).toBe(true);
  });

  it("rejects mock mode in production", () => {
    const result = EnvironmentSchema.safeParse({
      ...developmentEnvironment,
      NODE_ENV: "production",
      PAYMENTS_MODE: "mock",
      MOCK_PAYMENT_SECRET: "a".repeat(64),
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toContainEqual(
        expect.objectContaining({
          path: ["PAYMENTS_MODE"],
          message: "mock payments cannot be enabled in production",
        }),
      );
    }
  });

  it("requires both Paystack keys when Paystack mode is selected", () => {
    const missingKeys = EnvironmentSchema.safeParse({
      ...developmentEnvironment,
      PAYMENTS_MODE: "paystack",
    });
    const configured = EnvironmentSchema.safeParse({
      ...developmentEnvironment,
      PAYMENTS_MODE: "paystack",
      PAYSTACK_SECRET_KEY: "sk_test_key",
      PAYSTACK_PUBLIC_KEY: "pk_test_key",
    });

    expect(missingKeys.success).toBe(false);
    expect(configured.success).toBe(true);
  });
});

import { z } from "zod";

const pooledDatabaseUrl = z
  .string()
  .url()
  .refine((value) => new URL(value).port === "6543", {
    message: "must use the Supabase transaction pooler port 6543",
  })
  .refine((value) => new URL(value).searchParams.get("pgbouncer") === "true", {
    message: "must include pgbouncer=true",
  });

const directDatabaseUrl = z
  .string()
  .url()
  .refine((value) => new URL(value).port === "5432", {
    message: "must use the direct/session connection port 5432",
  });

export const EnvironmentSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    API_HOST: z.string().trim().min(1).default("0.0.0.0"),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    ORDER_PAYMENT_EXPIRY_MINUTES: z.coerce
      .number()
      .int()
      .min(1)
      .max(1440)
      .default(30),
    CORS_ORIGINS: z
      .string()
      .default("http://localhost:3000")
      .transform((value) =>
        value
          .split(",")
          .map((origin) => origin.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.string().url()).min(1)),
    DATABASE_URL: pooledDatabaseUrl,
    DIRECT_URL: directDatabaseUrl,
    SHADOW_DATABASE_URL: directDatabaseUrl.optional(),
    SUPABASE_URL: z.string().url(),
    SUPABASE_ANON_KEY: z.string().trim().min(1),
    SUPABASE_SERVICE_ROLE_KEY: z.string().trim().min(1).optional(),
    PAYMENTS_MODE: z.enum(["mock", "paystack"]).default("paystack"),
    MOCK_PAYMENT_SECRET: z.string().trim().min(32).optional(),
    PAYSTACK_SECRET_KEY: z.string().trim().min(1).optional(),
    PAYSTACK_PUBLIC_KEY: z.string().trim().min(1).optional(),
    PAYMENT_CALLBACK_URL: z.string().url().optional(),
    SENTRY_DSN: z.string().url().optional(),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "silent"])
      .default("info"),
  })
  .superRefine((environment, context) => {
    if (environment.PAYMENTS_MODE === "mock") {
      if (environment.NODE_ENV === "production") {
        context.addIssue({
          code: "custom",
          message: "mock payments cannot be enabled in production",
          path: ["PAYMENTS_MODE"],
        });
      }
      if (!environment.MOCK_PAYMENT_SECRET) {
        context.addIssue({
          code: "custom",
          message: "is required when PAYMENTS_MODE is mock",
          path: ["MOCK_PAYMENT_SECRET"],
        });
      }
      return;
    }

    if (!environment.PAYSTACK_SECRET_KEY) {
      context.addIssue({
        code: "custom",
        message: "is required when PAYMENTS_MODE is paystack",
        path: ["PAYSTACK_SECRET_KEY"],
      });
    }
    if (!environment.PAYSTACK_PUBLIC_KEY) {
      context.addIssue({
        code: "custom",
        message: "is required when PAYMENTS_MODE is paystack",
        path: ["PAYSTACK_PUBLIC_KEY"],
      });
    }
  });

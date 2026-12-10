import { z } from "zod";
import {
  NonNegativeQuantitySchema,
  PositiveQuantitySchema,
} from "../inventory/quantity";

const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

const dateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) =>
      Number.isFinite(Date.parse(`${value}T00:00:00.000Z`)) &&
      new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value,
    "Enter a valid calendar date in YYYY-MM-DD format",
  )
  .nullable()
  .optional();

function withinSignedBigIntRange(value: string): boolean {
  return /^\d+$/.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n;
}

const priceKoboSchema = z
  .string()
  .regex(/^[1-9]\d{0,18}$/, "Price must be a positive integer number of kobo")
  .refine(withinSignedBigIntRange, "Price exceeds the supported range");

const priceFilterSchema = z
  .string()
  .regex(/^\d{1,19}$/)
  .refine(withinSignedBigIntRange, "Price exceeds the supported range")
  .transform(BigInt);

const attributesSchema = z.record(z.string(), z.unknown());

export const ProductIdParamsSchema = z.object({
  productId: z.string().uuid(),
});

export const ProductSlugParamsSchema = z.object({
  slug: slugSchema,
});

const ProductFieldsSchema = z.object({
  categoryId: z.string().uuid(),
  name: z.string().trim().min(2).max(160),
  slug: slugSchema,
  description: z.string().trim().max(5000).nullable().optional(),
  unit: z.enum([
    "KG",
    "BAG",
    "CRATE",
    "PIECE",
    "LITRE",
    "TONNE",
    "BUNDLE",
    "BOX",
    "OTHER",
  ]),
  pricePerUnitKobo: priceKoboSchema,
  minimumOrderQuantity: PositiveQuantitySchema,
  harvestDate: dateOnlySchema,
  bestBeforeDate: dateOnlySchema,
  seasonStartsAt: dateOnlySchema,
  seasonEndsAt: dateOnlySchema,
  attributes: attributesSchema.optional(),
});

function hasValidDateRanges(value: {
  harvestDate?: string | null;
  bestBeforeDate?: string | null;
  seasonStartsAt?: string | null;
  seasonEndsAt?: string | null;
}): boolean {
  return (
    (!value.harvestDate ||
      !value.bestBeforeDate ||
      value.bestBeforeDate >= value.harvestDate) &&
    (!value.seasonStartsAt ||
      !value.seasonEndsAt ||
      value.seasonEndsAt >= value.seasonStartsAt)
  );
}

export const CreateProductSchema = ProductFieldsSchema.extend({
  initialStock: NonNegativeQuantitySchema.default("0"),
  attributes: attributesSchema.default({}),
}).refine(hasValidDateRanges, {
  message: "Product dates are inconsistent",
});

export const UpdateProductSchema = ProductFieldsSchema.partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one product field to update",
  })
  .refine(hasValidDateRanges, {
    message: "Product dates are inconsistent",
  });

export const CatalogQuerySchema = z
  .object({
    search: z.string().trim().min(1).max(100).optional(),
    category: slugSchema.optional(),
    sellerId: z.string().uuid().optional(),
    minPriceKobo: priceFilterSchema.optional(),
    maxPriceKobo: priceFilterSchema.optional(),
    cursor: z.string().max(256).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    inStockOnly: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
  })
  .refine(
    (value) =>
      value.minPriceKobo === undefined ||
      value.maxPriceKobo === undefined ||
      value.minPriceKobo <= value.maxPriceKobo,
    {
      message: "Minimum price must not exceed maximum price",
      path: ["minPriceKobo"],
    },
  );

export const ReviewProductSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED"]),
  reason: z.string().trim().min(5).max(500),
});

export const CreateProductImageUploadSchema = z.object({
  contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
});

export const AttachProductImageSchema = z.object({
  storagePath: z.string().min(1).max(500),
  altText: z.string().trim().max(250).nullable().optional(),
  sortOrder: z.number().int().min(0).max(100).default(0),
});

export type CreateProductInput = z.infer<typeof CreateProductSchema>;
export type UpdateProductInput = z.infer<typeof UpdateProductSchema>;
export type CatalogQuery = z.infer<typeof CatalogQuerySchema>;
export type ReviewProductInput = z.infer<typeof ReviewProductSchema>;
export type AttachProductImageInput = z.infer<typeof AttachProductImageSchema>;

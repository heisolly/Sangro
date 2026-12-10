import type {
  Prisma,
  PrismaClient,
  ProductStatus,
  ProductUnit,
} from "../../generated/prisma/client";
import { z } from "zod";
import { AppError } from "../../platform/errors";
import { milliToQuantity, quantityToMilli } from "../inventory/quantity";
import { validateCategoryAttributes } from "./attributes";
import type {
  CatalogQuery,
  AttachProductImageInput,
  CreateProductInput,
  ReviewProductInput,
  UpdateProductInput,
} from "./catalog.schemas";
import {
  decodeCategoryCursor,
  decodeProductCursor,
  encodeCursor,
} from "./pagination";

export type CategoryView = {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  description: string | null;
  attributeSchema: Prisma.JsonValue | null;
  sortOrder: number;
};

export type ProductView = {
  id: string;
  seller: { id: string; displayName: string | null };
  category: { id: string; name: string; slug: string };
  name: string;
  slug: string;
  description: string | null;
  unit: ProductUnit;
  pricePerUnitKobo: string;
  minimumOrderQuantity: string;
  stockOnHand: string;
  stockReserved: string;
  availableStock: string;
  harvestDate: string | null;
  bestBeforeDate: string | null;
  seasonStartsAt: string | null;
  seasonEndsAt: string | null;
  attributes: Record<string, unknown>;
  status: ProductStatus;
  images: {
    id: string;
    url: string;
    storagePath: string;
    altText: string | null;
    sortOrder: number;
  }[];
  createdAt: string;
  updatedAt: string;
};

export type PublicProductView = Omit<
  ProductView,
  "stockOnHand" | "stockReserved" | "status"
>;

export type LandingCatalogData = {
  categories: (Pick<CategoryView, "id" | "name" | "slug"> & {
    productCount: number;
    firstProductImageUrl: string | null;
  })[];
  freshProducts: PublicProductView[];
  categoryRows: {
    category: Pick<CategoryView, "id" | "name" | "slug">;
    products: PublicProductView[];
  }[];
};

export type CursorPage<T> = {
  items: T[];
  nextCursor: string | null;
};

export interface CatalogRepository {
  listCategories(
    cursor: string | undefined,
    limit: number,
  ): Promise<CursorPage<CategoryView>>;
  listPublicProducts(
    query: CatalogQuery,
  ): Promise<CursorPage<PublicProductView>>;
  getLandingCatalog(): Promise<LandingCatalogData>;
  getPublicProduct(slug: string): Promise<PublicProductView | null>;
  listOwnedProducts(
    userId: string,
    cursor: string | undefined,
    limit: number,
  ): Promise<CursorPage<ProductView>>;
  listPendingProducts(
    cursor: string | undefined,
    limit: number,
  ): Promise<CursorPage<ProductView>>;
  createProduct(
    userId: string,
    input: CreateProductInput,
  ): Promise<ProductView>;
  updateProduct(
    userId: string,
    productId: string,
    input: UpdateProductInput,
  ): Promise<ProductView>;
  assertProductImageUploadAllowed(
    userId: string,
    productId: string,
  ): Promise<void>;
  attachProductImage(
    userId: string,
    productId: string,
    image: AttachProductImageInput & { url: string },
  ): Promise<ProductView>;
  submitProduct(userId: string, productId: string): Promise<ProductView>;
  archiveProduct(userId: string, productId: string): Promise<void>;
  reviewProduct(
    productId: string,
    adminUserId: string,
    input: ReviewProductInput,
  ): Promise<ProductView>;
}

const categorySelect = {
  id: true,
  parentId: true,
  name: true,
  slug: true,
  description: true,
  attributeSchema: true,
  sortOrder: true,
} as const;
type CategoryRecord = Prisma.CategoryGetPayload<{
  select: typeof categorySelect;
}>;

const productInclude = {
  seller: { select: { id: true, businessName: true, farmName: true } },
  category: { select: { id: true, name: true, slug: true } },
  images: {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      url: true,
      storagePath: true,
      altText: true,
      sortOrder: true,
    },
  },
} satisfies Prisma.ProductInclude;

type ProductRecord = Prisma.ProductGetPayload<{
  include: typeof productInclude;
}>;

function dateOnly(value: Date | null): string | null {
  return value?.toISOString().slice(0, 10) ?? null;
}

function toCategoryView(category: CategoryRecord): CategoryView {
  return {
    id: category.id,
    parentId: category.parentId,
    name: category.name,
    slug: category.slug,
    description: category.description,
    attributeSchema: category.attributeSchema,
    sortOrder: category.sortOrder,
  };
}

function toProductView(product: ProductRecord): ProductView {
  const parsedAttributes = zRecordUnknown.safeParse(product.attributes);
  if (!parsedAttributes.success) {
    throw new AppError(
      500,
      "PRODUCT_ATTRIBUTES_INVALID",
      "Stored product attributes are invalid",
    );
  }
  const stockOnHand = product.stockOnHand.toString();
  const stockReserved = product.stockReserved.toString();
  const availableStock =
    quantityToMilli(stockOnHand) - quantityToMilli(stockReserved);

  return {
    id: product.id,
    seller: {
      id: product.seller.id,
      displayName: product.seller.businessName ?? product.seller.farmName,
    },
    category: product.category,
    name: product.name,
    slug: product.slug,
    description: product.description,
    unit: product.unit,
    pricePerUnitKobo: product.pricePerUnitKobo.toString(),
    minimumOrderQuantity: product.minimumOrderQuantity.toString(),
    stockOnHand,
    stockReserved,
    availableStock: milliToQuantity(availableStock),
    harvestDate: dateOnly(product.harvestDate),
    bestBeforeDate: dateOnly(product.bestBeforeDate),
    seasonStartsAt: dateOnly(product.seasonStartsAt),
    seasonEndsAt: dateOnly(product.seasonEndsAt),
    attributes: parsedAttributes.data,
    status: product.status,
    images: product.images,
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
  };
}

function toPublicProductView(product: ProductRecord): PublicProductView {
  const view = toProductView(product);
  return {
    id: view.id,
    seller: view.seller,
    category: view.category,
    name: view.name,
    slug: view.slug,
    description: view.description,
    unit: view.unit,
    pricePerUnitKobo: view.pricePerUnitKobo,
    minimumOrderQuantity: view.minimumOrderQuantity,
    availableStock: view.availableStock,
    harvestDate: view.harvestDate,
    bestBeforeDate: view.bestBeforeDate,
    seasonStartsAt: view.seasonStartsAt,
    seasonEndsAt: view.seasonEndsAt,
    attributes: view.attributes,
    images: view.images,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
  };
}

const zRecordUnknown = z.record(z.string(), z.unknown());

function toDate(value: string | null | undefined): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return new Date(`${value}T00:00:00.000Z`);
}

function buildProductData(
  input: UpdateProductInput,
  categoryId: string,
  attributes: Record<string, string | number | boolean>,
): Prisma.ProductUncheckedUpdateInput {
  return {
    categoryId,
    name: input.name,
    slug: input.slug,
    description: input.description,
    unit: input.unit,
    pricePerUnitKobo:
      input.pricePerUnitKobo === undefined
        ? undefined
        : BigInt(input.pricePerUnitKobo),
    minimumOrderQuantity: input.minimumOrderQuantity,
    harvestDate: toDate(input.harvestDate),
    bestBeforeDate: toDate(input.bestBeforeDate),
    seasonStartsAt: toDate(input.seasonStartsAt),
    seasonEndsAt: toDate(input.seasonEndsAt),
    attributes,
  };
}

function validateDateRange(
  harvestDate: string | null | undefined,
  bestBeforeDate: string | null | undefined,
  seasonStartsAt: string | null | undefined,
  seasonEndsAt: string | null | undefined,
): void {
  if (harvestDate && bestBeforeDate && bestBeforeDate < harvestDate) {
    throw new AppError(
      400,
      "INVALID_DATE_RANGE",
      "Best-before date must not precede the harvest date",
    );
  }
  if (seasonStartsAt && seasonEndsAt && seasonEndsAt < seasonStartsAt) {
    throw new AppError(
      400,
      "INVALID_DATE_RANGE",
      "Season end must not precede season start",
    );
  }
}

export class PrismaCatalogRepository implements CatalogRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listCategories(
    cursor: string | undefined,
    limit: number,
  ): Promise<CursorPage<CategoryView>> {
    const after = cursor ? decodeCategoryCursor(cursor) : undefined;
    const categories = await this.prisma.category.findMany({
      where: {
        isActive: true,
        ...(after
          ? {
              OR: [
                { sortOrder: { gt: after.sortOrder } },
                { sortOrder: after.sortOrder, id: { gt: after.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      take: limit + 1,
      select: categorySelect,
    });
    const hasMore = categories.length > limit;
    const page = categories.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map(toCategoryView),
      nextCursor:
        hasMore && last
          ? encodeCursor({ id: last.id, sortOrder: last.sortOrder })
          : null,
    };
  }

  async getLandingCatalog(): Promise<LandingCatalogData> {
    const categoryStats = await this.prisma.$queryRaw<
      {
        id: string;
        name: string;
        slug: string;
        productCount: number;
      }[]
    >`
      SELECT
        category."id" AS id,
        category."name" AS name,
        category."slug" AS slug,
        COUNT(product."id")::int AS "productCount"
      FROM "Product" AS product
      INNER JOIN "Category" AS category ON category."id" = product."categoryId"
      INNER JOIN "Seller" AS seller ON seller."id" = product."sellerId"
      WHERE product."status" = 'APPROVED'
        AND product."deletedAt" IS NULL
        AND category."isActive" = true
        AND seller."status" = 'APPROVED'
        AND seller."deletedAt" IS NULL
        AND product."stockOnHand" - product."stockReserved" >= product."minimumOrderQuantity"
        AND (product."bestBeforeDate" IS NULL OR product."bestBeforeDate" >= CURRENT_DATE)
        AND (product."seasonStartsAt" IS NULL OR product."seasonStartsAt" <= CURRENT_DATE)
        AND (product."seasonEndsAt" IS NULL OR product."seasonEndsAt" >= CURRENT_DATE)
      GROUP BY category."id", category."name", category."slug"
      ORDER BY COUNT(product."id") DESC, category."name" ASC
    `;

    const [categories, freshPage, qualifyingCategories] = await Promise.all([
      Promise.all(
        categoryStats.slice(0, 6).map(async (category) => {
          const firstProductPage = await this.listPublicProducts({
            category: category.slug,
            limit: 1,
            inStockOnly: true,
          });
          return {
            id: category.id,
            name: category.name,
            slug: category.slug,
            productCount: category.productCount,
            firstProductImageUrl:
              firstProductPage.items[0]?.images[0]?.url ?? null,
          };
        }),
      ),
      this.listPublicProducts({ limit: 8, inStockOnly: true }),
      Promise.all(
        categoryStats
          .filter((category) => category.productCount >= 4)
          .slice(0, 2)
          .map(async (category) => ({
            category: {
              id: category.id,
              name: category.name,
              slug: category.slug,
            },
            products: (
              await this.listPublicProducts({
                category: category.slug,
                limit: 5,
                inStockOnly: true,
              })
            ).items,
          })),
      ),
    ]);

    return {
      categories,
      freshProducts: freshPage.items,
      categoryRows: qualifyingCategories,
    };
  }

  async listPublicProducts(
    query: CatalogQuery,
  ): Promise<CursorPage<PublicProductView>> {
    const after = query.cursor ? decodeProductCursor(query.cursor) : undefined;
    const cursorDate = after ? new Date(after.createdAt) : null;
    const ids = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT product."id" AS id
      FROM "Product" AS product
      INNER JOIN "Category" AS category ON category."id" = product."categoryId"
      INNER JOIN "Seller" AS seller ON seller."id" = product."sellerId"
      WHERE product."status" = 'APPROVED'
        AND product."deletedAt" IS NULL
        AND category."isActive" = true
        AND seller."status" = 'APPROVED'
        AND seller."deletedAt" IS NULL
        AND (product."bestBeforeDate" IS NULL OR product."bestBeforeDate" >= CURRENT_DATE)
        AND (product."seasonStartsAt" IS NULL OR product."seasonStartsAt" <= CURRENT_DATE)
        AND (product."seasonEndsAt" IS NULL OR product."seasonEndsAt" >= CURRENT_DATE)
        AND (${query.category ?? null}::text IS NULL OR category."slug" = ${query.category ?? null}::text)
        AND (${query.sellerId ?? null}::uuid IS NULL OR product."sellerId" = ${query.sellerId ?? null}::uuid)
        AND (${query.minPriceKobo ?? null}::bigint IS NULL OR product."pricePerUnitKobo" >= ${query.minPriceKobo ?? null}::bigint)
        AND (${query.maxPriceKobo ?? null}::bigint IS NULL OR product."pricePerUnitKobo" <= ${query.maxPriceKobo ?? null}::bigint)
        AND (
          ${query.inStockOnly} = false
          OR product."stockOnHand" - product."stockReserved" >= product."minimumOrderQuantity"
        )
        AND (
          ${query.search ?? null}::text IS NULL
          OR to_tsvector(
            'simple'::regconfig,
            coalesce(product."name", '') || ' ' || coalesce(product."description", '')
          )
             @@ websearch_to_tsquery('simple', ${query.search ?? null}::text)
          OR lower(product."name") % lower(${query.search ?? null}::text)
        )
        AND (
          ${cursorDate}::timestamptz IS NULL
          OR product."createdAt" < ${cursorDate}::timestamptz
          OR (
            product."createdAt" = ${cursorDate}::timestamptz
            AND product."id" < ${after?.id ?? null}::uuid
          )
        )
      ORDER BY
        CASE
          WHEN ${query.search ?? null}::text IS NULL THEN 0
          WHEN to_tsvector(
            'simple'::regconfig,
            coalesce(product."name", '') || ' ' || coalesce(product."description", '')
          ) @@ websearch_to_tsquery('simple', ${query.search ?? null}::text) THEN 0
          ELSE 1
        END,
        similarity(lower(product."name"), lower(${query.search ?? null}::text)) DESC,
        product."createdAt" DESC,
        product."id" DESC
      LIMIT ${query.limit + 1}
    `;
    const hasMore = ids.length > query.limit;
    const pageIds = ids.slice(0, query.limit).map(({ id }) => id);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const products = pageIds.length
      ? await this.prisma.product.findMany({
          where: {
            id: { in: pageIds },
            status: "APPROVED",
            deletedAt: null,
            category: { isActive: true },
            seller: { status: "APPROVED", deletedAt: null },
            AND: [
              {
                OR: [
                  { bestBeforeDate: null },
                  { bestBeforeDate: { gte: today } },
                ],
              },
              {
                OR: [
                  { seasonStartsAt: null },
                  { seasonStartsAt: { lte: today } },
                ],
              },
              {
                OR: [{ seasonEndsAt: null }, { seasonEndsAt: { gte: today } }],
              },
            ],
          },
          include: productInclude,
        })
      : [];
    const byId = new Map(products.map((product) => [product.id, product]));
    const page = pageIds.flatMap((id) => {
      const product = byId.get(id);
      return product ? [toPublicProductView(product)] : [];
    });
    const last = page.at(-1);
    return {
      items: page,
      nextCursor:
        hasMore && last
          ? encodeCursor({
              id: last.id,
              createdAt: last.createdAt,
            })
          : null,
    };
  }

  async getPublicProduct(slug: string): Promise<PublicProductView | null> {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const product = await this.prisma.product.findFirst({
      where: {
        slug,
        status: "APPROVED",
        deletedAt: null,
        category: { isActive: true },
        seller: { status: "APPROVED", deletedAt: null },
        AND: [
          {
            OR: [{ bestBeforeDate: null }, { bestBeforeDate: { gte: today } }],
          },
          {
            OR: [{ seasonStartsAt: null }, { seasonStartsAt: { lte: today } }],
          },
          { OR: [{ seasonEndsAt: null }, { seasonEndsAt: { gte: today } }] },
        ],
      },
      include: productInclude,
    });
    if (!product) return null;
    validateDateRange(
      dateOnly(product.harvestDate) ?? undefined,
      dateOnly(product.bestBeforeDate) ?? undefined,
      dateOnly(product.seasonStartsAt) ?? undefined,
      dateOnly(product.seasonEndsAt) ?? undefined,
    );
    return toPublicProductView(product);
  }

  async listOwnedProducts(
    userId: string,
    cursor: string | undefined,
    limit: number,
  ): Promise<CursorPage<ProductView>> {
    const after = cursor ? decodeProductCursor(cursor) : undefined;
    const products = await this.prisma.product.findMany({
      where: {
        deletedAt: null,
        seller: { is: { userId } },
        ...(after
          ? {
              OR: [
                { createdAt: { lt: new Date(after.createdAt) } },
                {
                  createdAt: new Date(after.createdAt),
                  id: { lt: after.id },
                },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      include: productInclude,
    });
    const hasMore = products.length > limit;
    const page = products.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map(toProductView),
      nextCursor:
        hasMore && last
          ? encodeCursor({
              id: last.id,
              createdAt: last.createdAt.toISOString(),
            })
          : null,
    };
  }

  async listPendingProducts(
    cursor: string | undefined,
    limit: number,
  ): Promise<CursorPage<ProductView>> {
    const after = cursor ? decodeProductCursor(cursor) : undefined;
    const products = await this.prisma.product.findMany({
      where: {
        status: "PENDING_APPROVAL",
        deletedAt: null,
        ...(after
          ? {
              OR: [
                { createdAt: { lt: new Date(after.createdAt) } },
                {
                  createdAt: new Date(after.createdAt),
                  id: { lt: after.id },
                },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      include: productInclude,
    });
    const hasMore = products.length > limit;
    const page = products.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map(toProductView),
      nextCursor:
        hasMore && last
          ? encodeCursor({
              id: last.id,
              createdAt: last.createdAt.toISOString(),
            })
          : null,
    };
  }

  async createProduct(
    userId: string,
    input: CreateProductInput,
  ): Promise<ProductView> {
    validateDateRange(
      input.harvestDate,
      input.bestBeforeDate,
      input.seasonStartsAt,
      input.seasonEndsAt,
    );
    const product = await this.prisma.$transaction(async (transaction) => {
      const seller = await transaction.seller.findFirst({
        where: { userId, status: "APPROVED", deletedAt: null },
        select: { id: true },
      });
      if (!seller) {
        throw new AppError(
          403,
          "SELLER_NOT_APPROVED",
          "An approved seller account is required to list products",
        );
      }
      const category = await transaction.category.findFirst({
        where: { id: input.categoryId, isActive: true },
        select: { attributeSchema: true },
      });
      if (!category) {
        throw new AppError(
          400,
          "CATEGORY_UNAVAILABLE",
          "Category is unavailable",
        );
      }
      const attributes = validateCategoryAttributes(
        category.attributeSchema,
        input.attributes,
      );
      const created = await transaction.product.create({
        data: {
          sellerId: seller.id,
          categoryId: input.categoryId,
          name: input.name,
          slug: input.slug,
          description: input.description,
          unit: input.unit,
          pricePerUnitKobo: BigInt(input.pricePerUnitKobo),
          minimumOrderQuantity: input.minimumOrderQuantity,
          harvestDate: toDate(input.harvestDate),
          bestBeforeDate: toDate(input.bestBeforeDate),
          seasonStartsAt: toDate(input.seasonStartsAt),
          seasonEndsAt: toDate(input.seasonEndsAt),
          attributes,
          stockOnHand: input.initialStock,
          status: "DRAFT",
        },
        include: productInclude,
      });
      if (quantityToMilli(input.initialStock) > 0n) {
        await transaction.inventoryMovement.create({
          data: {
            productId: created.id,
            actorUserId: userId,
            movementType: "STOCK_RECEIVED",
            quantity: input.initialStock,
            reference: `product:${created.id}:initial-stock`,
            reason: "Initial stock received during product creation",
          },
        });
      }
      return created;
    });
    return toProductView(product);
  }

  async updateProduct(
    userId: string,
    productId: string,
    input: UpdateProductInput,
  ): Promise<ProductView> {
    const product = await this.prisma.$transaction(async (transaction) => {
      const current = await transaction.product.findFirst({
        where: {
          id: productId,
          deletedAt: null,
          seller: { is: { userId, status: "APPROVED", deletedAt: null } },
        },
        include: { category: { select: { attributeSchema: true } } },
      });
      if (!current) {
        throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
      }
      if (current.status === "ARCHIVED") {
        throw new AppError(
          409,
          "PRODUCT_ARCHIVED",
          "Archived products cannot be edited",
        );
      }

      const categoryId = input.categoryId ?? current.categoryId;
      const category =
        categoryId === current.categoryId
          ? current.category
          : await transaction.category.findFirst({
              where: { id: categoryId, isActive: true },
              select: { attributeSchema: true },
            });
      if (!category) {
        throw new AppError(
          400,
          "CATEGORY_UNAVAILABLE",
          "Category is unavailable",
        );
      }
      const storedAttributes = input.attributes ?? current.attributes;
      const attributes = validateCategoryAttributes(
        category.attributeSchema,
        storedAttributes,
      );

      const mergedDates = {
        harvestDate:
          input.harvestDate !== undefined
            ? input.harvestDate
            : dateOnly(current.harvestDate),
        bestBeforeDate:
          input.bestBeforeDate !== undefined
            ? input.bestBeforeDate
            : dateOnly(current.bestBeforeDate),
        seasonStartsAt:
          input.seasonStartsAt !== undefined
            ? input.seasonStartsAt
            : dateOnly(current.seasonStartsAt),
        seasonEndsAt:
          input.seasonEndsAt !== undefined
            ? input.seasonEndsAt
            : dateOnly(current.seasonEndsAt),
      };
      validateDateRange(
        mergedDates.harvestDate,
        mergedDates.bestBeforeDate,
        mergedDates.seasonStartsAt,
        mergedDates.seasonEndsAt,
      );

      const nextStatus =
        current.status === "APPROVED"
          ? "PENDING_APPROVAL"
          : current.status === "REJECTED"
            ? "DRAFT"
            : current.status;
      const updated = await transaction.product.update({
        where: { id: productId },
        data: {
          ...buildProductData(
            { ...mergedDates, ...input },
            categoryId,
            attributes,
          ),
          status: nextStatus,
          rejectionReason:
            nextStatus === "DRAFT" ? null : current.rejectionReason,
          approvedAt:
            nextStatus === "PENDING_APPROVAL" ? null : current.approvedAt,
          approvedByUserId:
            nextStatus === "PENDING_APPROVAL" ? null : current.approvedByUserId,
        },
        include: productInclude,
      });
      return updated;
    });
    return toProductView(product);
  }

  async assertProductImageUploadAllowed(
    userId: string,
    productId: string,
  ): Promise<void> {
    const product = await this.prisma.product.findFirst({
      where: {
        id: productId,
        deletedAt: null,
        status: { not: "ARCHIVED" },
        seller: { is: { userId, status: "APPROVED", deletedAt: null } },
      },
      select: { id: true },
    });
    if (!product) {
      throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
    }

    const imageCount = await this.prisma.productImage.count({
      where: { productId },
    });
    if (imageCount >= 8) {
      throw new AppError(
        409,
        "IMAGE_LIMIT_REACHED",
        "A product can have at most 8 images",
      );
    }
  }

  async attachProductImage(
    userId: string,
    productId: string,
    image: AttachProductImageInput & { url: string },
  ): Promise<ProductView> {
    if (!image.storagePath.startsWith(`${userId}/${productId}/`)) {
      throw new AppError(
        403,
        "IMAGE_PATH_FORBIDDEN",
        "Image path does not belong to this seller and product",
      );
    }

    const product = await this.prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw<{ id: string }[]>`
        SELECT product."id" AS id
        FROM "Product" AS product
        WHERE product."id" = ${productId}::uuid
        FOR UPDATE
      `;
      const current = await transaction.product.findFirst({
        where: {
          id: productId,
          deletedAt: null,
          status: { not: "ARCHIVED" },
          seller: { is: { userId, status: "APPROVED", deletedAt: null } },
        },
        select: { id: true, status: true },
      });
      if (!current) {
        throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
      }

      const existing = await transaction.productImage.findFirst({
        where: { productId, storagePath: image.storagePath },
      });
      if (!existing) {
        const imageCount = await transaction.productImage.count({
          where: { productId },
        });
        if (imageCount >= 8) {
          throw new AppError(
            409,
            "IMAGE_LIMIT_REACHED",
            "A product can have at most 8 images",
          );
        }
        await transaction.productImage.create({
          data: {
            productId,
            url: image.url,
            storagePath: image.storagePath,
            altText: image.altText,
            sortOrder: image.sortOrder,
          },
        });
      }

      if (current.status === "APPROVED") {
        await transaction.product.update({
          where: { id: productId },
          data: {
            status: "PENDING_APPROVAL",
            approvedAt: null,
            approvedByUserId: null,
          },
        });
      }
      return transaction.product.findUniqueOrThrow({
        where: { id: productId },
        include: productInclude,
      });
    });
    return toProductView(product);
  }

  async submitProduct(userId: string, productId: string): Promise<ProductView> {
    const product = await this.prisma.$transaction(async (transaction) => {
      const current = await transaction.product.findFirst({
        where: {
          id: productId,
          deletedAt: null,
          seller: { is: { userId, status: "APPROVED", deletedAt: null } },
        },
        select: {
          id: true,
          status: true,
          category: { select: { attributeSchema: true, isActive: true } },
          attributes: true,
        },
      });
      if (!current) {
        throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
      }
      if (current.status !== "DRAFT" && current.status !== "REJECTED") {
        throw new AppError(
          409,
          "INVALID_PRODUCT_TRANSITION",
          "Only draft or rejected products can be submitted",
        );
      }
      if (!current.category.isActive) {
        throw new AppError(
          400,
          "CATEGORY_UNAVAILABLE",
          "Category is unavailable",
        );
      }
      validateCategoryAttributes(
        current.category.attributeSchema,
        current.attributes,
      );
      const update = await transaction.product.updateMany({
        where: {
          id: current.id,
          status: current.status,
          deletedAt: null,
          seller: { is: { userId, status: "APPROVED", deletedAt: null } },
        },
        data: {
          status: "PENDING_APPROVAL",
          rejectionReason: null,
        },
      });
      if (update.count !== 1) {
        throw new AppError(
          409,
          "PRODUCT_STATUS_CHANGED",
          "Product status changed while submission was in progress",
        );
      }
      return transaction.product.findUniqueOrThrow({
        where: { id: current.id },
        include: productInclude,
      });
    });
    return toProductView(product);
  }

  async archiveProduct(userId: string, productId: string): Promise<void> {
    const result = await this.prisma.product.updateMany({
      where: {
        id: productId,
        deletedAt: null,
        stockOnHand: 0,
        stockReserved: 0,
        seller: { is: { userId, status: "APPROVED", deletedAt: null } },
      },
      data: { status: "ARCHIVED", deletedAt: new Date() },
    });
    if (result.count === 1) return;

    const product = await this.prisma.product.findFirst({
      where: {
        id: productId,
        deletedAt: null,
        seller: { is: { userId } },
      },
      select: { id: true },
    });
    if (!product) {
      throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
    }
    throw new AppError(
      409,
      "STOCK_REMAINS",
      "Reduce stock to zero and release all reservations before archiving",
    );
  }

  async reviewProduct(
    productId: string,
    adminUserId: string,
    input: ReviewProductInput,
  ): Promise<ProductView> {
    const product = await this.prisma.$transaction(async (transaction) => {
      const current = await transaction.product.findFirst({
        where: { id: productId, deletedAt: null },
        select: { id: true, status: true, rejectionReason: true },
      });
      if (!current) {
        throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
      }
      if (current.status !== "PENDING_APPROVAL") {
        throw new AppError(
          409,
          "INVALID_PRODUCT_TRANSITION",
          "Only pending products can be reviewed",
        );
      }
      const update = await transaction.product.updateMany({
        where: {
          id: productId,
          status: "PENDING_APPROVAL",
          deletedAt: null,
        },
        data: {
          status: input.status,
          approvedAt: input.status === "APPROVED" ? new Date() : null,
          approvedByUserId: input.status === "APPROVED" ? adminUserId : null,
          rejectionReason: input.status === "REJECTED" ? input.reason : null,
        },
      });
      if (update.count !== 1) {
        throw new AppError(
          409,
          "PRODUCT_STATUS_CHANGED",
          "Product status changed while moderation was in progress",
        );
      }
      const updated = await transaction.product.findUniqueOrThrow({
        where: { id: productId },
        include: productInclude,
      });
      await transaction.adminAuditLog.create({
        data: {
          actorUserId: adminUserId,
          action: `PRODUCT_${input.status}`,
          entityType: "Product",
          entityId: productId,
          reason: input.reason,
          before: { status: current.status },
          after: { status: updated.status },
        },
      });
      return updated;
    });
    return toProductView(product);
  }
}

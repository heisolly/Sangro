import type { FastifyInstance } from "fastify";
import { requireAppUser, requireRole } from "../../platform/auth";
import { AppError, parseInput } from "../../platform/errors";
import {
  CatalogQuerySchema,
  AttachProductImageSchema,
  CreateProductImageUploadSchema,
  CreateProductSchema,
  ProductIdParamsSchema,
  ProductSlugParamsSchema,
  ReviewProductSchema,
  UpdateProductSchema,
} from "./catalog.schemas";
import type { CatalogRepository } from "./catalog.repository";
import type { ProductImageStorage } from "./product-image-storage";
import { z } from "zod";

const OwnedProductsQuerySchema = z.object({
  cursor: z.string().max(256).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const ReviewProductParamsSchema = z.object({
  productId: z.string().uuid(),
});

export function registerPublicCatalogRoutes(
  app: FastifyInstance,
  repository: CatalogRepository,
): void {
  app.get("/v1/catalog/categories", async (request) => {
    const query = parseInput(OwnedProductsQuerySchema, request.query);
    return repository.listCategories(query.cursor, query.limit);
  });

  app.get("/v1/catalog/landing", async () => {
    return repository.getLandingCatalog();
  });

  app.get("/v1/catalog/products", async (request) => {
    const query = parseInput(CatalogQuerySchema, request.query);
    return repository.listPublicProducts(query);
  });

  app.get("/v1/catalog/products/:slug", async (request) => {
    const { slug } = parseInput(ProductSlugParamsSchema, request.params);
    const product = await repository.getPublicProduct(slug);
    if (!product)
      throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
    return product;
  });
}

export function registerSellerCatalogRoutes(
  app: FastifyInstance,
  repository: CatalogRepository,
  imageStorage: ProductImageStorage | null,
): void {
  app.get(
    "/seller/products",
    { preHandler: requireRole("SELLER") },
    async (request) => {
      const user = requireAppUser(request);
      const query = parseInput(OwnedProductsQuerySchema, request.query);
      return repository.listOwnedProducts(user.id, query.cursor, query.limit);
    },
  );

  app.post(
    "/seller/products",
    { preHandler: requireRole("SELLER") },
    async (request, reply) => {
      const user = requireAppUser(request);
      const input = parseInput(CreateProductSchema, request.body);
      const product = await repository.createProduct(user.id, input);
      return reply.code(201).send(product);
    },
  );

  app.get(
    "/admin/products/pending",
    { preHandler: requireRole("ADMIN") },
    async (request) => {
      const query = parseInput(OwnedProductsQuerySchema, request.query);
      return repository.listPendingProducts(query.cursor, query.limit);
    },
  );

  app.patch(
    "/seller/products/:productId",
    { preHandler: requireRole("SELLER") },
    async (request) => {
      const user = requireAppUser(request);
      const { productId } = parseInput(ProductIdParamsSchema, request.params);
      const input = parseInput(UpdateProductSchema, request.body);
      return repository.updateProduct(user.id, productId, input);
    },
  );

  app.post(
    "/seller/products/:productId/images/upload-url",
    { preHandler: requireRole("SELLER") },
    async (request) => {
      const user = requireAppUser(request);
      const { productId } = parseInput(ProductIdParamsSchema, request.params);
      const { contentType } = parseInput(
        CreateProductImageUploadSchema,
        request.body,
      );
      if (!imageStorage) {
        throw new AppError(
          503,
          "IMAGE_STORAGE_NOT_CONFIGURED",
          "Product image uploads are not configured",
        );
      }
      await repository.assertProductImageUploadAllowed(user.id, productId);
      return imageStorage.createUploadUrl(user.id, productId, contentType);
    },
  );

  app.post(
    "/seller/products/:productId/images",
    { preHandler: requireRole("SELLER") },
    async (request, reply) => {
      const user = requireAppUser(request);
      const { productId } = parseInput(ProductIdParamsSchema, request.params);
      const input = parseInput(AttachProductImageSchema, request.body);
      if (!imageStorage) {
        throw new AppError(
          503,
          "IMAGE_STORAGE_NOT_CONFIGURED",
          "Product image uploads are not configured",
        );
      }
      if (!input.storagePath.startsWith(`${user.id}/${productId}/`)) {
        throw new AppError(
          403,
          "IMAGE_PATH_FORBIDDEN",
          "Image path does not belong to this seller and product",
        );
      }
      await repository.assertProductImageUploadAllowed(user.id, productId);
      const url = await imageStorage.getPublicUrl(input.storagePath);
      const product = await repository.attachProductImage(user.id, productId, {
        ...input,
        url,
      });
      return reply.code(201).send(product);
    },
  );

  app.post(
    "/seller/products/:productId/submit",
    { preHandler: requireRole("SELLER") },
    async (request) => {
      const user = requireAppUser(request);
      const { productId } = parseInput(ProductIdParamsSchema, request.params);
      return repository.submitProduct(user.id, productId);
    },
  );

  app.delete(
    "/seller/products/:productId",
    { preHandler: requireRole("SELLER") },
    async (request, reply) => {
      const user = requireAppUser(request);
      const { productId } = parseInput(ProductIdParamsSchema, request.params);
      await repository.archiveProduct(user.id, productId);
      return reply.code(204).send();
    },
  );

  app.patch(
    "/admin/products/:productId/review",
    { preHandler: requireRole("ADMIN") },
    async (request) => {
      const admin = requireAppUser(request);
      const { productId } = parseInput(
        ReviewProductParamsSchema,
        request.params,
      );
      const input = parseInput(ReviewProductSchema, request.body);
      return repository.reviewProduct(productId, admin.id, input);
    },
  );
}

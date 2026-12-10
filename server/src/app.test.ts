import { afterAll, describe, expect, it } from "vitest";
import { buildApp } from "./app";
import { AppError } from "./platform/errors";
import type { AuthenticatedAppUser } from "./platform/auth";
import type { SellersRepository } from "./modules/sellers/sellers.repository";
import type { UsersRepository } from "./modules/users/users.repository";
import type { CatalogRepository } from "./modules/catalog/catalog.repository";
import type { InventoryRepository } from "./modules/inventory/inventory.repository";
import { InventoryService } from "./modules/inventory/inventory.service";
import type { CartRepository } from "./modules/cart/cart.repository";
import { CartService } from "./modules/cart/cart.service";
import type { OrdersRepository } from "./modules/orders/orders.repository";
import { OrdersService } from "./modules/orders/orders.service";
import type { AdminRepository } from "./modules/admin/admin.repository";
import type { AdminAuditLogQuery } from "./modules/admin/admin.schemas";
import type { WalletLedgerService } from "./modules/wallet/wallet.service";

const profile = {
  id: "22222222-2222-4222-8222-222222222222",
  email: "buyer@example.test",
  firstName: "Test",
  lastName: "Buyer",
  phone: null,
  roles: ["BUYER"] as const,
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
};

const appUser: AuthenticatedAppUser = {
  id: profile.id,
  authId: "11111111-1111-4111-8111-111111111111",
  email: profile.email,
  roles: ["BUYER"],
  deleted: false,
};
const adminAppUser: AuthenticatedAppUser = {
  id: "66666666-6666-4666-8666-666666666666",
  authId: "77777777-7777-4777-8777-777777777777",
  email: "admin@example.test",
  roles: ["ADMIN"],
  deleted: false,
};
const webhookRequests: { body: string; signature: string | undefined }[] = [];
const adminAuditQueries: AdminAuditLogQuery[] = [];
const adminAdjustments: Parameters<WalletLedgerService["adjustForAdmin"]>[0][] =
  [];

const usersRepository: UsersRepository = {
  async findByAuthId(authId) {
    if (authId === adminAppUser.authId) return adminAppUser;
    return authId === appUser.authId ? appUser : null;
  },
  async findProfile() {
    return profile;
  },
  async ensureProfile(input) {
    return { ...profile, email: input.email };
  },
  async updateProfile() {
    return profile;
  },
  async listAddresses() {
    return [];
  },
  async createAddress() {
    throw new Error("Not used in this test");
  },
  async setDefaultAddress() {
    return null;
  },
  async deleteAddress() {},
};

const sellersRepository: SellersRepository = {
  async findForUser() {
    return null;
  },
  async apply() {
    throw new Error("Not used in this test");
  },
  async review() {
    throw new Error("Not used in this test");
  },
};

const catalogRepository: CatalogRepository = {
  async listCategories() {
    return { items: [], nextCursor: null };
  },
  async listPublicProducts() {
    return { items: [], nextCursor: null };
  },
  async getLandingCatalog() {
    return { categories: [], freshProducts: [], categoryRows: [] };
  },
  async getPublicProduct() {
    return null;
  },
  async listOwnedProducts() {
    return { items: [], nextCursor: null };
  },
  async listPendingProducts() {
    return { items: [], nextCursor: null };
  },
  async createProduct() {
    throw new Error("Not used in this test");
  },
  async updateProduct() {
    throw new Error("Not used in this test");
  },
  async assertProductImageUploadAllowed() {},
  async attachProductImage() {
    throw new Error("Not used in this test");
  },
  async submitProduct() {
    throw new Error("Not used in this test");
  },
  async archiveProduct() {},
  async reviewProduct() {
    throw new Error("Not used in this test");
  },
};

const inventoryRepository: InventoryRepository = {
  async receiveForSeller() {
    throw new Error("Not used in this test");
  },
  async adjustForSeller() {
    throw new Error("Not used in this test");
  },
  async reserve() {
    throw new Error("Not used in this test");
  },
  async release() {
    throw new Error("Not used in this test");
  },
  async commitSale() {
    throw new Error("Not used in this test");
  },
};

const cartRepository: CartRepository = {
  async getCart() {
    return { cartId: null, items: [], subtotalKobo: "0", updatedAt: null };
  },
  async setItem() {
    return { cartId: null, items: [], subtotalKobo: "0", updatedAt: null };
  },
  async removeItem() {
    return { cartId: null, items: [], subtotalKobo: "0", updatedAt: null };
  },
};

const ordersRepository: OrdersRepository = {
  async createCheckout() {
    throw new Error("Not used in this test");
  },
  async listBuyerOrders() {
    return { items: [], nextCursor: null };
  },
  async getBuyerOrder() {
    return null;
  },
  async listSellerOrders() {
    return { items: [], nextCursor: null };
  },
  async updateSellerOrderStatus() {
    throw new Error("Not used in this test");
  },
  async recordSellerFulfillment() {
    throw new Error("Not used in this test");
  },
  async completeBuyerOrder() {
    throw new Error("Not used in this test");
  },
  async expirePendingOrders() {
    return 0;
  },
};

const adminRepository: AdminRepository = {
  async listAuditLogs(query) {
    adminAuditQueries.push(query);
    return { items: [], nextCursor: null };
  },
};

const app = buildApp({
  corsOrigins: ["http://localhost:3000"],
  tokenVerifier: {
    async verify(token) {
      if (token === "new-token") {
        return {
          authId: "44444444-4444-4444-8444-444444444444",
          email: "new@example.test",
        };
      }
      if (token === "admin-token") {
        return { authId: adminAppUser.authId, email: adminAppUser.email };
      }
      if (token === "provider-down") {
        throw new Error("Auth service unavailable");
      }
      if (token !== "valid-token") {
        throw new AppError(401, "UNAUTHENTICATED", "Invalid token");
      }
      return { authId: appUser.authId, email: appUser.email };
    },
  },
  usersRepository,
  sellersRepository,
  catalogRepository,
  productImageStorage: null,
  inventoryService: new InventoryService(inventoryRepository),
  cartService: new CartService(cartRepository),
  ordersService: new OrdersService(ordersRepository),
  paymentsService: {
    async startPayment() {
      throw new Error("Not used in this test");
    },
    async verifyPayment() {
      throw new Error("Not used in this test");
    },
    async handleWebhook(rawBody, signature) {
      webhookRequests.push({ body: rawBody.toString("utf8"), signature });
    },
  },
  adminRepository,
  walletService: {
    async adjustForAdmin(input) {
      adminAdjustments.push(input);
      return {
        id: "88888888-8888-4888-8888-888888888888",
        userId: input.userId,
        type: input.direction,
        reason: "ADMIN_ADJUSTMENT",
        amountKobo: input.amountKobo,
        balanceAfterKobo: "100",
        reference: input.reference,
        orderGroupId: null,
        orderId: null,
        adminUserId: input.adminUserId,
        note: input.note,
        createdAt: new Date(0).toISOString(),
      };
    },
  },
  logLevel: "silent",
});

afterAll(async () => {
  await app.close();
});

describe("health route", () => {
  it("returns an unauthenticated liveness response without database access", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/health",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });

  it("allows public catalog requests without authentication", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/v1/catalog/categories",
    });
    const landingResponse = await app.inject({
      method: "GET",
      url: "/v1/catalog/landing",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ items: [], nextCursor: null });
    expect(landingResponse.statusCode).toBe(200);
    expect(landingResponse.json()).toEqual({
      categories: [],
      freshProducts: [],
      categoryRows: [],
    });
  });

  it("serves the buyer cart and validates checkout input", async () => {
    const cartResponse = await app.inject({
      method: "GET",
      url: "/v1/cart",
      headers: { authorization: "Bearer valid-token" },
    });
    const checkoutResponse = await app.inject({
      method: "POST",
      url: "/v1/checkout",
      headers: { authorization: "Bearer valid-token" },
      payload: {},
    });

    expect(cartResponse.statusCode).toBe(200);
    expect(cartResponse.json().items).toEqual([]);
    expect(checkoutResponse.statusCode).toBe(400);
    expect(checkoutResponse.json().error.code).toBe("VALIDATION_ERROR");
  });
});

describe("Paystack webhook route", () => {
  it("passes the exact raw body and signature without requiring a user token", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/webhooks/paystack",
      headers: {
        "content-type": "application/json",
        "x-paystack-signature": "test-signature",
      },
      payload: '{"event":"charge.success","data":{"reference":"ref-1"}}',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ received: true });
    expect(webhookRequests.at(-1)).toEqual({
      body: '{"event":"charge.success","data":{"reference":"ref-1"}}',
      signature: "test-signature",
    });
  });
});

describe("authenticated routes", () => {
  it("rejects requests without a bearer token", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/v1/users/me",
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("UNAUTHENTICATED");
  });

  it("rejects invalid tokens", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/v1/users/me",
      headers: { authorization: "Bearer invalid-token" },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("UNAUTHENTICATED");
  });

  it("reports auth-provider failures as temporary service errors", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/v1/users/me",
      headers: { authorization: "Bearer provider-down" },
    });

    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("AUTH_PROVIDER_UNAVAILABLE");
  });

  it("denies buyer access to admin seller review", async () => {
    const response = await app.inject({
      method: "PATCH",
      url: "/v1/admin/sellers/33333333-3333-4333-8333-333333333333/review",
      headers: { authorization: "Bearer valid-token" },
      payload: { status: "APPROVED", reason: "Valid review reason" },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("FORBIDDEN");
  });

  it("restricts audit-log access to administrators and applies query filters", async () => {
    const denied = await app.inject({
      method: "GET",
      url: "/v1/admin/audit-logs",
      headers: { authorization: "Bearer valid-token" },
    });
    const allowed = await app.inject({
      method: "GET",
      url: "/v1/admin/audit-logs?limit=5&entityType=Wallet",
      headers: { authorization: "Bearer admin-token" },
    });

    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe("FORBIDDEN");
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json()).toEqual({ items: [], nextCursor: null });
    expect(adminAuditQueries.at(-1)).toMatchObject({
      limit: 5,
      entityType: "Wallet",
    });
  });

  it("derives wallet adjustment actor from admin auth and requires idempotency", async () => {
    const noKey = await app.inject({
      method: "POST",
      url: "/v1/admin/wallet-adjustments",
      headers: { authorization: "Bearer admin-token" },
      payload: {
        userId: appUser.id,
        amountKobo: "500",
        direction: "CREDIT",
        note: "Approved support case",
      },
    });
    const forgedActor = await app.inject({
      method: "POST",
      url: "/v1/admin/wallet-adjustments",
      headers: {
        authorization: "Bearer admin-token",
        "idempotency-key": "support-case-forged",
      },
      payload: {
        userId: appUser.id,
        amountKobo: "500",
        direction: "CREDIT",
        note: "Approved support case",
        adminUserId: appUser.id,
      },
    });
    const adjusted = await app.inject({
      method: "POST",
      url: "/v1/admin/wallet-adjustments",
      headers: {
        authorization: "Bearer admin-token",
        "idempotency-key": "support-case-123",
      },
      payload: {
        userId: appUser.id,
        amountKobo: "500",
        direction: "CREDIT",
        note: "Approved support case",
      },
    });

    expect(noKey.statusCode).toBe(400);
    expect(noKey.json().error.code).toBe("VALIDATION_ERROR");
    expect(forgedActor.statusCode).toBe(400);
    expect(forgedActor.json().error.code).toBe("VALIDATION_ERROR");
    expect(adjusted.statusCode).toBe(200);
    expect(adminAdjustments).toHaveLength(1);
    expect(adminAdjustments.at(-1)).toMatchObject({
      userId: appUser.id,
      amountKobo: "500",
      direction: "CREDIT",
      adminUserId: adminAppUser.id,
      reference: "admin-wallet-adjustment:support-case-123",
    });
  });

  it("denies buyers access to seller product management", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/v1/seller/products",
      headers: { authorization: "Bearer valid-token" },
      payload: {},
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("FORBIDDEN");
  });

  it("denies buyers access to seller orders", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/v1/seller/orders",
      headers: { authorization: "Bearer valid-token" },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("FORBIDDEN");
  });

  it("does not reveal order groups owned by another buyer", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/v1/orders/55555555-5555-4555-8555-555555555555",
      headers: { authorization: "Bearer valid-token" },
    });

    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe("ORDER_NOT_FOUND");
  });

  it("does not reveal or modify an address owned by another user", async () => {
    const response = await app.inject({
      method: "PUT",
      url: "/v1/users/me/addresses/55555555-5555-4555-8555-555555555555/default",
      headers: { authorization: "Bearer valid-token" },
    });

    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe("NOT_FOUND");
  });

  it("creates a profile from the verified Supabase identity", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/v1/users/me",
      headers: { authorization: "Bearer new-token" },
      payload: { firstName: "Test", lastName: "Buyer" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().email).toBe("new@example.test");
    expect(response.json().roles).toEqual(["BUYER"]);
  });
});

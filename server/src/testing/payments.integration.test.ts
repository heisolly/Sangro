import { randomUUID, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import dotenv from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";
import { PrismaInventoryRepository } from "../modules/inventory/inventory.repository";
import { PrismaOrdersRepository } from "../modules/orders/orders.repository";
import { OrdersService } from "../modules/orders/orders.service";
import { MockPaymentProvider } from "../modules/payments/mock-payment.provider";
import { PrismaPaymentsRepository } from "../modules/payments/payments.repository";
import { PaymentsService } from "../modules/payments/payments.service";
import type { PaymentProviderApi } from "../modules/payments/payment-provider";
import { PrismaWalletLedgerRepository } from "../modules/wallet/wallet.repository";

dotenv.config({ path: ".env.test", quiet: true });

function getSupabaseProjectRef(connectionString: string): string | null {
  try {
    const url = new URL(connectionString);
    if (
      url.protocol !== "postgresql:" ||
      url.port !== "6543" ||
      url.searchParams.get("pgbouncer") !== "true" ||
      !url.hostname.endsWith(".pooler.supabase.com")
    ) {
      return null;
    }
    return (
      decodeURIComponent(url.username).match(
        /^postgres\.([a-z0-9]{20})$/i,
      )?.[1] ?? null
    );
  } catch {
    return null;
  }
}

function requireTestDatabaseUrl(): string {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("Hosted integration tests require NODE_ENV=test.");
  }
  const connectionString = process.env.SUPABASE_TEST_DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "Set SUPABASE_TEST_DATABASE_URL to the hosted Supabase TEST transaction-pooler URL; there is no DATABASE_URL fallback.",
    );
  }
  const testProjectRef = getSupabaseProjectRef(connectionString);
  if (!testProjectRef) {
    throw new Error(
      "SUPABASE_TEST_DATABASE_URL must use the Supabase TEST transaction pooler on port 6543 with pgbouncer=true.",
    );
  }
  if (existsSync(".env.development")) {
    const development = dotenv.parse(
      readFileSync(".env.development", "utf8"),
    ).DATABASE_URL;
    if (development && getSupabaseProjectRef(development) === testProjectRef) {
      throw new Error(
        "The integration test database points to the same Supabase project as .env.development.",
      );
    }
  }
  return connectionString;
}

const testDatabaseUrl = requireTestDatabaseUrl();
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: testDatabaseUrl }),
});

type MarketplaceFixture = {
  id: string;
  buyerIds: string[];
  sellerUserId: string;
  sellerId: string;
  categoryId: string;
  productId: string;
};

const fixtures: MarketplaceFixture[] = [];

async function createMarketplaceFixture(
  buyerCount: number,
  stockOnHand: number,
): Promise<MarketplaceFixture> {
  const fixture: MarketplaceFixture = {
    id: randomUUID(),
    buyerIds: Array.from({ length: buyerCount }, () => randomUUID()),
    sellerUserId: randomUUID(),
    sellerId: randomUUID(),
    categoryId: randomUUID(),
    productId: randomUUID(),
  };
  fixtures.push(fixture);

  try {
    await prisma.$transaction(async (transaction) => {
      const users = [
        {
          id: fixture.sellerUserId,
          supabaseAuthId: randomUUID(),
          email: `seller-${fixture.id}@integration.invalid`,
          firstName: "Test",
          lastName: "Seller",
        },
        ...fixture.buyerIds.map((id, index) => ({
          id,
          supabaseAuthId: randomUUID(),
          email: `buyer-${index}-${fixture.id}@integration.invalid`,
          firstName: "Test",
          lastName: "Buyer",
        })),
      ];
      for (const user of users) {
        await transaction.user.create({ data: user });
      }

      const pickupAddress = await transaction.address.create({
        data: {
          userId: fixture.sellerUserId,
          recipient: "Test Seller",
          phone: "+2348000000000",
          addressLine1: "1 Test Farm Road",
          city: "Test City",
          state: "Lagos",
        },
      });
      await transaction.seller.create({
        data: {
          id: fixture.sellerId,
          userId: fixture.sellerUserId,
          farmName: `Test Farm ${fixture.id}`,
          status: "APPROVED",
          farmGatePickup: true,
          pickupAddressId: pickupAddress.id,
          approvedAt: new Date(),
        },
      });
      await transaction.category.create({
        data: {
          id: fixture.categoryId,
          name: `Integration Produce ${fixture.id}`,
          slug: `integration-produce-${fixture.id}`,
        },
      });
      await transaction.product.create({
        data: {
          id: fixture.productId,
          sellerId: fixture.sellerId,
          categoryId: fixture.categoryId,
          name: "Integration Maize",
          slug: `integration-maize-${fixture.id}`,
          unit: "KG",
          pricePerUnitKobo: 5_000n,
          minimumOrderQuantity: "1",
          stockOnHand: stockOnHand.toString(),
          status: "APPROVED",
          approvedAt: new Date(),
        },
      });

      for (const buyerId of fixture.buyerIds) {
        const cart = await transaction.cart.create({
          data: { userId: buyerId },
          select: { id: true },
        });
        await transaction.cartItem.create({
          data: {
            cartId: cart.id,
            productId: fixture.productId,
            quantity: "1",
          },
        });
      }
    });
  } catch (error) {
    await cleanupFixture(fixture);
    throw error;
  }

  return fixture;
}

async function cleanupFixture(fixture: MarketplaceFixture): Promise<void> {
  const userIds = [...fixture.buyerIds, fixture.sellerUserId];
  await prisma.$transaction(async (transaction) => {
    const groups = await transaction.orderGroup.findMany({
      where: { buyerId: { in: fixture.buyerIds } },
      select: { id: true },
    });
    const groupIds = groups.map((group) => group.id);
    const orders = await transaction.order.findMany({
      where: { orderGroupId: { in: groupIds } },
      select: { id: true },
    });
    const orderIds = orders.map((order) => order.id);
    const payments = await transaction.payment.findMany({
      where: { orderGroupId: { in: groupIds } },
      select: { id: true },
    });
    const paymentIds = payments.map((payment) => payment.id);
    const deliveries = await transaction.delivery.findMany({
      where: { orderId: { in: orderIds } },
      select: { id: true },
    });
    const deliveryIds = deliveries.map((delivery) => delivery.id);
    const carts = await transaction.cart.findMany({
      where: { userId: { in: fixture.buyerIds } },
      select: { id: true },
    });
    const cartIds = carts.map((cart) => cart.id);
    const wallets = await transaction.wallet.findMany({
      where: { userId: { in: userIds } },
      select: { id: true },
    });
    const walletIds = wallets.map((wallet) => wallet.id);

    await transaction.refund.deleteMany({
      where: { paymentId: { in: paymentIds } },
    });
    await transaction.payment.deleteMany({
      where: { id: { in: paymentIds } },
    });
    await transaction.walletReservation.deleteMany({
      where: { orderGroupId: { in: groupIds } },
    });
    await transaction.walletEntry.deleteMany({
      where: { walletId: { in: walletIds } },
    });
    await transaction.inventoryMovement.deleteMany({
      where: { productId: fixture.productId },
    });
    await transaction.deliveryEvent.deleteMany({
      where: { deliveryId: { in: deliveryIds } },
    });
    await transaction.delivery.deleteMany({
      where: { id: { in: deliveryIds } },
    });
    await transaction.orderStatusEvent.deleteMany({
      where: { orderId: { in: orderIds } },
    });
    await transaction.orderItem.deleteMany({
      where: { orderId: { in: orderIds } },
    });
    await transaction.order.deleteMany({
      where: { id: { in: orderIds } },
    });
    await transaction.orderGroup.deleteMany({
      where: { id: { in: groupIds } },
    });
    await transaction.cartItem.deleteMany({
      where: { cartId: { in: cartIds } },
    });
    await transaction.cart.deleteMany({ where: { id: { in: cartIds } } });
    await transaction.wallet.deleteMany({ where: { id: { in: walletIds } } });
    await transaction.productImage.deleteMany({
      where: { productId: fixture.productId },
    });
    await transaction.product.deleteMany({
      where: { id: fixture.productId },
    });
    await transaction.sellerDeliveryZone.deleteMany({
      where: { sellerId: fixture.sellerId },
    });
    await transaction.seller.deleteMany({ where: { id: fixture.sellerId } });
    await transaction.category.deleteMany({
      where: { id: fixture.categoryId },
    });
    await transaction.address.deleteMany({
      where: { userId: { in: userIds } },
    });
    await transaction.userRoleAssignment.deleteMany({
      where: { userId: { in: userIds } },
    });
    await transaction.user.deleteMany({ where: { id: { in: userIds } } });
  });
}

function createServices(provider: PaymentProviderApi) {
  const inventory = new PrismaInventoryRepository(prisma);
  const wallet = new PrismaWalletLedgerRepository(prisma);
  const orders = new OrdersService(
    new PrismaOrdersRepository(prisma, inventory, wallet),
    30,
  );
  const payments = new PaymentsService(
    new PrismaPaymentsRepository(prisma, wallet, inventory),
    provider,
  );
  return { inventory, wallet, orders, payments };
}

async function checkout(
  fixture: MarketplaceFixture,
  buyerId: string,
  walletAmountKobo = "0",
) {
  const { orders } = createServices(
    new MockPaymentProvider(
      randomBytes(32).toString("hex"),
      "http://localhost:4000",
    ),
  );
  return orders.createCheckout(
    buyerId,
    `integration-${fixture.id}-${buyerId}`,
    {
      walletAmountKobo,
      fulfillment: [{ sellerId: fixture.sellerId, method: "FARM_GATE_PICKUP" }],
    },
  );
}

async function creditWallet(
  wallet: PrismaWalletLedgerRepository,
  fixture: MarketplaceFixture,
  buyerId: string,
  amountKobo: bigint,
): Promise<void> {
  await wallet.postEntry({
    userId: buyerId,
    type: "CREDIT",
    reason: "PROMO",
    amountKobo,
    reference: `integration:${fixture.id}:wallet-credit`,
    orderGroupId: null,
    orderId: null,
    adminUserId: null,
    note: "Integration test fixture",
  });
}

async function expectWalletLedgerBalanced(userId: string): Promise<void> {
  const wallet = await prisma.wallet.findUnique({
    where: { userId },
    select: { id: true, balanceKobo: true },
  });
  if (!wallet) {
    throw new Error("Expected a wallet for ledger reconciliation");
  }
  const entries = await prisma.walletEntry.findMany({
    where: { walletId: wallet.id },
    select: { type: true, amountKobo: true },
  });
  const ledgerBalance = entries.reduce(
    (balance, entry) =>
      balance +
      (entry.type === "CREDIT" ? entry.amountKobo : -entry.amountKobo),
    0n,
  );
  expect(ledgerBalance).toBe(wallet?.balanceKobo ?? 0n);
}

beforeAll(async () => {
  await prisma.$connect();
});

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    await cleanupFixture(fixture);
  }
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("hosted Supabase TEST payment and concurrency invariants", () => {
  it("allows exactly one of two concurrent debits against the same wallet", async () => {
    const fixture = await createMarketplaceFixture(1, 0);
    const buyerId = fixture.buyerIds[0];
    if (!buyerId) throw new Error("Test buyer fixture was not created");
    const wallet = new PrismaWalletLedgerRepository(prisma);
    await creditWallet(wallet, fixture, buyerId, 1_000n);

    const results = await Promise.allSettled(
      ["debit-a", "debit-b"].map((suffix) =>
        wallet.postEntry({
          userId: buyerId,
          type: "DEBIT",
          reason: "CHECKOUT_PAYMENT",
          amountKobo: 1_000n,
          reference: `integration:${fixture.id}:${suffix}`,
          orderGroupId: null,
          orderId: null,
          adminUserId: null,
          note: null,
        }),
      ),
    );

    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(1);
    expect(
      results.find((result) => result.status === "rejected"),
    ).toMatchObject({
      reason: { statusCode: 409 },
    });
    await expectWalletLedgerBalanced(buyerId);
    await expect(wallet.getBalance(buyerId)).resolves.toMatchObject({
      balanceKobo: "0",
    });
  });

  it("reserves the last unit for only one concurrent checkout", async () => {
    const fixture = await createMarketplaceFixture(2, 1);
    const results = await Promise.allSettled(
      fixture.buyerIds.map((buyerId) => checkout(fixture, buyerId)),
    );
    const completed = results.filter((result) => result.status === "fulfilled");
    expect(completed).toHaveLength(1);
    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(1);
    expect(
      results.find((result) => result.status === "rejected"),
    ).toMatchObject({
      reason: { statusCode: 409 },
    });
    await expect(
      prisma.orderGroup.count({
        where: { buyerId: { in: fixture.buyerIds } },
      }),
    ).resolves.toBe(1);
    const product = await prisma.product.findUniqueOrThrow({
      where: { id: fixture.productId },
      select: { stockOnHand: true, stockReserved: true },
    });
    expect(product.stockOnHand.toString()).toBe("1");
    expect(product.stockReserved.toString()).toBe("1");
  });

  it("confirms a signed mock payment idempotently and debits wallet once", async () => {
    const fixture = await createMarketplaceFixture(1, 1);
    const buyerId = fixture.buyerIds[0];
    if (!buyerId) throw new Error("Test buyer fixture was not created");
    const mockProvider = new MockPaymentProvider(
      randomBytes(32).toString("hex"),
      "http://localhost:4000",
    );
    const { wallet, orders, payments } = createServices(mockProvider);
    await creditWallet(wallet, fixture, buyerId, 10_000n);
    const group = await orders.createCheckout(
      buyerId,
      `integration-${fixture.id}-${buyerId}`,
      {
        walletAmountKobo: "2000",
        fulfillment: [
          { sellerId: fixture.sellerId, method: "FARM_GATE_PICKUP" },
        ],
      },
    );
    const started = await payments.startPayment(
      buyerId,
      { orderGroupId: group.id },
      `payment-${fixture.id}`,
    );
    if (!("reference" in started)) {
      throw new Error("Expected a card payment to be initialized");
    }
    const webhook = mockProvider.createWebhook(started.reference, "success");

    await payments.handleWebhook(webhook.rawBody, webhook.signature);
    await payments.handleWebhook(webhook.rawBody, webhook.signature);

    const [updatedGroup, payment, checkoutDebits, reservation, order] =
      await Promise.all([
        prisma.orderGroup.findUniqueOrThrow({
          where: { id: group.id },
          select: { status: true },
        }),
        prisma.payment.findUniqueOrThrow({
          where: { providerReference: started.reference },
          select: { status: true },
        }),
        prisma.walletEntry.findMany({
          where: {
            orderGroupId: group.id,
            reason: "CHECKOUT_PAYMENT",
            type: "DEBIT",
          },
        }),
        prisma.walletReservation.findUniqueOrThrow({
          where: { orderGroupId: group.id },
          select: { status: true },
        }),
        prisma.order.findFirstOrThrow({
          where: { orderGroupId: group.id },
          select: { status: true },
        }),
      ]);
    expect(updatedGroup.status).toBe("PAID");
    expect(payment.status).toBe("SUCCESS");
    expect(checkoutDebits).toHaveLength(1);
    expect(reservation.status).toBe("CONSUMED");
    expect(order.status).toBe("PAID");
    await expect(wallet.getBalance(buyerId)).resolves.toMatchObject({
      balanceKobo: "8000",
    });
    await expectWalletLedgerBalanced(buyerId);
  });

  it("rejects a bad signature and refunds a verified amount mismatch", async () => {
    const fixture = await createMarketplaceFixture(1, 1);
    const buyerId = fixture.buyerIds[0];
    if (!buyerId) throw new Error("Test buyer fixture was not created");
    const mockProvider = new MockPaymentProvider(
      randomBytes(32).toString("hex"),
      "http://localhost:4000",
    );
    const mismatchedProvider: PaymentProviderApi = {
      name: mockProvider.name,
      isConfigured: () => mockProvider.isConfigured(),
      initializeTransaction: (input) =>
        mockProvider.initializeTransaction(input),
      async verifyTransaction(reference) {
        const verified = await mockProvider.verifyTransaction(reference);
        return { ...verified, amountKobo: verified.amountKobo + 1n };
      },
      refundTransaction: (input) => mockProvider.refundTransaction(input),
      verifyWebhookSignature: (rawBody, signature) =>
        mockProvider.verifyWebhookSignature(rawBody, signature),
    };
    const { wallet, orders, payments } = createServices(mismatchedProvider);
    await creditWallet(wallet, fixture, buyerId, 10_000n);
    const group = await orders.createCheckout(
      buyerId,
      `integration-${fixture.id}-${buyerId}`,
      {
        walletAmountKobo: "2000",
        fulfillment: [
          { sellerId: fixture.sellerId, method: "FARM_GATE_PICKUP" },
        ],
      },
    );
    const started = await payments.startPayment(
      buyerId,
      { orderGroupId: group.id },
      `payment-${fixture.id}`,
    );
    if (!("reference" in started)) {
      throw new Error("Expected a card payment to be initialized");
    }
    const webhook = mockProvider.createWebhook(started.reference, "success");

    await expect(
      payments.handleWebhook(webhook.rawBody, "invalid-signature"),
    ).rejects.toMatchObject({ statusCode: 401 });
    await payments.handleWebhook(webhook.rawBody, webhook.signature);

    const [updatedGroup, payment, refund, product] = await Promise.all([
      prisma.orderGroup.findUniqueOrThrow({
        where: { id: group.id },
        select: { status: true },
      }),
      prisma.payment.findUniqueOrThrow({
        where: { providerReference: started.reference },
        select: { status: true },
      }),
      prisma.refund.findFirstOrThrow({
        where: { payment: { is: { providerReference: started.reference } } },
        select: { status: true, amountKobo: true },
      }),
      prisma.product.findUniqueOrThrow({
        where: { id: fixture.productId },
        select: { stockOnHand: true, stockReserved: true },
      }),
    ]);
    expect(updatedGroup.status).toBe("CANCELLED");
    expect(payment.status).toBe("REFUNDED");
    expect(refund.status).toBe("SUCCESS");
    expect(refund.amountKobo).toBe(3_001n);
    expect(product.stockOnHand.toString()).toBe("1");
    expect(product.stockReserved.toString()).toBe("0");
    await expect(wallet.getBalance(buyerId)).resolves.toMatchObject({
      balanceKobo: "10000",
    });
    await expectWalletLedgerBalanced(buyerId);
  });

  it("releases stock and wallet reservations after an abandoned checkout expires", async () => {
    const fixture = await createMarketplaceFixture(1, 1);
    const buyerId = fixture.buyerIds[0];
    if (!buyerId) throw new Error("Test buyer fixture was not created");
    const mockProvider = new MockPaymentProvider(
      randomBytes(32).toString("hex"),
      "http://localhost:4000",
    );
    const { wallet, orders, payments } = createServices(mockProvider);
    await creditWallet(wallet, fixture, buyerId, 10_000n);
    const group = await orders.createCheckout(
      buyerId,
      `integration-${fixture.id}-${buyerId}`,
      {
        walletAmountKobo: "2000",
        fulfillment: [
          { sellerId: fixture.sellerId, method: "FARM_GATE_PICKUP" },
        ],
      },
    );
    const started = await payments.startPayment(
      buyerId,
      { orderGroupId: group.id },
      `payment-${fixture.id}`,
    );
    if (!("reference" in started)) {
      throw new Error("Expected a card payment to be initialized");
    }
    await expect(
      orders.expirePendingOrders(new Date(Date.now() + 31 * 60_000), 100),
    ).resolves.toBe(1);

    const [updatedGroup, payment, reservation, product, checkoutDebits] =
      await Promise.all([
        prisma.orderGroup.findUniqueOrThrow({
          where: { id: group.id },
          select: { status: true },
        }),
        prisma.payment.findUniqueOrThrow({
          where: { providerReference: started.reference },
          select: { status: true },
        }),
        prisma.walletReservation.findUniqueOrThrow({
          where: { orderGroupId: group.id },
          select: { status: true },
        }),
        prisma.product.findUniqueOrThrow({
          where: { id: fixture.productId },
          select: { stockOnHand: true, stockReserved: true },
        }),
        prisma.walletEntry.findMany({
          where: {
            orderGroupId: group.id,
            reason: "CHECKOUT_PAYMENT",
            type: "DEBIT",
          },
        }),
      ]);
    expect(updatedGroup.status).toBe("CANCELLED");
    expect(payment.status).toBe("INITIATED");
    expect(reservation.status).toBe("RELEASED");
    expect(product.stockOnHand.toString()).toBe("1");
    expect(product.stockReserved.toString()).toBe("0");
    expect(checkoutDebits).toHaveLength(0);
    await expect(wallet.getBalance(buyerId)).resolves.toMatchObject({
      balanceKobo: "10000",
    });
    await expectWalletLedgerBalanced(buyerId);
  });
});

import { PgBoss } from "pg-boss";
import { buildApp } from "./app";
import { env } from "./platform/env";
import { prisma } from "./platform/prisma";
import { registerBackgroundJobs } from "./platform/background-jobs";
import { createSupabaseTokenVerifier } from "./platform/supabase-auth";
import { PrismaSellersRepository } from "./modules/sellers/sellers.repository";
import { PrismaUsersRepository } from "./modules/users/users.repository";
import { PrismaCatalogRepository } from "./modules/catalog/catalog.repository";
import { InventoryService } from "./modules/inventory/inventory.service";
import { PrismaInventoryRepository } from "./modules/inventory/inventory.repository";
import { createProductImageStorage } from "./modules/catalog/product-image-storage";
import { PrismaCartRepository } from "./modules/cart/cart.repository";
import { CartService } from "./modules/cart/cart.service";
import { PrismaOrdersRepository } from "./modules/orders/orders.repository";
import { OrdersService } from "./modules/orders/orders.service";
import { PrismaWalletLedgerRepository } from "./modules/wallet/wallet.repository";
import { PrismaPaymentsRepository } from "./modules/payments/payments.repository";
import { PaymentsService } from "./modules/payments/payments.service";
import { PaystackPaymentProvider } from "./modules/payments/paystack.provider";
import { MockPaymentProvider } from "./modules/payments/mock-payment.provider";
import { registerMockPaymentRoutes } from "./modules/payments/mock-payments.route";
import { PrismaAdminRepository } from "./modules/admin/admin.repository";
import { WalletLedgerService } from "./modules/wallet/wallet.service";

let mockPaymentProvider: MockPaymentProvider | null = null;
if (env.PAYMENTS_MODE === "mock") {
  if (!env.MOCK_PAYMENT_SECRET) {
    throw new Error("MOCK_PAYMENT_SECRET is required in mock payment mode.");
  }
  mockPaymentProvider = new MockPaymentProvider(
    env.MOCK_PAYMENT_SECRET,
    `http://localhost:${env.API_PORT}`,
  );
}
const paymentProvider =
  mockPaymentProvider ??
  new PaystackPaymentProvider(
    env.PAYSTACK_SECRET_KEY,
    env.PAYMENT_CALLBACK_URL,
  );

const inventoryRepository = new PrismaInventoryRepository(prisma);
const walletRepository = new PrismaWalletLedgerRepository(prisma);
const walletService = new WalletLedgerService(walletRepository);
const ordersService = new OrdersService(
  new PrismaOrdersRepository(prisma, inventoryRepository, walletRepository),
  env.ORDER_PAYMENT_EXPIRY_MINUTES,
);
const paymentsService = new PaymentsService(
  new PrismaPaymentsRepository(prisma, walletRepository, inventoryRepository),
  paymentProvider,
);
const app = buildApp({
  corsOrigins: env.CORS_ORIGINS,
  tokenVerifier: createSupabaseTokenVerifier(
    env.SUPABASE_URL,
    env.SUPABASE_ANON_KEY,
  ),
  usersRepository: new PrismaUsersRepository(prisma),
  sellersRepository: new PrismaSellersRepository(prisma),
  catalogRepository: new PrismaCatalogRepository(prisma),
  productImageStorage: createProductImageStorage(
    env.SUPABASE_URL,
    env.SUPABASE_SERVICE_ROLE_KEY,
  ),
  inventoryService: new InventoryService(inventoryRepository),
  cartService: new CartService(new PrismaCartRepository(prisma)),
  ordersService,
  paymentsService,
  adminRepository: new PrismaAdminRepository(prisma),
  walletService,
  logLevel: env.LOG_LEVEL,
});
if (mockPaymentProvider) {
  registerMockPaymentRoutes(
    app,
    paymentsService,
    mockPaymentProvider,
    env.PAYMENT_CALLBACK_URL ?? "http://localhost:3000/payment/callback",
  );
}

const boss = new PgBoss({
  connectionString: env.DIRECT_URL,
  application_name: "sangro-api",
});
let backgroundJobsStarted = false;

boss.on("error", (error) => {
  app.log.error({ err: error }, "Background job queue error");
});

app.addHook("onClose", async () => {
  try {
    if (backgroundJobsStarted) {
      await boss.stop({ graceful: true });
    }
  } finally {
    await prisma.$disconnect();
  }
});

async function main(): Promise<void> {
  await boss.start({ attempts: 3 });
  backgroundJobsStarted = true;
  await registerBackgroundJobs(boss, ordersService, paymentsService);
  await app.listen({
    host: env.API_HOST,
    port: env.API_PORT,
  });
}

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  app.log.info({ signal }, "Shutting down API server");
  try {
    await app.close();
  } catch (error) {
    app.log.error({ err: error }, "Failed to shut down API server cleanly");
    process.exitCode = 1;
  }
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

main().catch(async (error: unknown) => {
  app.log.error({ err: error }, "Failed to start API server");
  try {
    await app.close();
  } catch (closeError) {
    app.log.error(
      { err: closeError },
      "Failed to clean up after startup error",
    );
  }
  process.exitCode = 1;
});

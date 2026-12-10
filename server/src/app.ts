import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import type { TokenVerifier } from "./platform/auth";
import { registerAuthentication } from "./platform/auth";
import { registerErrorHandler } from "./platform/errors";
import { registerHealthRoutes } from "./modules/platform/health.route";
import { registerAdminRoutes } from "./modules/admin/admin.route";
import type { AdminRepository } from "./modules/admin/admin.repository";
import {
  registerPublicCatalogRoutes,
  registerSellerCatalogRoutes,
} from "./modules/catalog/catalog.route";
import type { CatalogRepository } from "./modules/catalog/catalog.repository";
import type { ProductImageStorage } from "./modules/catalog/product-image-storage";
import { registerInventoryRoutes } from "./modules/inventory/inventory.route";
import type { InventoryService } from "./modules/inventory/inventory.service";
import { registerCartRoutes } from "./modules/cart/cart.route";
import type { CartService } from "./modules/cart/cart.service";
import { registerOrdersRoutes } from "./modules/orders/orders.route";
import type { OrdersService } from "./modules/orders/orders.service";
import {
  registerPaymentsRoutes,
  registerPaystackWebhookRoute,
} from "./modules/payments/payments.route";
import type { PaymentsServiceApi } from "./modules/payments/payments.service";
import type { WalletLedgerService } from "./modules/wallet/wallet.service";
import { registerSellersRoutes } from "./modules/sellers/sellers.route";
import type { SellersRepository } from "./modules/sellers/sellers.repository";
import { registerUsersRoutes } from "./modules/users/users.route";
import type { UsersRepository } from "./modules/users/users.repository";

export interface AppOptions {
  corsOrigins: string[];
  tokenVerifier: TokenVerifier;
  usersRepository: UsersRepository;
  sellersRepository: SellersRepository;
  catalogRepository: CatalogRepository;
  productImageStorage: ProductImageStorage | null;
  inventoryService: InventoryService;
  cartService: CartService;
  ordersService: OrdersService;
  paymentsService: PaymentsServiceApi;
  adminRepository: AdminRepository;
  walletService: Pick<WalletLedgerService, "adjustForAdmin">;
  logLevel?: string;
}

export function buildApp(options: AppOptions) {
  const app = Fastify({
    logger: { level: options.logLevel ?? "info" },
    bodyLimit: 1_048_576,
  });

  app.register(cors, {
    origin: options.corsOrigins,
    credentials: true,
  });
  app.register(helmet);
  app.register(rateLimit, {
    max: 100,
    timeWindow: "1 minute",
  });

  registerErrorHandler(app);
  registerHealthRoutes(app);
  registerPublicCatalogRoutes(app, options.catalogRepository);
  registerPaystackWebhookRoute(app, options.paymentsService);
  const authenticate = registerAuthentication(
    app,
    options.tokenVerifier,
    options.usersRepository,
  );
  app.register(
    async (api) => {
      api.addHook("preHandler", authenticate);
      registerUsersRoutes(api, options.usersRepository);
      registerSellersRoutes(api, options.sellersRepository);
      registerSellerCatalogRoutes(
        api,
        options.catalogRepository,
        options.productImageStorage,
      );
      registerInventoryRoutes(api, options.inventoryService);
      registerCartRoutes(api, options.cartService);
      registerOrdersRoutes(api, options.ordersService);
      registerPaymentsRoutes(api, options.paymentsService);
      registerAdminRoutes(api, options.adminRepository, options.walletService);
    },
    { prefix: "/v1" },
  );

  return app;
}

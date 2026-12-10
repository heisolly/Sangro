import { createHash } from "node:crypto";
import type {
  Currency,
  DeliveryMethod,
  DeliveryStatus,
  OrderGroupStatus,
  OrderStatus,
  Prisma,
  PrismaClient,
  ProductUnit,
} from "../../generated/prisma/client";
import type { PrismaInventoryRepository } from "../inventory/inventory.repository";
import { addKobo, calculateLineTotalKobo } from "../platform/money";
import { AppError } from "../../platform/errors";
import { assertOrderTransition } from "./order-state";
import { milliToQuantity, quantityToMilli } from "../inventory/quantity";
import type { PrismaWalletLedgerRepository } from "../wallet/wallet.repository";
import type {
  CheckoutInput,
  OrderListQuery,
  SellerFulfillmentInput,
} from "./orders.schemas";

const orderDetailsInclude = {
  items: {
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
  deliveries: {
    select: {
      method: true,
      status: true,
      feeKobo: true,
      addressSnapshot: true,
      recipientName: true,
      recipientPhone: true,
    },
  },
  statusEvents: {
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      fromStatus: true,
      toStatus: true,
      reason: true,
      createdAt: true,
    },
  },
} satisfies Prisma.OrderInclude;

const orderGroupInclude = {
  orders: {
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: orderDetailsInclude,
  },
} satisfies Prisma.OrderGroupInclude;

type OrderDetailsRecord = Prisma.OrderGetPayload<{
  include: typeof orderDetailsInclude;
}>;
type OrderGroupRecord = Prisma.OrderGroupGetPayload<{
  include: typeof orderGroupInclude;
}>;

export type OrderItemView = {
  id: string;
  productId: string | null;
  productName: string;
  sellerNameSnapshot: string;
  unit: ProductUnit;
  unitPriceKobo: string;
  quantity: string;
  fulfilledQuantity: string;
  cancelledQuantity: string;
  lineTotalKobo: string;
};

export type OrderDeliveryView = {
  method: DeliveryMethod;
  status: DeliveryStatus;
  feeKobo: string;
  addressSnapshot: Prisma.JsonValue | null;
  recipientName: string | null;
  recipientPhone: string | null;
};

export type OrderView = {
  id: string;
  status: OrderStatus;
  sellerNameSnapshot: string;
  subtotalKobo: string;
  deliveryFeeKobo: string;
  totalKobo: string;
  items: OrderItemView[];
  delivery: OrderDeliveryView | null;
  statusEvents: {
    fromStatus: OrderStatus | null;
    toStatus: OrderStatus;
    reason: string | null;
    createdAt: string;
  }[];
};

export type OrderGroupView = {
  id: string;
  status: OrderGroupStatus;
  currency: Currency;
  subtotalKobo: string;
  deliveryFeeKobo: string;
  totalKobo: string;
  walletAmountKobo: string;
  cardAmountKobo: string;
  expiresAt: string | null;
  createdAt: string;
  orders: OrderView[];
};

export type CursorPage<T> = {
  items: T[];
  nextCursor: string | null;
};

export type OrderRepositoryCursor = {
  createdAt: string;
  id: string;
};

export interface OrdersRepository {
  createCheckout(
    buyerId: string,
    idempotencyKey: string,
    input: CheckoutInput,
    paymentExpiryMinutes: number,
  ): Promise<OrderGroupView>;
  listBuyerOrders(
    buyerId: string,
    query: OrderListQuery,
  ): Promise<CursorPage<OrderGroupView>>;
  getBuyerOrder(
    buyerId: string,
    orderGroupId: string,
  ): Promise<OrderGroupView | null>;
  listSellerOrders(
    sellerUserId: string,
    query: OrderListQuery,
  ): Promise<CursorPage<OrderView>>;
  updateSellerOrderStatus(
    sellerUserId: string,
    orderId: string,
    status: Extract<
      OrderStatus,
      "PROCESSING" | "SHIPPED" | "READY_FOR_PICKUP" | "DELIVERED"
    >,
  ): Promise<OrderView>;
  recordSellerFulfillment(
    sellerUserId: string,
    orderId: string,
    input: SellerFulfillmentInput,
  ): Promise<OrderView>;
  completeBuyerOrder(buyerId: string, orderId: string): Promise<OrderView>;
  expirePendingOrders(expiredBefore: Date, limit: number): Promise<number>;
}

type OrderInputLine = {
  productId: string;
  quantity: string;
  lineTotalKobo: bigint;
};

type Destination = {
  zoneId: string | null;
  method: DeliveryMethod;
  feeKobo: bigint;
  addressSnapshot: Prisma.InputJsonObject;
  recipientName: string | null;
  recipientPhone: string | null;
};

function isPrismaError(
  error: unknown,
  code: string,
): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Error && "code" in error && error.code === code;
}

function sellerName(seller: {
  businessName: string | null;
  farmName: string | null;
}): string {
  return seller.businessName ?? seller.farmName ?? "Seller";
}

function encodeCursor(value: OrderRepositoryCursor): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function decodeCursor(
  cursor: string | undefined,
): OrderRepositoryCursor | null {
  if (!cursor) return null;
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    );
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "createdAt" in parsed &&
      "id" in parsed &&
      typeof parsed.createdAt === "string" &&
      typeof parsed.id === "string" &&
      Number.isFinite(Date.parse(parsed.createdAt)) &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        parsed.id,
      )
    ) {
      return {
        createdAt: new Date(parsed.createdAt).toISOString(),
        id: parsed.id,
      };
    }
  } catch {
    // Invalid cursors are reported as client errors below.
  }
  throw new AppError(400, "INVALID_CURSOR", "The order cursor is invalid");
}

function toOrderView(order: OrderDetailsRecord): OrderView {
  return {
    id: order.id,
    status: order.status,
    sellerNameSnapshot: order.sellerNameSnapshot,
    subtotalKobo: order.subtotalKobo.toString(),
    deliveryFeeKobo: order.deliveryFeeKobo.toString(),
    totalKobo: order.totalKobo.toString(),
    items: order.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      productName: item.productName,
      sellerNameSnapshot: item.sellerNameSnapshot,
      unit: item.unit,
      unitPriceKobo: item.unitPriceKobo.toString(),
      quantity: item.quantity.toString(),
      fulfilledQuantity: item.fulfilledQuantity.toString(),
      cancelledQuantity: item.cancelledQuantity.toString(),
      lineTotalKobo: item.lineTotalKobo.toString(),
    })),
    delivery: order.deliveries[0]
      ? {
          ...order.deliveries[0],
          feeKobo: order.deliveries[0].feeKobo.toString(),
        }
      : null,
    statusEvents: order.statusEvents.map((event) => ({
      ...event,
      createdAt: event.createdAt.toISOString(),
    })),
  };
}

function toOrderGroupView(group: OrderGroupRecord): OrderGroupView {
  return {
    id: group.id,
    status: group.status,
    currency: group.currency,
    subtotalKobo: group.subtotalKobo.toString(),
    deliveryFeeKobo: group.deliveryFeeKobo.toString(),
    totalKobo: group.totalKobo.toString(),
    walletAmountKobo: group.walletAmountKobo.toString(),
    cardAmountKobo: group.cardAmountKobo.toString(),
    expiresAt: group.expiresAt?.toISOString() ?? null,
    createdAt: group.createdAt.toISOString(),
    orders: group.orders.map(toOrderView),
  };
}

function checkoutRequestHash(input: CheckoutInput): string {
  const canonicalInput = {
    addressId: input.addressId ?? null,
    walletAmountKobo: input.walletAmountKobo,
    fulfillment: [...input.fulfillment].sort((a, b) =>
      a.sellerId.localeCompare(b.sellerId),
    ),
  };
  return createHash("sha256")
    .update(JSON.stringify(canonicalInput))
    .digest("hex");
}

function scopedIdempotencyKey(buyerId: string, key: string): string {
  const keyHash = createHash("sha256").update(key).digest("hex");
  return `${buyerId}:${keyHash}`;
}

function addressSnapshot(address: {
  recipient: string;
  phone: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  state: string;
  lga: string | null;
  postalCode: string | null;
  countryCode: string;
  latitude: { toString(): string } | null;
  longitude: { toString(): string } | null;
}): Prisma.InputJsonObject {
  return {
    recipient: address.recipient,
    phone: address.phone,
    addressLine1: address.addressLine1,
    addressLine2: address.addressLine2,
    city: address.city,
    state: address.state,
    lga: address.lga,
    postalCode: address.postalCode,
    countryCode: address.countryCode,
    latitude: address.latitude?.toString() ?? null,
    longitude: address.longitude?.toString() ?? null,
  };
}

function orderGroupConflict(): AppError {
  return new AppError(
    409,
    "CHECKOUT_IDEMPOTENCY_CONFLICT",
    "This idempotency key was already used with different checkout details",
  );
}

function orderGroupForReplay(
  group: OrderGroupRecord | null,
  buyerId: string,
  requestHash: string,
): OrderGroupView {
  if (!group || group.buyerId !== buyerId) throw orderGroupConflict();
  if (group.checkoutRequestHash !== requestHash) throw orderGroupConflict();
  return toOrderGroupView(group);
}

export async function cancelPendingOrderGroupInTransaction(
  transaction: Prisma.TransactionClient,
  inventory: PrismaInventoryRepository,
  wallet: PrismaWalletLedgerRepository,
  input: { orderGroupId: string; reason: string; referencePrefix: string },
): Promise<boolean> {
  const group = await transaction.orderGroup.findFirst({
    where: { id: input.orderGroupId, status: "PENDING_PAYMENT" },
    include: {
      orders: {
        include: {
          items: { select: { productId: true, quantity: true } },
        },
      },
    },
  });
  if (!group) return false;
  if (group.orders.some((order) => order.status !== "PENDING_PAYMENT")) {
    throw new AppError(
      409,
      "ORDER_STATE_CHANGED",
      "Order state changed before cancellation",
    );
  }

  const items = group.orders.flatMap((order) =>
    order.items.map((item) => ({ ...item, orderId: order.id })),
  );
  items.sort(
    (a, b) =>
      (a.productId ?? "").localeCompare(b.productId ?? "") ||
      a.orderId.localeCompare(b.orderId),
  );
  for (const item of items) {
    if (!item.productId) continue;
    await inventory.releaseInTransaction(transaction, {
      productId: item.productId,
      orderId: item.orderId,
      actorUserId: null,
      quantity: item.quantity.toString(),
      reference: `${input.referencePrefix}:${item.orderId}:${item.productId}:release`,
      reason: input.reason,
    });
  }

  for (const order of group.orders) {
    assertOrderTransition(order.status, "CANCELLED");
    await transaction.order.update({
      where: { id: order.id },
      data: { status: "CANCELLED" },
    });
    await transaction.orderStatusEvent.create({
      data: {
        orderId: order.id,
        fromStatus: "PENDING_PAYMENT",
        toStatus: "CANCELLED",
        reason: input.reason,
      },
    });
    const delivery = await transaction.delivery.findUnique({
      where: { orderId: order.id },
      select: { id: true, status: true },
    });
    if (delivery && delivery.status !== "CANCELLED") {
      await transaction.delivery.update({
        where: { id: delivery.id },
        data: { status: "CANCELLED" },
      });
      await transaction.deliveryEvent.create({
        data: {
          deliveryId: delivery.id,
          fromStatus: delivery.status,
          toStatus: "CANCELLED",
          note: input.reason,
        },
      });
    }
  }

  await wallet.releaseCheckoutReservationInTransaction(transaction, {
    userId: group.buyerId,
    orderGroupId: group.id,
  });
  await transaction.orderGroup.update({
    where: { id: group.id },
    data: { status: "CANCELLED" },
  });
  return true;
}

export class PrismaOrdersRepository implements OrdersRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly inventory: PrismaInventoryRepository,
    private readonly wallet: PrismaWalletLedgerRepository,
  ) {}

  async createCheckout(
    buyerId: string,
    idempotencyKey: string,
    input: CheckoutInput,
    paymentExpiryMinutes: number,
  ): Promise<OrderGroupView> {
    const key = scopedIdempotencyKey(buyerId, idempotencyKey);
    const requestHash = checkoutRequestHash(input);
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const existing = await transaction.orderGroup.findUnique({
          where: { checkoutIdempotencyKey: key },
          include: orderGroupInclude,
        });
        if (existing) {
          return orderGroupForReplay(existing, buyerId, requestHash);
        }
        return this.createCheckoutInTransaction(
          transaction,
          buyerId,
          input,
          key,
          requestHash,
          paymentExpiryMinutes,
        );
      });
    } catch (error) {
      if (!isPrismaError(error, "P2002")) throw error;
      const existing = await this.prisma.orderGroup.findUnique({
        where: { checkoutIdempotencyKey: key },
        include: orderGroupInclude,
      });
      return orderGroupForReplay(existing, buyerId, requestHash);
    }
  }

  private async createCheckoutInTransaction(
    transaction: Prisma.TransactionClient,
    buyerId: string,
    input: CheckoutInput,
    idempotencyKey: string,
    requestHash: string,
    paymentExpiryMinutes: number,
  ): Promise<OrderGroupView> {
    const cart = await transaction.cart.findFirst({
      where: { userId: buyerId, status: "ACTIVE" },
      select: { id: true },
    });
    if (!cart) {
      throw new AppError(409, "CART_EMPTY", "Add products before checkout");
    }
    await transaction.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Cart" WHERE "id" = ${cart.id}::uuid FOR UPDATE
    `;

    const cartWithItems = await transaction.cart.findUnique({
      where: { id: cart.id },
      include: { items: { orderBy: [{ productId: "asc" }, { id: "asc" }] } },
    });
    if (!cartWithItems || cartWithItems.status !== "ACTIVE") {
      throw new AppError(409, "CART_CHANGED", "Cart changed during checkout");
    }
    if (cartWithItems.items.length === 0) {
      throw new AppError(409, "CART_EMPTY", "Add products before checkout");
    }
    if (cartWithItems.items.length > 100) {
      throw new AppError(
        409,
        "CART_TOO_LARGE",
        "Remove some products before checking out",
      );
    }

    const productIds = [
      ...new Set(cartWithItems.items.map((item) => item.productId)),
    ].sort();
    for (const productId of productIds) {
      await transaction.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Product" WHERE "id" = ${productId}::uuid FOR UPDATE
      `;
    }

    const products = await transaction.product.findMany({
      where: { id: { in: productIds } },
      select: {
        id: true,
        sellerId: true,
        name: true,
        unit: true,
        pricePerUnitKobo: true,
        minimumOrderQuantity: true,
        status: true,
        deletedAt: true,
        bestBeforeDate: true,
        seasonStartsAt: true,
        seasonEndsAt: true,
        stockOnHand: true,
        stockReserved: true,
        category: { select: { isActive: true } },
        seller: {
          select: {
            id: true,
            businessName: true,
            farmName: true,
            status: true,
            deletedAt: true,
            farmGatePickup: true,
            pickupAddressId: true,
          },
        },
      },
    });
    const productsById = new Map(
      products.map((product) => [product.id, product]),
    );
    if (productsById.size !== productIds.length) {
      throw new AppError(
        409,
        "PRODUCT_UNAVAILABLE",
        "A cart product is unavailable",
      );
    }
    if (
      products.some(
        (product) =>
          product.status !== "APPROVED" ||
          product.deletedAt !== null ||
          !product.category.isActive ||
          product.seller.status !== "APPROVED" ||
          product.seller.deletedAt !== null,
      )
    ) {
      throw new AppError(
        409,
        "PRODUCT_UNAVAILABLE",
        "A cart product is unavailable",
      );
    }

    const inputLines: OrderInputLine[] = cartWithItems.items.map((item) => {
      const product = productsById.get(item.productId);
      if (!product) {
        throw new AppError(
          409,
          "PRODUCT_UNAVAILABLE",
          "A cart product is unavailable",
        );
      }
      const quantity = item.quantity.toString();
      return {
        productId: item.productId,
        quantity,
        lineTotalKobo: calculateLineTotalKobo(
          product.pricePerUnitKobo,
          quantity,
        ),
      };
    });

    const sellerIds = [
      ...new Set(products.map((product) => product.sellerId)),
    ].sort();
    if (
      input.fulfillment.length !== sellerIds.length ||
      input.fulfillment.some(({ sellerId }) => !sellerIds.includes(sellerId))
    ) {
      throw new AppError(
        400,
        "INVALID_FULFILLMENT",
        "Choose one fulfillment method for every seller in the cart",
      );
    }

    const deliveryAddress = input.addressId
      ? await transaction.address.findFirst({
          where: { id: input.addressId, userId: buyerId },
        })
      : null;
    if (
      input.fulfillment.some(({ method }) => method === "DELIVERY") &&
      !deliveryAddress
    ) {
      throw new AppError(
        400,
        "INVALID_DELIVERY_ADDRESS",
        "Delivery address does not belong to this account",
      );
    }
    if (
      !input.fulfillment.some(({ method }) => method === "DELIVERY") &&
      input.addressId
    ) {
      throw new AppError(
        400,
        "UNUSED_DELIVERY_ADDRESS",
        "Do not provide a delivery address when every seller offers pickup",
      );
    }

    const productsBySeller = new Map<string, typeof products>();
    for (const product of products) {
      const sellerProducts = productsBySeller.get(product.sellerId) ?? [];
      sellerProducts.push(product);
      productsBySeller.set(product.sellerId, sellerProducts);
    }
    const fulfillmentBySeller = new Map(
      input.fulfillment.map((choice) => [choice.sellerId, choice.method]),
    );
    const destinations = new Map<string, Destination>();
    for (const sellerId of sellerIds) {
      const seller = productsBySeller.get(sellerId)?.[0]?.seller;
      if (
        !seller ||
        seller.status !== "APPROVED" ||
        seller.deletedAt !== null
      ) {
        throw new AppError(
          409,
          "SELLER_UNAVAILABLE",
          "A seller is unavailable",
        );
      }
      const method = fulfillmentBySeller.get(sellerId);
      if (!method) {
        throw new AppError(
          400,
          "INVALID_FULFILLMENT",
          "Fulfillment is incomplete",
        );
      }
      destinations.set(
        sellerId,
        await this.getDestination(transaction, seller, method, deliveryAddress),
      );
    }

    let subtotalKobo = 0n;
    const linesBySeller = new Map<string, OrderInputLine[]>();
    for (const line of inputLines) {
      const product = productsById.get(line.productId);
      if (!product) continue;
      subtotalKobo = addKobo(subtotalKobo, line.lineTotalKobo);
      const lines = linesBySeller.get(product.sellerId) ?? [];
      lines.push(line);
      linesBySeller.set(product.sellerId, lines);
    }
    let deliveryFeeKobo = 0n;
    for (const destination of destinations.values()) {
      deliveryFeeKobo = addKobo(deliveryFeeKobo, destination.feeKobo);
    }
    const totalKobo = addKobo(subtotalKobo, deliveryFeeKobo);
    const walletAmountKobo = BigInt(input.walletAmountKobo);
    if (walletAmountKobo > totalKobo) {
      throw new AppError(
        400,
        "WALLET_AMOUNT_EXCEEDS_TOTAL",
        "Wallet amount cannot exceed the checkout total",
      );
    }
    const wallet = await transaction.wallet.findUnique({
      where: { userId: buyerId },
      select: { balanceKobo: true },
    });
    if (walletAmountKobo > (wallet?.balanceKobo ?? 0n)) {
      throw new AppError(
        409,
        "INSUFFICIENT_WALLET_BALANCE",
        "Wallet balance is insufficient for the requested checkout amount",
      );
    }
    const cardAmountKobo = totalKobo - walletAmountKobo;
    const expiresAt = new Date(Date.now() + paymentExpiryMinutes * 60_000);

    const group = await transaction.orderGroup.create({
      data: {
        buyerId,
        subtotalKobo,
        deliveryFeeKobo,
        totalKobo,
        walletAmountKobo,
        cardAmountKobo,
        checkoutIdempotencyKey: idempotencyKey,
        checkoutRequestHash: requestHash,
        expiresAt,
      },
      select: { id: true },
    });

    const orderIds = new Map<string, string>();
    for (const sellerId of sellerIds) {
      const sellerProducts = productsBySeller.get(sellerId) ?? [];
      const seller = sellerProducts[0]?.seller;
      if (!seller) continue;
      const sellerLines = linesBySeller.get(sellerId) ?? [];
      let sellerSubtotal = 0n;
      for (const line of sellerLines) {
        sellerSubtotal = addKobo(sellerSubtotal, line.lineTotalKobo);
      }
      const destination = destinations.get(sellerId);
      if (!destination) {
        throw new AppError(
          500,
          "FULFILLMENT_UNAVAILABLE",
          "Fulfillment is unavailable",
        );
      }
      const order = await transaction.order.create({
        data: {
          orderGroupId: group.id,
          sellerId,
          subtotalKobo: sellerSubtotal,
          deliveryFeeKobo: destination.feeKobo,
          totalKobo: addKobo(sellerSubtotal, destination.feeKobo),
          sellerNameSnapshot: sellerName(seller),
        },
        select: { id: true },
      });
      orderIds.set(sellerId, order.id);
      await transaction.orderStatusEvent.create({
        data: {
          orderId: order.id,
          fromStatus: null,
          toStatus: "PENDING_PAYMENT",
          reason: "Order created at checkout",
        },
      });
      for (const line of sellerLines) {
        const product = productsById.get(line.productId);
        if (!product) continue;
        const productSellerName = sellerName(product.seller);
        await transaction.orderItem.create({
          data: {
            orderId: order.id,
            productId: product.id,
            productName: product.name,
            sellerNameSnapshot: productSellerName,
            unit: product.unit,
            unitPriceKobo: product.pricePerUnitKobo,
            quantity: line.quantity,
            lineTotalKobo: line.lineTotalKobo,
          },
        });
      }
      const delivery = await transaction.delivery.create({
        data: {
          orderId: order.id,
          zoneId: destination.zoneId,
          method: destination.method,
          feeKobo: destination.feeKobo,
          addressSnapshot: destination.addressSnapshot,
          recipientName: destination.recipientName,
          recipientPhone: destination.recipientPhone,
        },
        select: { id: true },
      });
      await transaction.deliveryEvent.create({
        data: {
          deliveryId: delivery.id,
          fromStatus: null,
          toStatus: "PENDING",
          note: "Delivery created with order",
        },
      });
    }

    for (const line of inputLines) {
      const product = productsById.get(line.productId);
      const orderId = product ? orderIds.get(product.sellerId) : undefined;
      if (!product || !orderId) {
        throw new AppError(
          500,
          "ORDER_CREATION_FAILED",
          "Order creation failed",
        );
      }
      await this.inventory.reserveInTransaction(transaction, {
        productId: line.productId,
        orderId,
        actorUserId: buyerId,
        quantity: line.quantity,
        reference: `checkout:${orderId}:${line.productId}:reserve`,
        reason: "Stock reserved for checkout",
      });
    }

    const converted = await transaction.cart.updateMany({
      where: { id: cart.id, status: "ACTIVE" },
      data: { status: "CONVERTED" },
    });
    if (converted.count !== 1) {
      throw new AppError(409, "CART_CHANGED", "Cart changed during checkout");
    }
    await transaction.cart.create({ data: { userId: buyerId } });

    const createdGroup = await transaction.orderGroup.findUniqueOrThrow({
      where: { id: group.id },
      include: orderGroupInclude,
    });
    return toOrderGroupView(createdGroup);
  }

  async listBuyerOrders(
    buyerId: string,
    query: OrderListQuery,
  ): Promise<CursorPage<OrderGroupView>> {
    const after = decodeCursor(query.cursor);
    const groups = await this.prisma.orderGroup.findMany({
      where: {
        buyerId,
        ...(after
          ? {
              OR: [
                { createdAt: { lt: new Date(after.createdAt) } },
                { createdAt: new Date(after.createdAt), id: { lt: after.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: query.limit + 1,
      include: orderGroupInclude,
    });
    const hasMore = groups.length > query.limit;
    const page = hasMore ? groups.slice(0, query.limit) : groups;
    return {
      items: page.map(toOrderGroupView),
      nextCursor:
        hasMore && page.length
          ? encodeCursor({
              createdAt: page[page.length - 1].createdAt.toISOString(),
              id: page[page.length - 1].id,
            })
          : null,
    };
  }

  async getBuyerOrder(
    buyerId: string,
    orderGroupId: string,
  ): Promise<OrderGroupView | null> {
    const group = await this.prisma.orderGroup.findFirst({
      where: { id: orderGroupId, buyerId },
      include: orderGroupInclude,
    });
    return group ? toOrderGroupView(group) : null;
  }

  async listSellerOrders(
    sellerUserId: string,
    query: OrderListQuery,
  ): Promise<CursorPage<OrderView>> {
    const after = decodeCursor(query.cursor);
    const orders = await this.prisma.order.findMany({
      where: {
        seller: { userId: sellerUserId },
        ...(after
          ? {
              OR: [
                { createdAt: { lt: new Date(after.createdAt) } },
                { createdAt: new Date(after.createdAt), id: { lt: after.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: query.limit + 1,
      include: orderDetailsInclude,
    });
    const hasMore = orders.length > query.limit;
    const page = hasMore ? orders.slice(0, query.limit) : orders;
    return {
      items: page.map(toOrderView),
      nextCursor:
        hasMore && page.length
          ? encodeCursor({
              createdAt: page[page.length - 1].createdAt.toISOString(),
              id: page[page.length - 1].id,
            })
          : null,
    };
  }

  recordSellerFulfillment(
    sellerUserId: string,
    orderId: string,
    input: SellerFulfillmentInput,
  ): Promise<OrderView> {
    return this.prisma.$transaction(async (transaction) => {
      const ownedOrder = await transaction.order.findFirst({
        where: { id: orderId, seller: { userId: sellerUserId } },
        select: { id: true, orderGroupId: true },
      });
      if (!ownedOrder) {
        throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      }
      await transaction.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "OrderGroup"
        WHERE "id" = ${ownedOrder.orderGroupId}::uuid
        FOR UPDATE
      `;
      await transaction.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Order" WHERE "id" = ${orderId}::uuid FOR UPDATE
      `;
      const order = await transaction.order.findFirst({
        where: { id: orderId, seller: { userId: sellerUserId } },
        select: {
          id: true,
          status: true,
          orderGroupId: true,
          deliveryFeeKobo: true,
          orderGroup: { select: { buyerId: true } },
          items: {
            select: {
              id: true,
              productId: true,
              quantity: true,
              unitPriceKobo: true,
              lineTotalKobo: true,
            },
          },
          deliveries: { select: { method: true } },
        },
      });
      if (!order) {
        throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      }
      if (order.status !== "PROCESSING") {
        throw new AppError(
          409,
          "ORDER_NOT_PROCESSING",
          "Seller fulfillment can only be recorded for processing orders",
        );
      }
      if (
        order.items.length !== input.items.length ||
        order.items.some(
          (item) => !input.items.some((line) => line.orderItemId === item.id),
        )
      ) {
        throw new AppError(
          400,
          "INVALID_FULFILLMENT_ITEMS",
          "Provide a fulfillment quantity for every order item",
        );
      }

      let totalFulfilledMilli = 0n;
      let totalCancelledMilli = 0n;
      let refundKobo = 0n;
      const fulfillment = order.items.map((item) => {
        const line = input.items.find(
          (candidate) => candidate.orderItemId === item.id,
        );
        if (!line) {
          throw new AppError(
            400,
            "INVALID_FULFILLMENT_ITEMS",
            "Provide a fulfillment quantity for every order item",
          );
        }
        const orderedMilli = quantityToMilli(item.quantity.toString());
        const fulfilledMilli = quantityToMilli(line.fulfilledQuantity);
        if (fulfilledMilli > orderedMilli) {
          throw new AppError(
            400,
            "INVALID_FULFILLED_QUANTITY",
            "Fulfilled quantity cannot exceed the ordered quantity",
          );
        }
        const cancelledMilli = orderedMilli - fulfilledMilli;
        totalFulfilledMilli += fulfilledMilli;
        totalCancelledMilli += cancelledMilli;
        const fulfilledAmount =
          fulfilledMilli === 0n
            ? 0n
            : calculateLineTotalKobo(
                item.unitPriceKobo,
                milliToQuantity(fulfilledMilli),
              );
        const cancelledAmount = item.lineTotalKobo - fulfilledAmount;
        if (cancelledAmount < 0n) {
          throw new AppError(
            500,
            "ORDER_ITEM_TOTAL_INVALID",
            "Stored order item total is invalid",
          );
        }
        refundKobo = addKobo(refundKobo, cancelledAmount);
        return {
          ...item,
          fulfilledQuantity: milliToQuantity(fulfilledMilli),
          cancelledQuantity: milliToQuantity(cancelledMilli),
          fulfilledMilli,
          cancelledMilli,
        };
      });

      const allCancelled = totalFulfilledMilli === 0n;
      if (allCancelled) refundKobo = addKobo(refundKobo, order.deliveryFeeKobo);
      for (const item of fulfillment) {
        if (item.fulfilledMilli > 0n) {
          if (!item.productId) {
            throw new AppError(
              409,
              "PRODUCT_UNAVAILABLE",
              "An order product is unavailable for stock settlement",
            );
          }
          await this.inventory.commitSaleInTransaction(transaction, {
            productId: item.productId,
            orderId: order.id,
            actorUserId: sellerUserId,
            quantity: item.fulfilledQuantity,
            reference: `fulfillment:${order.id}:${item.id}:sale`,
            reason: "Seller confirmed fulfillment",
          });
        }
        if (item.cancelledMilli > 0n) {
          if (!item.productId) {
            throw new AppError(
              409,
              "PRODUCT_UNAVAILABLE",
              "An order product is unavailable for stock settlement",
            );
          }
          await this.inventory.releaseInTransaction(transaction, {
            productId: item.productId,
            orderId: order.id,
            actorUserId: sellerUserId,
            quantity: item.cancelledQuantity,
            reference: `fulfillment:${order.id}:${item.id}:release`,
            reason: "Seller cancelled unfulfilled quantity",
          });
        }
        await transaction.orderItem.update({
          where: { id: item.id },
          data: {
            fulfilledQuantity: item.fulfilledQuantity,
            cancelledQuantity: item.cancelledQuantity,
          },
        });
      }

      if (refundKobo > 0n) {
        await this.wallet.postEntryInTransaction(transaction, {
          userId: order.orderGroup.buyerId,
          type: "CREDIT",
          reason: "CANCELLED_ORDER",
          amountKobo: refundKobo,
          reference: `seller-cancel:${order.id}`,
          orderGroupId: order.orderGroupId,
          orderId: order.id,
          adminUserId: null,
          note: allCancelled
            ? "Seller cancelled the order; refund includes delivery fee"
            : "Seller cancelled unfulfilled quantities",
        });
      }

      const nextStatus: OrderStatus = allCancelled
        ? "CANCELLED"
        : totalCancelledMilli > 0n
          ? "PARTIALLY_FULFILLED"
          : order.deliveries[0]?.method === "FARM_GATE_PICKUP"
            ? "READY_FOR_PICKUP"
            : "SHIPPED";
      assertOrderTransition(order.status, nextStatus);
      await transaction.order.update({
        where: { id: order.id },
        data: { status: nextStatus },
      });
      await transaction.orderStatusEvent.create({
        data: {
          orderId: order.id,
          actorUserId: sellerUserId,
          fromStatus: order.status,
          toStatus: nextStatus,
          reason:
            totalCancelledMilli > 0n
              ? "Seller recorded fulfilled and cancelled quantities"
              : "Seller confirmed full fulfillment",
        },
      });
      const deliveryStatus =
        nextStatus === "SHIPPED"
          ? "IN_TRANSIT"
          : nextStatus === "READY_FOR_PICKUP"
            ? "CONFIRMED"
            : nextStatus === "CANCELLED"
              ? "CANCELLED"
              : null;
      if (deliveryStatus) {
        await this.updateDeliveryStatus(
          transaction,
          order.id,
          sellerUserId,
          deliveryStatus,
          "Delivery status updated with seller fulfillment",
        );
      }
      await this.refreshOrderGroupStatus(transaction, order.orderGroupId);
      const updatedOrder = await transaction.order.findUniqueOrThrow({
        where: { id: order.id },
        include: orderDetailsInclude,
      });
      return toOrderView(updatedOrder);
    });
  }

  updateSellerOrderStatus(
    sellerUserId: string,
    orderId: string,
    status: Extract<
      OrderStatus,
      "PROCESSING" | "SHIPPED" | "READY_FOR_PICKUP" | "DELIVERED"
    >,
  ): Promise<OrderView> {
    return this.transitionOrder({
      orderId,
      status,
      actorUserId: sellerUserId,
      allowedWhere: { seller: { userId: sellerUserId } },
      reason: `Seller updated order to ${status}`,
    });
  }

  completeBuyerOrder(buyerId: string, orderId: string): Promise<OrderView> {
    return this.transitionOrder({
      orderId,
      status: "COMPLETED",
      actorUserId: buyerId,
      allowedWhere: { orderGroup: { buyerId } },
      reason: "Buyer confirmed order completion",
    });
  }

  private async transitionOrder(input: {
    orderId: string;
    status: OrderStatus;
    actorUserId: string;
    allowedWhere: Prisma.OrderWhereInput;
    reason: string;
  }): Promise<OrderView> {
    return this.prisma.$transaction(async (transaction) => {
      const ownedOrder = await transaction.order.findFirst({
        where: { id: input.orderId, ...input.allowedWhere },
        select: { id: true, orderGroupId: true },
      });
      if (!ownedOrder) {
        throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      }
      await transaction.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "OrderGroup"
        WHERE "id" = ${ownedOrder.orderGroupId}::uuid
        FOR UPDATE
      `;
      await transaction.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Order" WHERE "id" = ${input.orderId}::uuid FOR UPDATE
      `;
      const order = await transaction.order.findFirst({
        where: { id: input.orderId, ...input.allowedWhere },
        select: {
          id: true,
          status: true,
          orderGroupId: true,
          deliveries: { select: { method: true } },
          items: {
            select: {
              quantity: true,
              fulfilledQuantity: true,
              cancelledQuantity: true,
            },
          },
        },
      });
      if (!order) {
        throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      }
      assertOrderTransition(order.status, input.status);
      if (
        (input.status === "SHIPPED" || input.status === "READY_FOR_PICKUP") &&
        order.items.some(
          (item) =>
            quantityToMilli(item.fulfilledQuantity.toString()) +
              quantityToMilli(item.cancelledQuantity.toString()) <
            quantityToMilli(item.quantity.toString()),
        )
      ) {
        throw new AppError(
          409,
          "FULFILLMENT_REQUIRED",
          "Record fulfilled and cancelled quantities before dispatch",
        );
      }
      if (
        (input.status === "SHIPPED" &&
          order.deliveries[0]?.method !== "DELIVERY") ||
        (input.status === "READY_FOR_PICKUP" &&
          order.deliveries[0]?.method !== "FARM_GATE_PICKUP")
      ) {
        throw new AppError(
          409,
          "INVALID_FULFILLMENT_STATUS",
          "Order status does not match its fulfillment method",
        );
      }
      const updated = await transaction.order.updateMany({
        where: { id: order.id, status: order.status },
        data: { status: input.status },
      });
      if (updated.count !== 1) {
        throw new AppError(
          409,
          "ORDER_STATUS_CHANGED",
          "Order status changed while this update was being processed",
        );
      }
      await transaction.orderStatusEvent.create({
        data: {
          orderId: order.id,
          actorUserId: input.actorUserId,
          fromStatus: order.status,
          toStatus: input.status,
          reason: input.reason,
        },
      });
      const deliveryStatus =
        input.status === "SHIPPED"
          ? "IN_TRANSIT"
          : input.status === "READY_FOR_PICKUP"
            ? "CONFIRMED"
            : input.status === "DELIVERED"
              ? order.deliveries[0]?.method === "FARM_GATE_PICKUP"
                ? "PICKED_UP"
                : "DELIVERED"
              : null;
      if (deliveryStatus) {
        await this.updateDeliveryStatus(
          transaction,
          order.id,
          input.actorUserId,
          deliveryStatus,
          input.reason,
        );
      }
      await this.refreshOrderGroupStatus(transaction, order.orderGroupId);
      const result = await transaction.order.findUniqueOrThrow({
        where: { id: order.id },
        include: orderDetailsInclude,
      });
      return toOrderView(result);
    });
  }

  private async updateDeliveryStatus(
    transaction: Prisma.TransactionClient,
    orderId: string,
    actorUserId: string | null,
    status: DeliveryStatus,
    note: string,
  ): Promise<void> {
    const delivery = await transaction.delivery.findUnique({
      where: { orderId },
      select: { id: true, status: true },
    });
    if (!delivery) {
      throw new AppError(
        500,
        "DELIVERY_RECORD_MISSING",
        "Order delivery record is missing",
      );
    }
    if (delivery.status === status) return;

    const updateData: Prisma.DeliveryUpdateManyMutationInput = {
      status,
      ...(status === "DELIVERED" ? { deliveredAt: new Date() } : {}),
    };
    const updated = await transaction.delivery.updateMany({
      where: { id: delivery.id, status: delivery.status },
      data: updateData,
    });
    if (updated.count !== 1) {
      throw new AppError(
        409,
        "DELIVERY_STATUS_CHANGED",
        "Delivery status changed while this update was being processed",
      );
    }
    await transaction.deliveryEvent.create({
      data: {
        deliveryId: delivery.id,
        actorUserId,
        fromStatus: delivery.status,
        toStatus: status,
        note,
      },
    });
  }

  private async refreshOrderGroupStatus(
    transaction: Prisma.TransactionClient,
    orderGroupId: string,
  ): Promise<void> {
    const orders = await transaction.order.findMany({
      where: { orderGroupId },
      select: {
        status: true,
        items: { select: { cancelledQuantity: true } },
      },
    });
    if (orders.length === 0) return;
    let status: OrderGroupStatus | undefined;
    if (orders.every((order) => order.status === "COMPLETED")) {
      status = "COMPLETED";
    } else if (orders.every((order) => order.status === "CANCELLED")) {
      status = "CANCELLED";
    } else if (orders.every((order) => order.status === "REFUNDED")) {
      status = "REFUNDED";
    } else if (
      orders.some(
        (order) =>
          ["PARTIALLY_FULFILLED", "CANCELLED", "REFUNDED"].includes(
            order.status,
          ) ||
          order.items.some(
            (item) => quantityToMilli(item.cancelledQuantity.toString()) > 0n,
          ),
      )
    ) {
      status = "PARTIALLY_FULFILLED";
    } else if (
      orders.every((order) => order.status !== "PENDING_PAYMENT") &&
      orders.some((order) => order.status !== "CANCELLED")
    ) {
      status = "PAID";
    }
    if (status) {
      await transaction.orderGroup.update({
        where: { id: orderGroupId },
        data: { status },
      });
    }
  }

  async expirePendingOrders(
    expiredBefore: Date,
    limit: number,
  ): Promise<number> {
    const groups = await this.prisma.orderGroup.findMany({
      where: {
        status: "PENDING_PAYMENT",
        expiresAt: { lte: expiredBefore },
      },
      orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
      take: limit,
      select: { id: true },
    });
    let expiredCount = 0;
    for (const { id } of groups) {
      const expired = await this.expireOrderGroup(id, expiredBefore);
      if (expired) expiredCount += 1;
    }
    return expiredCount;
  }

  private async expireOrderGroup(
    orderGroupId: string,
    expiredBefore: Date,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "OrderGroup"
        WHERE "id" = ${orderGroupId}::uuid
        FOR UPDATE
      `;
      const group = await transaction.orderGroup.findFirst({
        where: {
          id: orderGroupId,
          status: "PENDING_PAYMENT",
          expiresAt: { lte: expiredBefore },
        },
        select: { id: true },
      });
      if (!group) return false;
      return cancelPendingOrderGroupInTransaction(
        transaction,
        this.inventory,
        this.wallet,
        {
          orderGroupId: group.id,
          reason: "Payment window expired",
          referencePrefix: "expiry",
        },
      );
    });
  }

  private async getDestination(
    transaction: Prisma.TransactionClient,
    seller: {
      id: string;
      farmGatePickup: boolean;
      pickupAddressId: string | null;
    },
    method: "DELIVERY" | "FARM_GATE_PICKUP",
    deliveryAddress: Awaited<
      ReturnType<Prisma.TransactionClient["address"]["findFirst"]>
    >,
  ): Promise<Destination> {
    if (method === "FARM_GATE_PICKUP") {
      if (!seller.farmGatePickup || !seller.pickupAddressId) {
        throw new AppError(
          409,
          "PICKUP_UNAVAILABLE",
          "Farm-gate pickup is unavailable for a seller",
        );
      }
      const pickupAddress = await transaction.address.findUnique({
        where: { id: seller.pickupAddressId },
      });
      if (!pickupAddress) {
        throw new AppError(
          409,
          "PICKUP_UNAVAILABLE",
          "Seller pickup address is unavailable",
        );
      }
      return {
        zoneId: null,
        method,
        feeKobo: 0n,
        addressSnapshot: addressSnapshot(pickupAddress),
        recipientName: pickupAddress.recipient,
        recipientPhone: pickupAddress.phone,
      };
    }

    if (!deliveryAddress) {
      throw new AppError(
        400,
        "INVALID_DELIVERY_ADDRESS",
        "Delivery address does not belong to this account",
      );
    }
    const zones = await transaction.deliveryZone.findMany({
      where: {
        isActive: true,
        state: { equals: deliveryAddress.state, mode: "insensitive" },
        ...(deliveryAddress.lga
          ? {
              OR: [
                {
                  lga: {
                    equals: deliveryAddress.lga,
                    mode: "insensitive" as const,
                  },
                },
                { lga: null },
              ],
            }
          : { lga: null }),
      },
    });
    const exactZones = deliveryAddress.lga
      ? zones.filter(
          (zone) =>
            zone.lga?.toLocaleLowerCase() ===
            deliveryAddress.lga?.toLocaleLowerCase(),
        )
      : [];
    const selectedZones = exactZones.length
      ? exactZones
      : zones.filter((zone) => zone.lga === null);
    if (selectedZones.length !== 1) {
      throw new AppError(
        409,
        "DELIVERY_ZONE_UNAVAILABLE",
        selectedZones.length > 1
          ? "Delivery zone configuration is ambiguous"
          : "No active delivery zone covers this address",
      );
    }
    const zone = selectedZones[0];
    const sellerZone = await transaction.sellerDeliveryZone.findUnique({
      where: { sellerId_zoneId: { sellerId: seller.id, zoneId: zone.id } },
    });
    if (!sellerZone?.isActive) {
      throw new AppError(
        409,
        "SELLER_DELIVERY_UNAVAILABLE",
        "A seller does not deliver to this address",
      );
    }
    return {
      zoneId: zone.id,
      method,
      feeKobo: sellerZone.deliveryFeeKobo ?? zone.baseFeeKobo,
      addressSnapshot: addressSnapshot(deliveryAddress),
      recipientName: deliveryAddress.recipient,
      recipientPhone: deliveryAddress.phone,
    };
  }
}

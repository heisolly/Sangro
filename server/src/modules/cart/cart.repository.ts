import type {
  Prisma,
  PrismaClient,
  ProductUnit,
} from "../../generated/prisma/client";
import { AppError } from "../../platform/errors";
import { addKobo, calculateLineTotalKobo } from "../platform/money";
import {
  canonicalQuantity,
  milliToQuantity,
  quantityToMilli,
} from "../inventory/quantity";

const cartInclude = {
  items: {
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: {
      product: {
        select: {
          id: true,
          name: true,
          unit: true,
          pricePerUnitKobo: true,
          minimumOrderQuantity: true,
          stockOnHand: true,
          stockReserved: true,
          bestBeforeDate: true,
          seasonStartsAt: true,
          seasonEndsAt: true,
          status: true,
          deletedAt: true,
          category: { select: { isActive: true } },
          seller: {
            select: {
              id: true,
              businessName: true,
              farmName: true,
              farmGatePickup: true,
              status: true,
              deletedAt: true,
            },
          },
          images: {
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            take: 1,
            select: { url: true },
          },
        },
      },
    },
  },
} satisfies Prisma.CartInclude;

type CartRecord = Prisma.CartGetPayload<{ include: typeof cartInclude }>;

export type CartItemView = {
  id: string;
  productId: string;
  sellerId: string;
  productName: string;
  sellerName: string;
  farmGatePickup: boolean;
  unit: ProductUnit;
  quantity: string;
  unitPriceKobo: string;
  lineTotalKobo: string;
  minimumOrderQuantity: string;
  availableQuantity: string;
  imageUrl: string | null;
  available: boolean;
};

export type CartView = {
  cartId: string | null;
  items: CartItemView[];
  subtotalKobo: string;
  updatedAt: string | null;
};

export interface CartRepository {
  getCart(userId: string): Promise<CartView>;
  setItem(
    userId: string,
    productId: string,
    quantity: string,
  ): Promise<CartView>;
  removeItem(userId: string, productId: string): Promise<CartView>;
}

function isWithinAvailabilityWindow(
  product: CartRecord["items"][number]["product"],
  today: string,
): boolean {
  return (
    (!product.bestBeforeDate ||
      product.bestBeforeDate.toISOString().slice(0, 10) >= today) &&
    (!product.seasonStartsAt ||
      product.seasonStartsAt.toISOString().slice(0, 10) <= today) &&
    (!product.seasonEndsAt ||
      product.seasonEndsAt.toISOString().slice(0, 10) >= today)
  );
}

function toCartView(cart: CartRecord | null): CartView {
  if (!cart) {
    return { cartId: null, items: [], subtotalKobo: "0", updatedAt: null };
  }

  const today = new Date().toISOString().slice(0, 10);
  let subtotalKobo = 0n;
  const items = cart.items.map((item) => {
    const product = item.product;
    const quantity = canonicalQuantity(item.quantity.toString());
    const lineTotalKobo = calculateLineTotalKobo(
      product.pricePerUnitKobo,
      quantity,
    );
    subtotalKobo = addKobo(subtotalKobo, lineTotalKobo);
    const availableMilli =
      quantityToMilli(product.stockOnHand.toString()) -
      quantityToMilli(product.stockReserved.toString());
    const availableQuantity = milliToQuantity(
      availableMilli > 0n ? availableMilli : 0n,
    );
    const available =
      product.status === "APPROVED" &&
      product.deletedAt === null &&
      product.category.isActive &&
      product.seller.status === "APPROVED" &&
      product.seller.deletedAt === null &&
      isWithinAvailabilityWindow(product, today) &&
      quantityToMilli(availableQuantity) >= quantityToMilli(quantity) &&
      quantityToMilli(quantity) >=
        quantityToMilli(product.minimumOrderQuantity.toString());

    return {
      id: item.id,
      productId: product.id,
      sellerId: product.seller.id,
      productName: product.name,
      sellerName:
        product.seller.businessName ?? product.seller.farmName ?? "Seller",
      farmGatePickup: product.seller.farmGatePickup,
      unit: product.unit,
      quantity,
      unitPriceKobo: product.pricePerUnitKobo.toString(),
      lineTotalKobo: lineTotalKobo.toString(),
      minimumOrderQuantity: canonicalQuantity(
        product.minimumOrderQuantity.toString(),
      ),
      availableQuantity,
      imageUrl: product.images[0]?.url ?? null,
      available,
    };
  });

  return {
    cartId: cart.id,
    items,
    subtotalKobo: subtotalKobo.toString(),
    updatedAt: cart.updatedAt.toISOString(),
  };
}

export class PrismaCartRepository implements CartRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async getCart(userId: string): Promise<CartView> {
    const cart = await this.prisma.cart.findFirst({
      where: { userId, status: "ACTIVE" },
      include: cartInclude,
    });
    return toCartView(cart);
  }

  async setItem(
    userId: string,
    productId: string,
    quantity: string,
  ): Promise<CartView> {
    return this.prisma.$transaction(async (transaction) => {
      const product = await transaction.product.findFirst({
        where: {
          id: productId,
          status: "APPROVED",
          deletedAt: null,
          category: { isActive: true },
          seller: { status: "APPROVED", deletedAt: null },
        },
        select: { id: true },
      });
      if (!product) {
        throw new AppError(
          404,
          "PRODUCT_UNAVAILABLE",
          "Product is unavailable",
        );
      }

      const cartId = await this.lockActiveCart(transaction, userId, true);
      const cart = cartId ? { id: cartId } : null;
      if (!cart) {
        throw new AppError(
          500,
          "CART_UNAVAILABLE",
          "Active cart is unavailable",
        );
      }

      const existingItem = await transaction.cartItem.findUnique({
        where: { cartId_productId: { cartId: cart.id, productId } },
        select: { id: true },
      });
      if (
        !existingItem &&
        (await transaction.cartItem.count({ where: { cartId: cart.id } })) >=
          100
      ) {
        throw new AppError(
          409,
          "CART_TOO_LARGE",
          "A cart can contain at most 100 products",
        );
      }

      await transaction.cartItem.upsert({
        where: { cartId_productId: { cartId: cart.id, productId } },
        create: { cartId: cart.id, productId, quantity },
        update: { quantity },
      });
      const updatedCart = await transaction.cart.findUniqueOrThrow({
        where: { id: cart.id },
        include: cartInclude,
      });
      return toCartView(updatedCart);
    });
  }

  async removeItem(userId: string, productId: string): Promise<CartView> {
    return this.prisma.$transaction(async (transaction) => {
      const cartId = await this.lockActiveCart(transaction, userId, false);
      if (!cartId) return toCartView(null);
      await transaction.cartItem.deleteMany({
        where: { cartId, productId },
      });
      const updatedCart = await transaction.cart.findUnique({
        where: { id: cartId },
        include: cartInclude,
      });
      return toCartView(updatedCart);
    });
  }

  private async lockActiveCart(
    transaction: Prisma.TransactionClient,
    userId: string,
    createIfMissing: boolean,
  ): Promise<string | null> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (createIfMissing) {
        await transaction.$executeRaw`
          INSERT INTO "Cart" ("userId", "status", "updatedAt")
          VALUES (${userId}::uuid, 'ACTIVE'::"CartStatus", CURRENT_TIMESTAMP)
          ON CONFLICT ("userId") WHERE "status" = 'ACTIVE' DO NOTHING
        `;
      }
      const cart = await transaction.cart.findFirst({
        where: { userId, status: "ACTIVE" },
        select: { id: true },
      });
      if (!cart) return null;

      await transaction.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Cart" WHERE "id" = ${cart.id}::uuid FOR UPDATE
      `;
      const activeCart = await transaction.cart.findFirst({
        where: { id: cart.id, userId, status: "ACTIVE" },
        select: { id: true },
      });
      if (activeCart) return activeCart.id;
    }
    throw new AppError(409, "CART_CHANGED", "Cart changed while being updated");
  }
}

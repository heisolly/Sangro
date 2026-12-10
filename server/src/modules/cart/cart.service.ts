import { canonicalQuantity } from "../inventory/quantity";
import { parseInput } from "../../platform/errors";
import type { CartRepository, CartView } from "./cart.repository";
import { CartItemParamsSchema, SetCartItemSchema } from "./cart.schemas";

export class CartService {
  constructor(private readonly repository: CartRepository) {}

  getCart(userId: string): Promise<CartView> {
    return this.repository.getCart(userId);
  }

  setItem(
    userId: string,
    productId: string,
    input: unknown,
  ): Promise<CartView> {
    const params = parseInput(CartItemParamsSchema, { productId });
    const body = parseInput(SetCartItemSchema, input);
    return this.repository.setItem(
      userId,
      params.productId,
      canonicalQuantity(body.quantity),
    );
  }

  removeItem(userId: string, productId: string): Promise<CartView> {
    const params = parseInput(CartItemParamsSchema, { productId });
    return this.repository.removeItem(userId, params.productId);
  }
}

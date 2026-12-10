import { parseInput } from "../../platform/errors";
import type {
  WalletEntryView,
  WalletLedgerRepository,
} from "./wallet.repository";
import {
  AdjustWalletSchema,
  CreditWalletSchema,
  DebitWalletSchema,
  WalletUserIdSchema,
  type AdjustWalletInput,
  type CreditWalletInput,
  type DebitWalletInput,
} from "./wallet.schemas";

function optionalValue<T>(value: T | undefined): T | null {
  return value ?? null;
}

export class WalletLedgerService {
  constructor(private readonly repository: WalletLedgerRepository) {}

  getBalance(userId: string) {
    parseInput(WalletUserIdSchema, userId);
    return this.repository.getBalance(userId);
  }

  credit(input: CreditWalletInput): Promise<WalletEntryView> {
    const parsed = parseInput(CreditWalletSchema, input);
    return this.repository.postEntry({
      userId: parsed.userId,
      type: "CREDIT",
      reason: parsed.reason,
      amountKobo: BigInt(parsed.amountKobo),
      reference: parsed.reference,
      orderGroupId: optionalValue(parsed.orderGroupId),
      orderId: optionalValue(parsed.orderId),
      adminUserId: null,
      note: optionalValue(parsed.note),
    });
  }

  debitForCheckout(input: DebitWalletInput): Promise<WalletEntryView> {
    const parsed = parseInput(DebitWalletSchema, input);
    return this.repository.postEntry({
      userId: parsed.userId,
      type: "DEBIT",
      reason: "CHECKOUT_PAYMENT",
      amountKobo: BigInt(parsed.amountKobo),
      reference: parsed.reference,
      orderGroupId: parsed.orderGroupId,
      orderId: optionalValue(parsed.orderId),
      adminUserId: null,
      note: optionalValue(parsed.note),
    });
  }

  adjustForAdmin(input: AdjustWalletInput): Promise<WalletEntryView> {
    const parsed = parseInput(AdjustWalletSchema, input);
    return this.repository.postEntry({
      userId: parsed.userId,
      type: parsed.direction,
      reason: "ADMIN_ADJUSTMENT",
      amountKobo: BigInt(parsed.amountKobo),
      reference: parsed.reference,
      orderGroupId: optionalValue(parsed.orderGroupId),
      orderId: optionalValue(parsed.orderId),
      adminUserId: parsed.adminUserId,
      note: parsed.note,
    });
  }
}

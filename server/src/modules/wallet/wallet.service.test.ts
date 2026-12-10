import { describe, expect, it } from "vitest";
import type {
  WalletEntryView,
  WalletLedgerRepository,
  WalletMutation,
} from "./wallet.repository";
import { WalletLedgerService } from "./wallet.service";

const userId = "11111111-1111-4111-8111-111111111111";
const orderGroupId = "22222222-2222-4222-8222-222222222222";
const adminUserId = "33333333-3333-4333-8333-333333333333";

function createService() {
  const mutations: WalletMutation[] = [];
  const repository: WalletLedgerRepository = {
    async getBalance() {
      return { balanceKobo: "0", updatedAt: null };
    },
    async postEntry(input) {
      mutations.push(input);
      return {
        id: "44444444-4444-4444-8444-444444444444",
        userId: input.userId,
        type: input.type,
        reason: input.reason,
        amountKobo: input.amountKobo.toString(),
        balanceAfterKobo: "500",
        reference: input.reference,
        orderGroupId: input.orderGroupId,
        orderId: input.orderId,
        adminUserId: input.adminUserId,
        note: input.note,
        createdAt: new Date(0).toISOString(),
      } satisfies WalletEntryView;
    },
  };
  return { service: new WalletLedgerService(repository), mutations };
}

describe("WalletLedgerService", () => {
  it("posts exact integer-kobo refund and promo credits", async () => {
    const { service, mutations } = createService();

    await service.credit({
      userId,
      amountKobo: "125050",
      reason: "REFUND",
      reference: "refund:order-1",
      orderGroupId,
    });
    await service.credit({
      userId,
      amountKobo: "50",
      reason: "PROMO",
      reference: "promo:campaign-1",
    });

    expect(
      mutations.map(({ type, reason, amountKobo }) => ({
        type,
        reason,
        amountKobo: amountKobo.toString(),
      })),
    ).toEqual([
      { type: "CREDIT", reason: "REFUND", amountKobo: "125050" },
      { type: "CREDIT", reason: "PROMO", amountKobo: "50" },
    ]);
  });

  it("records checkout debits and admin adjustments with their required metadata", async () => {
    const { service, mutations } = createService();

    await service.debitForCheckout({
      userId,
      amountKobo: "400",
      reference: "checkout:group-1",
      orderGroupId,
    });
    await service.adjustForAdmin({
      userId,
      amountKobo: "100",
      reference: "admin:case-1",
      direction: "DEBIT",
      adminUserId,
      note: "Correcting a duplicate promotional credit",
    });

    expect(mutations[0]).toMatchObject({
      type: "DEBIT",
      reason: "CHECKOUT_PAYMENT",
      orderGroupId,
      adminUserId: null,
    });
    expect(mutations[1]).toMatchObject({
      type: "DEBIT",
      reason: "ADMIN_ADJUSTMENT",
      adminUserId,
      note: "Correcting a duplicate promotional credit",
    });
  });

  it("rejects fractional, nonpositive, oversized, and malformed adjustments before repository access", () => {
    const { service, mutations } = createService();
    const base = {
      userId,
      reference: "admin:invalid",
      direction: "CREDIT" as const,
      adminUserId,
      note: "Required reason",
    };

    for (const amountKobo of ["0", "-1", "1.5", "9223372036854775808"]) {
      expect(() =>
        service.adjustForAdmin({ ...base, amountKobo }),
      ).toThrowError(expect.objectContaining({ statusCode: 400 }));
    }

    expect(() =>
      service.adjustForAdmin({ ...base, amountKobo: "1", note: "  " }),
    ).toThrowError(expect.objectContaining({ statusCode: 400 }));
    expect(() =>
      service.adjustForAdmin({
        ...base,
        userId: "not-a-uuid",
        amountKobo: "1",
      }),
    ).toThrowError(expect.objectContaining({ statusCode: 400 }));
    expect(mutations).toHaveLength(0);
  });

  it("rejects invalid wallet user IDs before reading balances", () => {
    const { service } = createService();

    expect(() => service.getBalance("not-a-uuid")).toThrowError(
      expect.objectContaining({ statusCode: 400 }),
    );
  });
});

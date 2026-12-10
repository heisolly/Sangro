import type { PrismaClient, SellerStatus } from "../../generated/prisma/client";
import { AppError } from "../../platform/errors";
import type {
  CreateSellerApplicationInput,
  ReviewSellerInput,
} from "./sellers.schemas";

export type SellerView = {
  id: string;
  businessName: string | null;
  farmName: string | null;
  status: SellerStatus;
  kycStatus: string;
  farmGatePickup: boolean;
  pickupAddressId: string | null;
  approvedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
};

export interface SellersRepository {
  findForUser(userId: string): Promise<SellerView | null>;
  apply(
    userId: string,
    input: CreateSellerApplicationInput,
  ): Promise<SellerView>;
  review(
    sellerId: string,
    adminUserId: string,
    input: ReviewSellerInput,
  ): Promise<SellerView>;
}

const sellerViewSelect = {
  id: true,
  businessName: true,
  farmName: true,
  status: true,
  kycStatus: true,
  farmGatePickup: true,
  pickupAddressId: true,
  approvedAt: true,
  rejectionReason: true,
  createdAt: true,
  updatedAt: true,
} as const;

function toSellerView(seller: {
  id: string;
  businessName: string | null;
  farmName: string | null;
  status: SellerStatus;
  kycStatus: string;
  farmGatePickup: boolean;
  pickupAddressId: string | null;
  approvedAt: Date | null;
  rejectionReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}): SellerView {
  return {
    ...seller,
    approvedAt: seller.approvedAt?.toISOString() ?? null,
    createdAt: seller.createdAt.toISOString(),
    updatedAt: seller.updatedAt.toISOString(),
  };
}

export class PrismaSellersRepository implements SellersRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findForUser(userId: string): Promise<SellerView | null> {
    const seller = await this.prisma.seller.findFirst({
      where: { userId, deletedAt: null },
      select: sellerViewSelect,
    });
    return seller ? toSellerView(seller) : null;
  }

  async apply(
    userId: string,
    input: CreateSellerApplicationInput,
  ): Promise<SellerView> {
    const seller = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.seller.findFirst({
        where: { userId, deletedAt: null },
      });
      if (existing) {
        throw new AppError(
          409,
          "SELLER_APPLICATION_EXISTS",
          "A seller profile already exists for this account",
        );
      }

      if (input.pickupAddressId) {
        const address = await transaction.address.findFirst({
          where: { id: input.pickupAddressId, userId },
          select: { id: true },
        });
        if (!address) {
          throw new AppError(
            400,
            "INVALID_PICKUP_ADDRESS",
            "Pickup address is not owned by this account",
          );
        }
      }

      const created = await transaction.seller.create({
        data: {
          userId,
          businessName: input.businessName,
          farmName: input.farmName,
          farmGatePickup: input.farmGatePickup,
          pickupAddressId: input.pickupAddressId,
        },
        select: sellerViewSelect,
      });
      await transaction.userRoleAssignment.upsert({
        where: { userId_role: { userId, role: "SELLER" } },
        create: { userId, role: "SELLER" },
        update: {},
      });
      return created;
    });
    return toSellerView(seller);
  }

  async review(
    sellerId: string,
    adminUserId: string,
    input: ReviewSellerInput,
  ): Promise<SellerView> {
    const seller = await this.prisma.$transaction(async (transaction) => {
      const current = await transaction.seller.findFirst({
        where: { id: sellerId, deletedAt: null },
      });
      if (!current) {
        throw new AppError(404, "NOT_FOUND", "Seller profile not found");
      }

      const allowedTransition =
        (current.status === "PENDING" &&
          (input.status === "APPROVED" || input.status === "REJECTED")) ||
        (current.status === "APPROVED" && input.status === "SUSPENDED") ||
        (current.status === "SUSPENDED" && input.status === "APPROVED");
      if (!allowedTransition) {
        throw new AppError(
          409,
          "INVALID_SELLER_TRANSITION",
          `Cannot change seller status from ${current.status} to ${input.status}`,
        );
      }

      const updateResult = await transaction.seller.updateMany({
        where: {
          id: sellerId,
          status: current.status,
          deletedAt: null,
        },
        data: {
          status: input.status,
          approvedAt: input.status === "APPROVED" ? new Date() : null,
          approvedByUserId: input.status === "APPROVED" ? adminUserId : null,
          rejectionReason: input.status === "REJECTED" ? input.reason : null,
        },
      });
      if (updateResult.count !== 1) {
        throw new AppError(
          409,
          "SELLER_STATUS_CHANGED",
          "Seller status changed while this review was being processed",
        );
      }
      const updated = await transaction.seller.findUniqueOrThrow({
        where: { id: sellerId },
        select: sellerViewSelect,
      });
      await transaction.adminAuditLog.create({
        data: {
          actorUserId: adminUserId,
          action: `SELLER_${input.status}`,
          entityType: "Seller",
          entityId: sellerId,
          reason: input.reason,
          before: { status: current.status },
          after: { status: updated.status },
        },
      });
      return updated;
    });
    return toSellerView(seller);
  }
}

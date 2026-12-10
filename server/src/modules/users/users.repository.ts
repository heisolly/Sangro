import type { PrismaClient, UserRole } from "../../generated/prisma/client";
import type {
  AuthDirectory,
  AuthenticatedAppUser,
  AppRole,
} from "../../platform/auth";
import type {
  CreateAddressInput,
  CreateProfileInput,
  UpdateProfileInput,
} from "./users.schemas";

const userInclude = { roles: { select: { role: true } } } as const;

export type UserProfile = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  roles: AppRole[];
  createdAt: string;
  updatedAt: string;
};

export type AddressView = {
  id: string;
  label: string | null;
  recipient: string;
  phone: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  state: string;
  lga: string | null;
  postalCode: string | null;
  countryCode: string;
  latitude: string | null;
  longitude: string | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
};

export interface UsersRepository extends AuthDirectory {
  findProfile(userId: string): Promise<UserProfile | null>;
  ensureProfile(
    input: CreateProfileInput & { authId: string; email: string },
  ): Promise<UserProfile>;
  updateProfile(
    userId: string,
    input: UpdateProfileInput,
  ): Promise<UserProfile>;
  listAddresses(userId: string): Promise<AddressView[]>;
  createAddress(
    userId: string,
    input: CreateAddressInput,
  ): Promise<AddressView>;
  setDefaultAddress(
    userId: string,
    addressId: string,
  ): Promise<AddressView | null>;
  deleteAddress(userId: string, addressId: string): Promise<void>;
}

function toProfile(user: {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  createdAt: Date;
  updatedAt: Date;
  roles: { role: UserRole }[];
}): UserProfile {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    phone: user.phone,
    roles: user.roles.map(({ role }) => role),
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

function toAddress(address: {
  id: string;
  label: string | null;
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
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}): AddressView {
  return {
    ...address,
    latitude: address.latitude?.toString() ?? null,
    longitude: address.longitude?.toString() ?? null,
    createdAt: address.createdAt.toISOString(),
    updatedAt: address.updatedAt.toISOString(),
  };
}

export class PrismaUsersRepository implements UsersRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findByAuthId(authId: string): Promise<AuthenticatedAppUser | null> {
    const user = await this.prisma.user.findUnique({
      where: { supabaseAuthId: authId },
      include: userInclude,
    });
    if (!user) return null;
    return {
      id: user.id,
      authId: user.supabaseAuthId,
      email: user.email,
      roles: user.roles.map(({ role }) => role),
      deleted: user.deletedAt !== null,
    };
  }

  async findProfile(userId: string): Promise<UserProfile | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: userInclude,
    });
    return user ? toProfile(user) : null;
  }

  async ensureProfile(
    input: CreateProfileInput & { authId: string; email: string },
  ): Promise<UserProfile> {
    const user = await this.prisma.$transaction(async (transaction) => {
      const createdOrExisting = await transaction.user.upsert({
        where: { supabaseAuthId: input.authId },
        create: {
          supabaseAuthId: input.authId,
          email: input.email,
          firstName: input.firstName,
          lastName: input.lastName,
          phone: input.phone,
          roles: { create: { role: "BUYER" } },
        },
        update: { email: input.email },
      });

      await transaction.userRoleAssignment.upsert({
        where: {
          userId_role: { userId: createdOrExisting.id, role: "BUYER" },
        },
        create: { userId: createdOrExisting.id, role: "BUYER" },
        update: {},
      });

      return transaction.user.findUniqueOrThrow({
        where: { id: createdOrExisting.id },
        include: userInclude,
      });
    });
    return toProfile(user);
  }

  async updateProfile(
    userId: string,
    input: UpdateProfileInput,
  ): Promise<UserProfile> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: input,
      include: userInclude,
    });
    return toProfile(user);
  }

  async listAddresses(userId: string): Promise<AddressView[]> {
    const addresses = await this.prisma.address.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });
    return addresses.map(toAddress);
  }

  async createAddress(
    userId: string,
    input: CreateAddressInput,
  ): Promise<AddressView> {
    const address = await this.prisma.$transaction(async (transaction) => {
      const hasDefault = await transaction.address.findFirst({
        where: { userId, isDefault: true },
        select: { id: true },
      });
      if (input.isDefault) {
        await transaction.address.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }
      return transaction.address.create({
        data: {
          ...input,
          userId,
          isDefault: input.isDefault ?? !hasDefault,
        },
      });
    });
    return toAddress(address);
  }

  async setDefaultAddress(
    userId: string,
    addressId: string,
  ): Promise<AddressView | null> {
    const address = await this.prisma.$transaction(async (transaction) => {
      const ownedAddress = await transaction.address.findFirst({
        where: { id: addressId, userId },
        select: { id: true },
      });
      if (!ownedAddress) return null;

      await transaction.address.updateMany({
        where: { userId, isDefault: true },
        data: { isDefault: false },
      });
      return transaction.address.update({
        where: { id: addressId },
        data: { isDefault: true },
      });
    });
    return address ? toAddress(address) : null;
  }

  async deleteAddress(userId: string, addressId: string): Promise<void> {
    await this.prisma.address.deleteMany({ where: { id: addressId, userId } });
  }
}

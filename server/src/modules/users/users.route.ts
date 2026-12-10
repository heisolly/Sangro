import type { FastifyInstance } from "fastify";
import { requireAppUser } from "../../platform/auth";
import { AppError, parseInput } from "../../platform/errors";
import {
  AddressIdParamsSchema,
  CreateAddressSchema,
  CreateProfileSchema,
  UpdateProfileSchema,
} from "./users.schemas";
import type { UsersRepository } from "./users.repository";

export function registerUsersRoutes(
  app: FastifyInstance,
  repository: UsersRepository,
): void {
  app.post("/users/me", async (request, reply) => {
    const input = parseInput(CreateProfileSchema, request.body);
    const user = request.authContext?.user;
    const identity = request.authContext?.identity;
    if (!identity) {
      throw new AppError(401, "UNAUTHENTICATED", "Authentication is required");
    }
    const profile = await repository.ensureProfile({
      ...input,
      authId: identity.authId,
      email: identity.email,
    });
    return reply.code(user ? 200 : 201).send(profile);
  });

  app.get("/users/me", async (request) => {
    const user = requireAppUser(request);
    const profile = await repository.findProfile(user.id);
    if (!profile) throw new AppError(404, "NOT_FOUND", "Profile not found");
    return profile;
  });

  app.patch("/users/me", async (request) => {
    const user = requireAppUser(request);
    const input = parseInput(UpdateProfileSchema, request.body);
    return repository.updateProfile(user.id, input);
  });

  app.get("/users/me/addresses", async (request) => {
    const user = requireAppUser(request);
    return { addresses: await repository.listAddresses(user.id) };
  });

  app.post("/users/me/addresses", async (request, reply) => {
    const user = requireAppUser(request);
    const input = parseInput(CreateAddressSchema, request.body);
    const address = await repository.createAddress(user.id, input);
    return reply.code(201).send(address);
  });

  app.put("/users/me/addresses/:addressId/default", async (request) => {
    const user = requireAppUser(request);
    const { addressId } = parseInput(AddressIdParamsSchema, request.params);
    const address = await repository.setDefaultAddress(user.id, addressId);
    if (!address) throw new AppError(404, "NOT_FOUND", "Address not found");
    return address;
  });

  app.delete("/users/me/addresses/:addressId", async (request, reply) => {
    const user = requireAppUser(request);
    const { addressId } = parseInput(AddressIdParamsSchema, request.params);
    await repository.deleteAddress(user.id, addressId);
    return reply.code(204).send();
  });
}

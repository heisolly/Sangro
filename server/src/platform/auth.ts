import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "./errors";

export type AppRole = "BUYER" | "SELLER" | "ADMIN";

export interface AuthIdentity {
  authId: string;
  email: string;
}

export interface AuthenticatedAppUser {
  id: string;
  authId: string;
  email: string;
  roles: AppRole[];
  deleted: boolean;
}

export interface TokenVerifier {
  verify(accessToken: string): Promise<AuthIdentity>;
}

export interface AuthDirectory {
  findByAuthId(authId: string): Promise<AuthenticatedAppUser | null>;
}

export interface RequestAuth {
  identity: AuthIdentity;
  user: AuthenticatedAppUser | null;
}

declare module "fastify" {
  interface FastifyRequest {
    authContext: RequestAuth | null;
  }
}

export function registerAuthentication(
  app: FastifyInstance,
  verifier: TokenVerifier,
  directory: AuthDirectory,
): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  app.decorateRequest("authContext", null);

  return async (request) => {
    const authorization = request.headers.authorization;
    const match =
      typeof authorization === "string"
        ? /^Bearer ([^\s]+)$/i.exec(authorization)
        : null;
    if (!match) {
      throw new AppError(
        401,
        "UNAUTHENTICATED",
        "A valid bearer token is required",
      );
    }

    let identity: AuthIdentity;
    try {
      identity = await verifier.verify(match[1]);
    } catch (error) {
      if (error instanceof AppError) throw error;
      request.log.warn("Supabase token verification failed");
      throw new AppError(
        503,
        "AUTH_PROVIDER_UNAVAILABLE",
        "Authentication is temporarily unavailable",
      );
    }

    const user = await directory.findByAuthId(identity.authId);
    if (user?.deleted) {
      throw new AppError(403, "ACCOUNT_DISABLED", "This account is disabled");
    }
    request.authContext = { identity, user };
  };
}

export function requireAppUser(request: FastifyRequest): AuthenticatedAppUser {
  const user = request.authContext?.user;
  if (!user) {
    throw new AppError(
      409,
      "PROFILE_REQUIRED",
      "Create your Sangro profile first",
    );
  }
  return user;
}

export function requireRole(role: AppRole) {
  return async (request: FastifyRequest): Promise<void> => {
    const user = requireAppUser(request);
    if (!user.roles.includes(role)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "You do not have permission to do this",
      );
    }
  };
}

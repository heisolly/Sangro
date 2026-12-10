import { createClient } from "@supabase/supabase-js";
import { AppError } from "./errors";
import type { AuthIdentity, TokenVerifier } from "./auth";

export function createSupabaseTokenVerifier(
  url: string,
  anonKey: string,
): TokenVerifier {
  const supabase = createClient(url, anonKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });

  return {
    async verify(accessToken): Promise<AuthIdentity> {
      const { data, error } = await supabase.auth.getUser(accessToken);
      if (error) {
        if (
          error.status === 400 ||
          error.status === 401 ||
          error.status === 403
        ) {
          throw new AppError(
            401,
            "UNAUTHENTICATED",
            "The access token is invalid",
          );
        }
        throw error;
      }

      if (!data.user?.email) {
        throw new AppError(
          401,
          "UNAUTHENTICATED",
          "The access token has no email",
        );
      }

      return { authId: data.user.id, email: data.user.email };
    },
  };
}

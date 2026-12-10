import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { AppError } from "../../platform/errors";

export type ProductImageContentType = "image/jpeg" | "image/png" | "image/webp";

export interface ProductImageStorage {
  createUploadUrl(
    appUserId: string,
    productId: string,
    contentType: ProductImageContentType,
  ): Promise<{ storagePath: string; signedUrl: string; token: string }>;
  getPublicUrl(storagePath: string): Promise<string>;
}

const extensionFor: Record<ProductImageContentType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const bucketName = "product-images";

export function createProductImageStorage(
  supabaseUrl: string,
  serviceRoleKey: string | undefined,
): ProductImageStorage | null {
  if (!serviceRoleKey) return null;

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
  const projectOrigin = new URL(supabaseUrl).origin;

  return {
    async createUploadUrl(appUserId, productId, contentType) {
      const storagePath = `${appUserId}/${productId}/${randomUUID()}.${extensionFor[contentType]}`;
      const { data, error } = await supabase.storage
        .from(bucketName)
        .createSignedUploadUrl(storagePath, { upsert: false });
      if (error) {
        throw new AppError(
          503,
          "IMAGE_STORAGE_UNAVAILABLE",
          "Product image uploads are temporarily unavailable",
        );
      }
      return {
        storagePath,
        signedUrl: data.signedUrl,
        token: data.token,
      };
    },

    async getPublicUrl(storagePath) {
      const segments = storagePath.split("/");
      if (
        segments.length !== 3 ||
        segments.some(
          (segment) => !segment || segment === "." || segment === "..",
        )
      ) {
        throw new AppError(
          400,
          "INVALID_STORAGE_PATH",
          "Product image path is invalid",
        );
      }

      const [folder, subfolder, fileName] = segments;
      const { data, error } = await supabase.storage
        .from(bucketName)
        .list(`${folder}/${subfolder}`, { search: fileName, limit: 100 });
      if (error) {
        throw new AppError(
          503,
          "IMAGE_STORAGE_UNAVAILABLE",
          "Product image storage could not be checked",
        );
      }
      if (!data.some((file) => file.name === fileName)) {
        throw new AppError(
          400,
          "IMAGE_NOT_UPLOADED",
          "Upload the image before attaching it",
        );
      }

      const publicUrl = supabase.storage
        .from(bucketName)
        .getPublicUrl(storagePath).data.publicUrl;
      if (
        !publicUrl.startsWith(
          `${projectOrigin}/storage/v1/object/public/${bucketName}/`,
        )
      ) {
        throw new AppError(
          500,
          "IMAGE_URL_INVALID",
          "Product image URL could not be generated",
        );
      }
      return publicUrl;
    },
  };
}

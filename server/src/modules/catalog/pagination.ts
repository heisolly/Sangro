import { z } from "zod";
import { AppError } from "../../platform/errors";

const ProductCursorSchema = z.object({
  id: z.string().uuid(),
  createdAt: z.string().datetime(),
});

const CategoryCursorSchema = z.object({
  id: z.string().uuid(),
  sortOrder: z.number().int(),
});

export type ProductCursor = z.infer<typeof ProductCursorSchema>;
export type CategoryCursor = z.infer<typeof CategoryCursorSchema>;

export function encodeCursor(value: ProductCursor | CategoryCursor): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function decodeCursor<T extends z.ZodType>(
  cursor: string,
  schema: T,
): z.output<T> {
  try {
    const decoded: unknown = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    );
    const result = schema.safeParse(decoded);
    if (result.success) return result.data;
  } catch {
    // Malformed cursors are client input errors.
  }
  throw new AppError(400, "INVALID_CURSOR", "The pagination cursor is invalid");
}

export function decodeProductCursor(cursor: string): ProductCursor {
  return decodeCursor(cursor, ProductCursorSchema);
}

export function decodeCategoryCursor(cursor: string): CategoryCursor {
  return decodeCursor(cursor, CategoryCursorSchema);
}

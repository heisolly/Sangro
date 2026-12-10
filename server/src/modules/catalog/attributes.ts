import { z } from "zod";
import { AppError } from "../../platform/errors";

const AttributeDefinitionSchema = z.union([
  z.enum(["string", "number", "boolean"]),
  z.object({
    type: z.enum(["string", "number", "boolean"]),
    required: z.boolean().optional(),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    enum: z.array(z.union([z.string(), z.number(), z.boolean()])).optional(),
  }),
]);

const AttributeDefinitionsSchema = z.record(
  z.string().min(1),
  AttributeDefinitionSchema,
);

type AttributeDefinition = z.infer<typeof AttributeDefinitionSchema>;

function normalizeDefinition(
  definition: AttributeDefinition,
): Exclude<AttributeDefinition, string> {
  if (typeof definition === "string") {
    return { type: definition, required: true };
  }
  return { required: true, ...definition };
}

function valueMatchesType(
  value: unknown,
  type: "string" | "number" | "boolean",
): boolean {
  if (type === "number") {
    return typeof value === "number" && Number.isFinite(value);
  }
  return typeof value === type;
}

export function validateCategoryAttributes(
  schema: unknown,
  attributes: unknown,
): Record<string, string | number | boolean> {
  const parsedDefinitions = AttributeDefinitionsSchema.safeParse(schema ?? {});
  if (!parsedDefinitions.success) {
    throw new AppError(
      500,
      "CATEGORY_SCHEMA_INVALID",
      "The category has an invalid attribute definition",
    );
  }

  const parsedAttributes = z
    .record(z.string(), z.unknown())
    .safeParse(attributes);
  if (!parsedAttributes.success) {
    throw new AppError(
      400,
      "INVALID_ATTRIBUTES",
      "Attributes must be an object",
    );
  }

  const issues: { path: string; message: string }[] = [];
  for (const [key, definition] of Object.entries(parsedDefinitions.data)) {
    const field = normalizeDefinition(definition);
    const value = parsedAttributes.data[key];
    if (value === undefined) {
      if (field.required) {
        issues.push({ path: key, message: "This attribute is required" });
      }
      continue;
    }

    if (!valueMatchesType(value, field.type)) {
      issues.push({
        path: key,
        message: `Expected a ${field.type} value`,
      });
      continue;
    }

    if (
      typeof value === "number" &&
      ((field.min !== undefined && value < field.min) ||
        (field.max !== undefined && value > field.max))
    ) {
      issues.push({ path: key, message: "Value is outside the allowed range" });
    }
    if (
      field.enum &&
      !field.enum.some((allowedValue) => allowedValue === value)
    ) {
      issues.push({ path: key, message: "Value is not an allowed option" });
    }
  }

  for (const key of Object.keys(parsedAttributes.data)) {
    if (!(key in parsedDefinitions.data)) {
      issues.push({ path: key, message: "Unknown category attribute" });
    }
  }

  if (issues.length > 0) {
    throw new AppError(
      400,
      "INVALID_ATTRIBUTES",
      "Product attributes are invalid",
      issues,
    );
  }
  const validatedAttributes: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(parsedAttributes.data)) {
    if (
      typeof value !== "string" &&
      typeof value !== "number" &&
      typeof value !== "boolean"
    ) {
      throw new AppError(
        400,
        "INVALID_ATTRIBUTES",
        "Attribute values must be primitive",
      );
    }
    validatedAttributes[key] = value;
  }
  return validatedAttributes;
}

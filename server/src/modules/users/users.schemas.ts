import { z } from "zod";

const name = z.string().trim().min(1).max(80);
const phone = z
  .string()
  .trim()
  .regex(/^\+?[1-9]\d{7,14}$/, "Enter a valid phone number");

export const CreateProfileSchema = z.object({
  firstName: name,
  lastName: name,
  phone: phone.optional(),
});

export const UpdateProfileSchema = z
  .object({
    firstName: name.optional(),
    lastName: name.optional(),
    phone: phone.nullable().optional(),
  })
  .refine(
    (value) => Object.keys(value).length > 0,
    "Provide at least one field",
  );

export const CreateAddressSchema = z.object({
  label: z.string().trim().max(80).nullable().optional(),
  recipient: z.string().trim().min(1).max(120),
  phone,
  addressLine1: z.string().trim().min(1).max(200),
  addressLine2: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().min(1).max(100),
  state: z.string().trim().min(1).max(100),
  lga: z.string().trim().max(100).nullable().optional(),
  postalCode: z.string().trim().max(20).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  isDefault: z.boolean().optional(),
});

export const AddressIdParamsSchema = z.object({
  addressId: z.string().uuid(),
});

export type CreateProfileInput = z.infer<typeof CreateProfileSchema>;
export type UpdateProfileInput = z.infer<typeof UpdateProfileSchema>;
export type CreateAddressInput = z.infer<typeof CreateAddressSchema>;

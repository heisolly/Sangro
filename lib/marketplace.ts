export type Category = {
  id: string;
  name: string;
  slug: string;
};

export type Product = {
  id: string;
  seller: { id: string; displayName: string | null };
  category: Category;
  name: string;
  slug: string;
  description: string | null;
  unit: string;
  pricePerUnitKobo: string;
  minimumOrderQuantity: string;
  availableStock: string;
  harvestDate: string | null;
  bestBeforeDate: string | null;
  images: {
    id: string;
    url: string;
    altText: string | null;
  }[];
};

export type CursorPage<T> = {
  items: T[];
  nextCursor: string | null;
};

export type HomepageCatalog = {
  categories: (Pick<Category, "id" | "name" | "slug"> & {
    productCount: number;
    firstProductImageUrl: string | null;
  })[];
  freshProducts: Product[];
  categoryRows: {
    category: Pick<Category, "id" | "name" | "slug">;
    products: Product[];
  }[];
};

export type CartItem = {
  id: string;
  productId: string;
  sellerId: string;
  productName: string;
  sellerName: string;
  farmGatePickup: boolean;
  unit: string;
  quantity: string;
  unitPriceKobo: string;
  lineTotalKobo: string;
  minimumOrderQuantity: string;
  availableQuantity: string;
  imageUrl: string | null;
  available: boolean;
};

export type Cart = {
  cartId: string | null;
  items: CartItem[];
  subtotalKobo: string;
  updatedAt: string | null;
};

export type Address = {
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
  isDefault: boolean;
};

export type OrderGroup = {
  id: string;
  status: string;
  currency: string;
  subtotalKobo: string;
  deliveryFeeKobo: string;
  totalKobo: string;
  walletAmountKobo: string;
  cardAmountKobo: string;
  expiresAt: string | null;
  createdAt: string;
};

export type Payment = {
  id: string;
  orderGroupId: string;
  reference: string;
  status: string;
  method: string;
  amountKobo: string;
  currency: string;
  authorizationUrl: string | null;
  refundStatus: "PENDING" | "SUCCESS" | "FAILED" | null;
};

export type StartPaymentResult =
  { status: "PAID"; orderGroupId: string } | Payment;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type ApiRequestOptions = {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  token?: string;
  body?: unknown;
  headers?: HeadersInit;
};

export function getApiBaseUrl(
  configuredUrl = process.env.NEXT_PUBLIC_API_BASE_URL,
  nodeEnvironment = process.env.NODE_ENV,
): string {
  const baseUrl = configuredUrl?.trim();
  if (baseUrl) return baseUrl.replace(/\/+$/, "");
  if (nodeEnvironment === "development") return "http://localhost:4000";
  throw new Error("Set NEXT_PUBLIC_API_BASE_URL to the Fastify API URL.");
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const baseUrl = getApiBaseUrl();

  const headers = new Headers(options.headers);
  if (options.body !== undefined)
    headers.set("Content-Type", "application/json");
  if (options.token) headers.set("Authorization", `Bearer ${options.token}`);

  const response = await fetch(new URL(path, `${baseUrl}/`), {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    cache: "no-store",
  });

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ApiError(
      response.ok
        ? "The API returned an invalid response."
        : `The API request failed with status ${response.status}.`,
      response.status,
      null,
    );
  }

  if (!response.ok) {
    const error =
      payload && typeof payload === "object" && "error" in payload
        ? payload.error
        : null;
    const message =
      error && typeof error === "object" && "message" in error
        ? String(error.message)
        : `The API request failed with status ${response.status}.`;
    const code =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : null;
    throw new ApiError(message, response.status, code);
  }

  return payload as T;
}

export function formatNaira(kobo: string): string {
  const amount = BigInt(kobo);
  const hundred = BigInt(100);
  const naira = amount / hundred;
  const fraction = (amount % hundred).toString().padStart(2, "0");
  return `₦${new Intl.NumberFormat("en-NG").format(naira)}.${fraction}`;
}

export function formatQuantity(quantity: string): string {
  return Number(quantity).toLocaleString("en-NG", {
    maximumFractionDigits: 3,
  });
}

export function quantityToMilli(quantity: string): number {
  return Math.round(Number(quantity) * 1000);
}

export function milliToQuantity(quantity: number): string {
  return (quantity / 1000).toFixed(3).replace(/\.?0+$/, "");
}

export function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

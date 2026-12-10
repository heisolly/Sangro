import { describe, expect, it } from "vitest";
import { getApiBaseUrl } from "./marketplace";

describe("getApiBaseUrl", () => {
  it("uses the local Fastify URL by default in development", () => {
    expect(getApiBaseUrl(undefined, "development")).toBe(
      "http://localhost:4000",
    );
  });

  it("uses an explicitly configured API URL", () => {
    expect(getApiBaseUrl("https://api.sangro.example/", "production")).toBe(
      "https://api.sangro.example",
    );
  });

  it("requires an explicit URL outside development", () => {
    expect(() => getApiBaseUrl(undefined, "production")).toThrow(
      "Set NEXT_PUBLIC_API_BASE_URL to the Fastify API URL.",
    );
  });
});

import dotenv from "dotenv";
import { EnvironmentSchema } from "./environment.schema";

const initialNodeEnvironment = process.env.NODE_ENV;

if (initialNodeEnvironment !== "production") {
  dotenv.config({
    path: initialNodeEnvironment === "test" ? ".env.test" : ".env.development",
    quiet: true,
  });
}

const parsedEnvironment = EnvironmentSchema.safeParse({
  ...process.env,
  API_PORT: process.env.PORT ?? process.env.API_PORT,
});

if (!parsedEnvironment.success) {
  const issues = parsedEnvironment.error.issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("\n");

  throw new Error(`Invalid environment configuration:\n${issues}`);
}

export const env = parsedEnvironment.data;

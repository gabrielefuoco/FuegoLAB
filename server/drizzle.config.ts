import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: ["./src/core/db/schema.ts", "../plugins/*/server/schema.ts"],
  out: "./drizzle",
  dbCredentials: {
    url: process.env.DB_PATH ?? "../data/app.db",
  },
  verbose: true,
  strict: true,
});

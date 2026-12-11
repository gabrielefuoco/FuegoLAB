import { defineConfig } from "drizzle-kit";

/**
 * Configurazione drizzle-kit **del core**.
 *
 * La cartella `server/drizzle` (0000–0006) è la catena storica: contiene le tabelle del
 * core **e** quelle dei plugin nati dentro il core (books, fitness). Non si rigenera da
 * zero senza un rebuild del DB: cambiare lo `schema` qui sotto farebbe emettere `DROP
 * TABLE` per tutto ciò che sparisse dalla lista.
 *
 * Da ticket 133 le migration dei plugin vivono in `plugins/<id>/server/drizzle/`, con un
 * journal separato (`__pos_plugin_migrations`, baseline per i DB esistenti) e un proprio
 * `drizzle.config.ts` dentro il plugin (`out: ./server/drizzle`). Un plugin nuovo **non**
 * deve finire in questo file: qui restano solo i prefissi storici.
 */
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

import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export function createBudgetDatabase(now) {
  const sqlite = new DatabaseSync(":memory:");
  if (now) {
    sqlite.function("unixepoch", { varargs: true }, (...args) =>
      args.includes("subsec") ? now() / 1000 : Math.floor(now() / 1000));
  }
  sqlite.exec(readFileSync(new URL("../migrations/0001_onemap_budget.sql", import.meta.url), "utf8"));

  // Exercise the production SQL on SQLite. Each call has an await boundary, like D1.
  const binding = {
    withSession() { return this; },
    prepare(query) {
      const statement = sqlite.prepare(query);
      const bind = (...values) => ({
        async first(column) {
          const row = statement.get(...values);
          return column ? row?.[column] ?? null : row ?? null;
        },
        async run() {
          return { success: true, meta: { changes: statement.run(...values).changes } };
        },
      });
      return { ...bind(), bind };
    },
  };
  return { sqlite, binding };
}

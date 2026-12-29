import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

export function applyMigrations(
  sqlite: DatabaseSync,
  directory: string,
  options: { foreignKeys?: boolean } = {},
) {
  if (options.foreignKeys) sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(directory, file), "utf8"));
  }
}

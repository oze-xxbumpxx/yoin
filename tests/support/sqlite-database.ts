import type { DatabaseSync } from "node:sqlite";
import type { GroupDatabase, GroupStatement } from "../../src/contexts/group/index.ts";

export function sqliteDatabase(sqliteDatabaseSync: DatabaseSync): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement { return new Statement(this.sql, values); }
    async first<T>(): Promise<T | null> {
      return (sqliteDatabaseSync.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> { return this.execute<T>(); }
    execute<T>(): { results: T[] } {
      return { results: sqliteDatabaseSync.prepare(this.sql).all(...this.values) as T[] };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    async batch<T>(statements: GroupStatement[]) {
      sqliteDatabaseSync.exec("BEGIN");
      try {
        const results = statements.map((stmt) => (stmt as Statement).execute<T>());
        sqliteDatabaseSync.exec("COMMIT");
        return results;
      } catch (error) {
        sqliteDatabaseSync.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

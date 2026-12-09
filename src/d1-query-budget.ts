import type { GroupDatabase, GroupStatement } from "./contexts/group/index.ts";

const innerStatement = Symbol("innerStatement");
type MaybeWrappedStatement = GroupStatement & { [innerStatement]?: GroupStatement };

export class D1QueryBudget {
  private usedQueries = 0;
  private heldQueries = 0;

  constructor(readonly limit: number) {}

  get used() {
    return this.usedQueries;
  }

  remaining() {
    return Math.max(0, this.limit - this.usedQueries - this.heldQueries);
  }

  hold(count: number) {
    if (this.remaining() < count) return false;
    this.heldQueries += count;
    return true;
  }

  release(count: number) {
    this.heldQueries = Math.max(0, this.heldQueries - count);
  }

  consume(count = 1) {
    if (count > this.remaining()) throw new Error("d1_query_budget_exceeded");
    this.usedQueries += count;
  }
}

export function meteredDatabase(database: GroupDatabase, budget: D1QueryBudget): GroupDatabase {
  function wrap(statement: GroupStatement): GroupStatement {
    const wrapped: MaybeWrappedStatement = {
      bind: (...values: (string | number | null)[]) => wrap(statement.bind(...values)),
      first: async <T>() => {
        budget.consume();
        return await statement.first<T>();
      },
      all: async <T>() => {
        budget.consume();
        return await statement.all<T>();
      },
    };
    wrapped[innerStatement] = statement;
    return wrapped;
  }

  return {
    prepare: (sql) => wrap(database.prepare(sql)),
    batch: async <T>(statements: GroupStatement[]) => {
      budget.consume();
      const unwrapped = statements.map((statement) => (statement as MaybeWrappedStatement)[innerStatement] ?? statement);
      return await database.batch<T>(unwrapped);
    },
  };
}

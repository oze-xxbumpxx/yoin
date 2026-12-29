type BindValue = string | number | null;

export interface GroupStatement {
  bind(...values: BindValue[]): GroupStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
}

export interface GroupDatabase {
  prepare(query: string): GroupStatement;
  batch<T>(statements: GroupStatement[]): Promise<{ results: T[] }[]>;
}

type D1WithSession = GroupDatabase & {
  withSession?: (constraint: "first-primary") => GroupDatabase;
};

export function primaryDatabase(database: GroupDatabase): GroupDatabase {
  const binding = database as D1WithSession;
  return typeof binding.withSession === "function" ? binding.withSession("first-primary") : database;
}

export function groupQueries(db: GroupDatabase) {
  const query = (sql: string, ...values: BindValue[]) => db.prepare(sql).bind(...values);
  const guard = (condition: string, ...values: BindValue[]) =>
    query(`INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (${condition})`, ...values);
  const membership = `SELECT g.id, g.name, g.kind, g.status, g.owner_user_id AS ownerUserId,
    g.owner_user_id = u.id AS isOwner
    FROM groups_groups g JOIN groups_members m ON m.group_id = g.id JOIN groups_users u ON m.user_id = u.id
    WHERE m.status = 'active' AND u.status = 'active' AND u.id = ?`;

  return {
    query,
    guard,
    membership,
    user: (authUserId: string) => query(`
      SELECT id, status, display_name AS displayName FROM groups_users WHERE auth_user_id = ?
    `, authUserId).first<{ id: string; status: "active" | "withdrawing"; displayName: string }>(),
    insertUser: (id: string, authUserId: string, name: string, now: number) => query(`
      INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at)
      VALUES (?, ?, ?, 'active', ?)
    `, id, authUserId, name, now),
    insertGroup: (id: string, name: string, owner: string, kind: "shared" | "personal", now: number) => query(`
      INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, ?, ?, ?, 'active', ?)
    `, id, name, owner, kind, now),
    insertMember: (groupId: string, userId: string, now: number) => query(`
      INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')
    `, groupId, userId, now),
  };
}

function errorIs(error: unknown, fragment: string) {
  return error instanceof Error && (error.message.includes(fragment) ||
    (error.cause instanceof Error && error.cause.message.includes(fragment)));
}

export function isGuardFailure(error: unknown): boolean {
  return error instanceof Error && (error.message.includes("CHECK constraint failed: write_guard") ||
    (error.cause instanceof Error && error.cause.message.includes("CHECK constraint failed: write_guard")));
}

export function isUniqueFailure(error: unknown, fragment: string): boolean {
  return errorIs(error, "UNIQUE constraint failed") && errorIs(error, fragment);
}

export function isForeignKeyFailure(error: unknown): boolean {
  return errorIs(error, "FOREIGN KEY constraint failed");
}

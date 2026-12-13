import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { groupAccess } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase } from "../../../src/contexts/group/index.ts";

function migratedDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync("db/migrations").filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join("db/migrations", file), "utf8"));
  }
  return sqlite;
}

function unusedDb(): GroupDatabase {
  return {
    prepare: () => { throw new Error("activeMembersSelection does not read rows"); },
    batch: async () => { throw new Error("activeMembersSelection does not read rows"); },
  };
}

describe("groupAccess activeMembersSelection", () => {
  it("returns the select SQL and bound values without reading rows", () => {
    const groupId = "00000000-0000-7000-8000-000000000001";
    const excludeUserId = "00000000-0000-7000-8000-000000000002";
    const selection = groupAccess(unusedDb()).activeMembersSelection(groupId, excludeUserId);
    expect(selection.values).toEqual([groupId, excludeUserId]);
    expect(selection.sql).toContain("m.status = 'active'");
    expect(selection.sql).toContain("u.status = 'active'");
    expect(selection.sql).toContain("userId");
    expect(selection.sql).toContain("groupId");
  });

  it("selects only active members and active users in the group, excluding the actor", () => {
    const sqlite = migratedDatabase();
    const groupId = "00000000-0000-7000-8000-000000000001";
    const otherGroupId = "00000000-0000-7000-8000-000000000002";
    const owner = "00000000-0000-7000-8000-000000000003";
    const active = "00000000-0000-7000-8000-000000000004";
    const leaving = "00000000-0000-7000-8000-000000000005";
    const withdrawing = "00000000-0000-7000-8000-000000000006";
    const otherGroupMember = "00000000-0000-7000-8000-000000000007";
    for (const [id, status] of [
      [owner, "active"], [active, "active"], [leaving, "active"], [withdrawing, "withdrawing"], [otherGroupMember, "active"],
    ] as const) {
      sqlite.prepare("INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, 'User', ?, 0)")
        .run(id, id, status);
    }
    for (const id of [groupId, otherGroupId]) {
      sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, 'Group', ?, 'shared', 'active', 0)")
        .run(id, owner);
    }
    for (const [group, user, status] of [
      [groupId, owner, "active"], [groupId, active, "active"], [groupId, leaving, "leaving"], [groupId, withdrawing, "active"],
      [otherGroupId, otherGroupMember, "active"],
    ] as const) {
      sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, 0, ?)")
        .run(group, user, status);
    }

    const selection = groupAccess(unusedDb()).activeMembersSelection(groupId, owner);
    const rows = sqlite.prepare(`WITH active_members AS (${selection.sql})
      SELECT userId, groupId FROM active_members`).all(...selection.values);
    expect(rows).toEqual([expect.objectContaining({ userId: active, groupId })]);
    sqlite.close();
  });
});

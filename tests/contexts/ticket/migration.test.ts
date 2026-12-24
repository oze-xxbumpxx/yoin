import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

const migrationDirectory = "db/migrations";
const files = readdirSync(migrationDirectory).filter((file) => file.endsWith(".sql")).sort();
const ticketMigration = files.find((file) => readFileSync(join(migrationDirectory, file), "utf8").includes("ticket_ticket_applications"));
const distributionMigration = files.find((file) => readFileSync(join(migrationDirectory, file), "utf8").includes("ticket_distributions"));
if (ticketMigration === undefined) throw new Error("Ticket migration missing");
if (distributionMigration === undefined) throw new Error("Ticket distribution migration missing");

function database(through?: string) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of files) {
    if (through !== undefined && file > through) break;
    sqlite.exec(readFileSync(join(migrationDirectory, file), "utf8"));
  }
  return sqlite;
}

function schemaRows(sqlite: DatabaseSync) {
  return sqlite.prepare(`SELECT type, name, tbl_name AS tableName, sql FROM sqlite_master
    WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`).all();
}

function fixture(sqlite: DatabaseSync) {
  const user = "00000000-0000-7000-8000-000000000001";
  const group = "00000000-0000-7000-8000-000000000002";
  const venue = "00000000-0000-7000-8000-000000000003";
  const concert = "00000000-0000-7000-8000-000000000004";
  sqlite.prepare("INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, 'User', 'active', 0)")
    .run(user, user);
  sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, 'Group', ?, 'shared', 'active', 0)")
    .run(group, user);
  sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Venue')").run(venue, group);
  sqlite.prepare("INSERT INTO catalog_concerts (id, group_id, venue_id, title, date) VALUES (?, ?, ?, 'Concert', '2027-01-01')")
    .run(concert, group, venue);
  return { user, group, concert };
}

describe("C06 ticket and reminder migration", () => {
  it("applies to an empty local database and to one migrated up to the previous migration, but not twice", () => {
    const empty = database();
    const index = files.indexOf(ticketMigration);
    const incremental = database(files[index - 1]);
    expect(() => incremental.exec(readFileSync(join(migrationDirectory, ticketMigration), "utf8"))).not.toThrow();
    for (const file of files.slice(index + 1)) incremental.exec(readFileSync(join(migrationDirectory, file), "utf8"));
    expect(schemaRows(incremental)).toEqual(schemaRows(empty));
    expect(() => incremental.exec(readFileSync(join(migrationDirectory, ticketMigration), "utf8"))).toThrow();
    empty.close();
    incremental.close();
  });

  it("creates the ticket and reminder constraints, keys and indexes required by the data model", () => {
    const sqlite = database();
    const tables = sqlite.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'
      AND name IN ('ticket_ticket_applications', 'notification_reminders') ORDER BY name`).all().map((row) => String(row.name));
    expect(tables).toEqual(["notification_reminders", "ticket_ticket_applications"]);
    const ticketSql = String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'ticket_ticket_applications'").get()?.sql);
    expect(ticketSql).toContain("ticket_applications_quantity");
    expect(ticketSql).toContain("BETWEEN 1 AND 99");
    expect(ticketSql).toContain("'convenience', 'smart'");
    expect(ticketSql).toContain("'applied', 'won', 'lost', 'paid', 'picked_up'");
    const reminderSql = String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'notification_reminders'").get()?.sql);
    expect(reminderSql).toContain("notification_reminders_attempts");
    expect(reminderSql).toContain("BETWEEN 0 AND 4");
    expect(reminderSql).toContain("notification_reminders_retry_status");
    expect(reminderSql).toContain("'scheduled', 'sending', 'sent', 'canceled', 'held'");
    const indexes = sqlite.prepare(`SELECT name, tbl_name AS tableName, sql FROM sqlite_master WHERE type = 'index'
      AND tbl_name IN ('ticket_ticket_applications', 'notification_reminders') ORDER BY name`).all();
    expect(indexes.map((row) => row.name)).toEqual(expect.arrayContaining([
      "notification_reminders_dedupe_key_unique", "notification_reminders_status_send_at",
    ]));
    expect(String(indexes.find((row) => row.name === "notification_reminders_status_send_at")?.sql)).toContain("status");
    expect(String(indexes.find((row) => row.name === "notification_reminders_status_send_at")?.sql)).toContain("send_at");
    sqlite.close();
  });

  it("enforces cross-context RESTRICT keys, reminder dedupe uniqueness and ticket value boundaries", () => {
    const sqlite = database();
    const { user, group, concert } = fixture(sqlite);
    const application = "00000000-0000-7000-8000-000000000005";
    const insert = sqlite.prepare(`INSERT INTO ticket_ticket_applications
      (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status,
        result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, ?, ?, ?, NULL, NULL, NULL, NULL, 0, 0)`);
    expect(() => insert.run(application, group, concert, user, 1, "convenience", "applied")).not.toThrow();
    for (const [quantity, method, status] of [[0, "convenience", "applied"], [100, "convenience", "applied"],
      [1, "counter", "applied"], [1, "convenience", "expired"]] as const) {
      expect(() => insert.run("00000000-0000-7000-8000-0000000000ff", group, concert, user, quantity, method, status)).toThrow(/CHECK/u);
    }
    expect(() => sqlite.prepare("DELETE FROM groups_users WHERE id = ?").run(user)).toThrow(/FOREIGN KEY/u);
    expect(() => sqlite.prepare("DELETE FROM catalog_concerts WHERE id = ?").run(concert)).toThrow(/FOREIGN KEY/u);

    const reminder = `INSERT INTO notification_reminders
      (id, user_id, dedupe_key, send_at, attempts, retry_at, recover_until, title, body, url, status, claimed_at, sent_at)
      VALUES (?, ?, ?, 0, 0, NULL, 1, 'Title', 'Body', NULL, 'scheduled', NULL, NULL)`;
    sqlite.prepare(reminder).run("00000000-0000-7000-8000-000000000006", user, "ticket:app:result");
    expect(() => sqlite.prepare(reminder).run("00000000-0000-7000-8000-000000000007", user, "ticket:app:result")).toThrow(/UNIQUE/u);
    expect(() => sqlite.prepare(`INSERT INTO notification_reminders
      (id, user_id, dedupe_key, send_at, attempts, retry_at, recover_until, title, body, url, status, claimed_at, sent_at)
      VALUES (?, ?, ?, 0, 5, NULL, 1, 'Title', 'Body', NULL, 'scheduled', NULL, NULL)`)
      .run("00000000-0000-7000-8000-000000000008", user, "ticket:app:bad-attempts")).toThrow(/CHECK/u);
    expect(() => sqlite.prepare(`INSERT INTO notification_reminders
      (id, user_id, dedupe_key, send_at, attempts, retry_at, recover_until, title, body, url, status, claimed_at, sent_at)
      VALUES (?, ?, ?, 0, 0, 1, 1, 'Title', 'Body', NULL, 'scheduled', NULL, NULL)`)
      .run("00000000-0000-7000-8000-000000000009", user, "ticket:app:bad-retry")).toThrow(/CHECK/u);
    sqlite.close();
  });
});

describe("TR01 ticket distribution migration", () => {
  it("applies to empty and incremental local databases exactly once", () => {
    const empty = database();
    const index = files.indexOf(distributionMigration);
    const incremental = database(files[index - 1]);
    expect(() => incremental.exec(readFileSync(join(migrationDirectory, distributionMigration), "utf8"))).not.toThrow();
    for (const file of files.slice(index + 1)) incremental.exec(readFileSync(join(migrationDirectory, file), "utf8"));
    expect(schemaRows(incremental)).toEqual(schemaRows(empty));
    expect(() => incremental.exec(readFileSync(join(migrationDirectory, distributionMigration), "utf8"))).toThrow();
    empty.close();
    incremental.close();
  });

  it("creates the composite key, recipient checks and foreign keys required by the data model", () => {
    const sqlite = database();
    const sql = String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'ticket_distributions'").get()?.sql);
    expect(sql).toContain("PRIMARY KEY(`ticket_application_id`, `seq`)");
    expect(sql).toContain("ticket_distributions_seq");
    expect(sql).toContain("BETWEEN 1 AND 99");
    expect(sql).toContain("ticket_distributions_recipient");
    expect(sql).toContain("NOT (");
    expect(sql).toContain("ticket_distributions_guest_name");
    expect(sql).toContain("length(trim");
    expect(sql).toContain("ticket_distributions_not_empty");
    expect(sql).toContain("REFERENCES `ticket_ticket_applications`(`id`) ON UPDATE no action ON DELETE cascade");
    expect(sql).toContain("REFERENCES `groups_users`(`id`) ON UPDATE no action ON DELETE restrict");
    sqlite.close();
  });

  it("cascades with the application, restricts deleting a recipient and rejects invalid rows", () => {
    const sqlite = database();
    const { user, group, concert } = fixture(sqlite);
    const application = "00000000-0000-7000-8000-000000000005";
    sqlite.prepare(`INSERT INTO ticket_ticket_applications
      (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status,
        result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, 3, 'smart', 'won', NULL, NULL, NULL, NULL, 0, 0)`).run(application, group, concert, user);
    const insert = sqlite.prepare(`INSERT INTO ticket_distributions
      (ticket_application_id, seq, user_id, guest_name, distributed_at) VALUES (?, ?, ?, ?, ?)`);
    insert.run(application, 1, user, null, 1);
    insert.run(application, 2, null, "母", null);
    insert.run(application, 3, null, null, 1);
    expect(sqlite.prepare("SELECT count(*) AS n FROM ticket_distributions WHERE ticket_application_id = ?").get(application))
      .toMatchObject({ n: 3 });
    expect(() => sqlite.prepare("DELETE FROM groups_users WHERE id = ?").run(user)).toThrow(/FOREIGN KEY/u);
    expect(() => sqlite.prepare("DELETE FROM ticket_ticket_applications WHERE id = ?").run(application)).not.toThrow();
    expect(sqlite.prepare("SELECT count(*) AS n FROM ticket_distributions WHERE ticket_application_id = ?").get(application))
      .toMatchObject({ n: 0 });
    sqlite.prepare(`INSERT INTO ticket_ticket_applications
      (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status,
        result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, 3, 'smart', 'won', NULL, NULL, NULL, NULL, 0, 0)`).run(application, group, concert, user);
    for (const [seq, userId, guestName, distributedAt] of [
      [0, user, null, null], [100, user, null, null], [1, user, "母", null], [1, null, null, null],
      [1, null, "   ", null], [1, null, "あ".repeat(51), null],
    ] as const) {
      expect(() => insert.run(application, seq, userId, guestName, distributedAt)).toThrow(/CHECK/u);
    }
    expect(() => insert.run(application, 1, null, null, 1)).not.toThrow();
    sqlite.close();
  });
});

describe("C06 send-log migration", () => {
  const sendMigrationDirectory = join(migrationDirectory, "send-log");
  const sendFiles = readdirSync(sendMigrationDirectory).filter((file) => file.endsWith(".sql")).sort();

  function sendDatabase(through?: string | null) {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec("PRAGMA foreign_keys = ON");
    if (through === null) return sqlite;
    for (const file of sendFiles) {
      if (through !== undefined && file > through) break;
      sqlite.exec(readFileSync(join(sendMigrationDirectory, file), "utf8"));
    }
    return sqlite;
  }

  it("applies the send-log migrations to empty and incremental local databases, but not twice", () => {
    const empty = sendDatabase();
    for (const [index, file] of sendFiles.entries()) {
      const incremental = sendDatabase(index === 0 ? null : sendFiles[index - 1]);
      expect(() => incremental.exec(readFileSync(join(sendMigrationDirectory, file), "utf8"))).not.toThrow();
      for (const later of sendFiles.slice(index + 1)) incremental.exec(readFileSync(join(sendMigrationDirectory, later), "utf8"));
      expect(schemaRows(incremental)).toEqual(schemaRows(empty));
      expect(() => incremental.exec(readFileSync(join(sendMigrationDirectory, file), "utf8"))).toThrow();
      incremental.close();
    }
    empty.close();
  });

  it("creates the control, send-log and revocation constraints required for rollback reconciliation", () => {
    const sqlite = sendDatabase();
    const controlSql = String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'control'").get()?.sql);
    expect(controlSql).toContain("control_singleton");
    expect(controlSql).toContain("paused_at");
    expect(controlSql).toContain("reconciled_at");
    const sendLogSql = String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'send_log'").get()?.sql);
    expect(sendLogSql).toContain("send_at");
    expect(sendLogSql).toContain("send_log_attempt_no");
    expect(sendLogSql).toContain("BETWEEN 1 AND 4");
    const revocationSql = String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'revocations'").get()?.sql);
    expect(revocationSql).toContain("revocations_status_check");
    expect(revocationSql).toContain("'pending', 'completed', 'aborted'");
    expect(revocationSql).toContain("reconciled_pause_at");
    const indexes = sqlite.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'index'
      AND tbl_name = 'revocations'`).all();
    expect(indexes.map((row) => row.name)).toContain("revocations_one_pending_per_user");
    expect(String(indexes.find((row) => row.name === "revocations_one_pending_per_user")?.sql)).toContain("WHERE `status` = 'pending'");
    sqlite.close();
  });
});

describe("C07 main database table inventory", () => {
  it("contains exactly the thirty-five business tables and verifies write_guards separately", () => {
    const sqlite = database();
    const tables = sqlite.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
      ORDER BY name`).all().map((row) => String(row.name));
    expect(tables).toEqual([
      "attendance_attendance_records",
      "attendance_attendances",
      "attendance_companions",
      "attendance_concert_snapshots",
      "auth_account",
      "auth_passkey",
      "auth_session",
      "auth_user",
      "auth_verification",
      "catalog_artists",
      "catalog_concert_artists",
      "catalog_concert_change_notices",
      "catalog_concerts",
      "catalog_drafts",
      "catalog_setlist_items",
      "catalog_setlists",
      "catalog_tours",
      "catalog_venues",
      "groups_erasure_jobs",
      "groups_groups",
      "groups_invite_links",
      "groups_members",
      "groups_recovery_links",
      "groups_setup_state",
      "groups_users",
      "merch_buyers",
      "merch_drafts",
      "merch_image_confirmations",
      "merch_items",
      "merch_lists",
      "merch_object_deletions",
      "merch_prefix_sweeps",
      "merch_r2_usage",
      "merch_requests",
      "merch_upload_grants",
      "notification_push_subscriptions",
      "notification_reminder_deliveries",
      "notification_reminders",
      "ticket_distributions",
      "ticket_ticket_applications",
      "write_guards",
    ]);
    const businessTables = tables.filter((name) =>
      !name.startsWith("auth_") && name !== "write_guards");
    expect(businessTables).toEqual([
      "attendance_attendance_records",
      "attendance_attendances",
      "attendance_companions",
      "attendance_concert_snapshots",
      "catalog_artists",
      "catalog_concert_artists",
      "catalog_concert_change_notices",
      "catalog_concerts",
      "catalog_drafts",
      "catalog_setlist_items",
      "catalog_setlists",
      "catalog_tours",
      "catalog_venues",
      "groups_erasure_jobs",
      "groups_groups",
      "groups_invite_links",
      "groups_members",
      "groups_recovery_links",
      "groups_setup_state",
      "groups_users",
      "merch_buyers",
      "merch_drafts",
      "merch_image_confirmations",
      "merch_items",
      "merch_lists",
      "merch_object_deletions",
      "merch_prefix_sweeps",
      "merch_r2_usage",
      "merch_requests",
      "merch_upload_grants",
      "notification_push_subscriptions",
      "notification_reminder_deliveries",
      "notification_reminders",
      "ticket_distributions",
      "ticket_ticket_applications",
    ]);
    expect(businessTables).toHaveLength(35);

    const sendLogSqlite = new DatabaseSync(":memory:");
    for (const file of readdirSync(join(migrationDirectory, "send-log")).filter((name) => name.endsWith(".sql")).sort()) {
      sendLogSqlite.exec(readFileSync(join(migrationDirectory, "send-log", file), "utf8"));
    }
    const sendLogTables = sendLogSqlite.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
      ORDER BY name`).all().map((row) => String(row.name));
    expect(sendLogTables).toEqual(["control", "erasure_log", "revocations", "send_log"]);
    sendLogSqlite.close();

    const guardSql = String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'write_guards'").get()?.sql);
    expect(guardSql).toContain("write_guard");
    expect(guardSql).toContain("CHECK(\"write_guards\".\"ok\" = 1)");
    sqlite.close();
  });
});

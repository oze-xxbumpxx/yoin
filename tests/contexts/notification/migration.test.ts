import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

const migrationDirectory = "db/migrations";
const files = readdirSync(migrationDirectory).filter((file) => file.endsWith(".sql")).sort();
const reminderMigration = files.find((file) => readFileSync(join(migrationDirectory, file), "utf8").includes("notification_reminders"));
if (reminderMigration === undefined) throw new Error("Ticket and reminder migration missing");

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

function insertParents(sqlite: DatabaseSync) {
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

function insertApplication(sqlite: DatabaseSync, overrides: Record<string, unknown> = {}) {
  const { user, group, concert } = insertParents(sqlite);
  const values = {
    id: "00000000-0000-7000-8000-000000000010", groupId: group, concertId: concert, applicantUserId: user,
    quantity: 1, pickupMethod: "convenience", status: "applied", ...overrides,
  };
  sqlite.prepare(`INSERT INTO ticket_ticket_applications
    (id, group_id, concert_id, applicant_user_id, quantity, pickup_method, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)`)
    .run(values.id, values.groupId, values.concertId, values.applicantUserId, values.quantity, values.pickupMethod, values.status);
  return values;
}

describe("C06 ticket application and reminder migration", () => {
  it("applies to an empty local database and to one migrated up to the previous migration, but not twice", () => {
    const empty = database();
    const index = files.indexOf(reminderMigration);
    const previous = files[index - 1];
    expect(previous).toBeDefined();
    const incremental = database(previous);
    const sql = readFileSync(join(migrationDirectory, reminderMigration), "utf8");
    expect(() => incremental.exec(sql)).not.toThrow();
    for (const file of files.slice(index + 1)) incremental.exec(readFileSync(join(migrationDirectory, file), "utf8"));
    expect(schemaRows(incremental)).toEqual(schemaRows(empty));
    expect(() => incremental.exec(sql)).toThrow();
    empty.close();
    incremental.close();
  });

  it("creates the reminder keys, indexes, checks and restrict foreign keys required by the data model", () => {
    const sqlite = database();
    expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('ticket_ticket_applications', 'notification_reminders') ORDER BY name")
      .all().map((row) => String(row.name))).toEqual(["notification_reminders", "ticket_ticket_applications"]);
    const indexes = sqlite.prepare("PRAGMA index_list('notification_reminders')").all()
      .filter((row) => String(row.name).startsWith("notification_reminders_"));
    expect(indexes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "notification_reminders_dedupe_key_unique", unique: 1 }),
      expect.objectContaining({ name: "notification_reminders_status_send_at", unique: 0 }),
    ]));
    const indexedColumns = sqlite.prepare("PRAGMA index_info('notification_reminders_status_send_at')").all().map((row) => row.name);
    expect(indexedColumns).toEqual(["status", "send_at"]);
    const reminderSql = String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'notification_reminders'").get()?.sql);
    expect(reminderSql).toContain("notification_reminders_attempts");
    expect(reminderSql).toContain("notification_reminders_retry_status");
    expect(reminderSql).toContain("'scheduled', 'sending', 'sent', 'canceled', 'held'");
    const reminderKeys = sqlite.prepare("PRAGMA foreign_key_list('notification_reminders')").all();
    expect(reminderKeys).toEqual([expect.objectContaining({ table: "groups_users", from: "user_id", to: "id", on_delete: "RESTRICT" })]);
    const ticketSql = String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'ticket_ticket_applications'").get()?.sql);
    expect(ticketSql).toContain("BETWEEN 1 AND 99");
    expect(ticketSql).toContain("'convenience', 'smart'");
    expect(ticketSql).toContain("'applied', 'won', 'lost', 'paid', 'picked_up'");
    const ticketKeys = sqlite.prepare("PRAGMA foreign_key_list('ticket_ticket_applications')").all();
    expect(ticketKeys).toEqual(expect.arrayContaining([
      expect.objectContaining({ table: "groups_groups", from: "group_id", on_delete: "RESTRICT" }),
      expect.objectContaining({ table: "catalog_concerts", from: "concert_id", on_delete: "RESTRICT" }),
      expect.objectContaining({ table: "groups_users", from: "applicant_user_id", on_delete: "RESTRICT" }),
    ]));
    sqlite.close();
  });

  it("enforces ticket and reminder constraints in the local database", () => {
    const sqlite = database();
    insertApplication(sqlite);
    for (const quantity of [0, 100]) {
      expect(() => sqlite.prepare(`INSERT INTO ticket_ticket_applications
        (id, group_id, concert_id, applicant_user_id, quantity, pickup_method, status, created_at, updated_at)
        SELECT 'bad-' || ?, group_id, concert_id, applicant_user_id, ?, pickup_method, status, 0, 0 FROM ticket_ticket_applications`)
        .run(String(quantity), quantity)).toThrow(/CHECK/u);
    }
    expect(() => sqlite.prepare(`INSERT INTO notification_reminders
      (id, user_id, dedupe_key, send_at, attempts, recover_until, title, body, status)
      SELECT 'reminder', applicant_user_id, 'dedupe', 0, 0, 0, 'Title', 'Body', 'scheduled' FROM ticket_ticket_applications`).run())
      .not.toThrow();
    expect(() => sqlite.prepare(`INSERT INTO notification_reminders
      (id, user_id, dedupe_key, send_at, attempts, recover_until, title, body, status)
      SELECT 'duplicate', applicant_user_id, 'dedupe', 0, 0, 0, 'Title', 'Body', 'scheduled' FROM ticket_ticket_applications`).run())
      .toThrow(/UNIQUE/u);
    expect(() => sqlite.prepare("UPDATE notification_reminders SET attempts = 5 WHERE id = 'reminder'").run()).toThrow(/CHECK/u);
    expect(() => sqlite.prepare("UPDATE notification_reminders SET retry_at = 1 WHERE id = 'reminder'").run()).toThrow(/CHECK/u);
    expect(() => sqlite.prepare("UPDATE notification_reminders SET status = 'sending', retry_at = 1 WHERE id = 'reminder'").run()).not.toThrow();
    expect(() => sqlite.prepare("DELETE FROM groups_users").run()).toThrow(/FOREIGN KEY/u);
    expect(() => sqlite.prepare("DELETE FROM catalog_concerts").run()).toThrow(/FOREIGN KEY/u);
    expect(() => sqlite.prepare("DELETE FROM groups_groups").run()).toThrow(/FOREIGN KEY/u);
    sqlite.close();
  });
});

describe("C06 push subscription, delivery and send-log migrations", () => {
  const pushMigration = files.find((file) => readFileSync(join(migrationDirectory, file), "utf8").includes("notification_push_subscriptions"));
  if (pushMigration === undefined) throw new Error("Push subscription migration missing");
  const sendLogDirectory = join(migrationDirectory, "send-log");
  const sendLogFiles = readdirSync(sendLogDirectory).filter((file) => file.endsWith(".sql")).sort();
  const sendLogMigration = sendLogFiles.find((file) => readFileSync(join(sendLogDirectory, file), "utf8").includes("send_log"));
  if (sendLogMigration === undefined) throw new Error("Send-log migration missing");

  function sendLogDatabase(through?: string) {
    const sqlite = new DatabaseSync(":memory:");
    for (const file of sendLogFiles) {
      if (through !== undefined && file > through) break;
      sqlite.exec(readFileSync(join(sendLogDirectory, file), "utf8"));
    }
    return sqlite;
  }

  it("applies the main push migration to empty and previous local databases, but not twice", () => {
    const empty = database();
    const index = files.indexOf(pushMigration);
    const incremental = database(files[index - 1]);
    const sql = readFileSync(join(migrationDirectory, pushMigration), "utf8");
    expect(() => incremental.exec(sql)).not.toThrow();
    for (const file of files.slice(index + 1)) incremental.exec(readFileSync(join(migrationDirectory, file), "utf8"));
    expect(schemaRows(incremental)).toEqual(schemaRows(empty));
    expect(() => incremental.exec(sql)).toThrow();
    empty.close();
    incremental.close();
  });

  it("applies the send-log migration to empty and previous local databases, but not twice", () => {
    const empty = sendLogDatabase();
    const index = sendLogFiles.indexOf(sendLogMigration);
    const incremental = sendLogDatabase(sendLogFiles[index - 1]);
    const sql = readFileSync(join(sendLogDirectory, sendLogMigration), "utf8");
    expect(() => incremental.exec(sql)).not.toThrow();
    for (const file of sendLogFiles.slice(index + 1)) incremental.exec(readFileSync(join(sendLogDirectory, file), "utf8"));
    expect(schemaRows(incremental)).toEqual(schemaRows(empty));
    expect(() => incremental.exec(sql)).toThrow();
    empty.close();
    incremental.close();
  });

  it("creates the documented subscription and delivery keys, checks and indexes", () => {
    const sqlite = database();
    const subscriptionSql = String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'notification_push_subscriptions'").get()?.sql);
    for (const column of ["id", "user_id", "endpoint", "p256dh", "auth", "label", "created_at", "last_failed_at"]) {
      expect(subscriptionSql).toContain(`\`${column}\``);
    }
    const subscriptionIndexes = sqlite.prepare("PRAGMA index_list('notification_push_subscriptions')").all();
    expect(subscriptionIndexes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "notification_push_subscriptions_endpoint_unique", unique: 1 }),
    ]));
    const subscriptionKeys = sqlite.prepare("PRAGMA foreign_key_list('notification_push_subscriptions')").all();
    expect(subscriptionKeys).toEqual([expect.objectContaining({ table: "groups_users", from: "user_id", to: "id", on_delete: "RESTRICT" })]);

    const deliverySql = String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'notification_reminder_deliveries'").get()?.sql);
    expect(deliverySql).toContain("'sent', 'failed', 'gone'");
    expect(deliverySql).toContain("BETWEEN 1 AND 4");
    expect(deliverySql).toContain("PRIMARY KEY(`reminder_id`, `push_subscription_id`)");
    const deliveryKeys = sqlite.prepare("PRAGMA foreign_key_list('notification_reminder_deliveries')").all();
    expect(deliveryKeys).toEqual(expect.arrayContaining([
      expect.objectContaining({ table: "notification_reminders", from: "reminder_id", on_delete: "CASCADE" }),
      expect.objectContaining({ table: "notification_push_subscriptions", from: "push_subscription_id", on_delete: "CASCADE" }),
    ]));
    sqlite.close();
  });

  it("creates the documented send-log and control shapes in the second database", () => {
    const sqlite = sendLogDatabase();
    const sendLogSql = String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'send_log'").get()?.sql);
    for (const column of ["reminder_id", "push_subscription_id", "attempt_no", "sent_at", "send_at"]) {
      expect(sendLogSql).toContain(`\`${column}\``);
    }
    expect(sendLogSql).toContain("PRIMARY KEY(`reminder_id`, `push_subscription_id`, `attempt_no`)");
    expect(sendLogSql).toContain("BETWEEN 1 AND 4");
    expect(() => sqlite.prepare("INSERT INTO send_log VALUES ('r', 'd', 0, 1, 1)").run()).toThrow(/CHECK/u);
    sqlite.prepare("INSERT INTO send_log VALUES ('r', 'd', 1, 1, 1)").run();
    expect(() => sqlite.prepare("INSERT INTO send_log VALUES ('r', 'd', 1, 2, 1)").run()).toThrow(/UNIQUE/u);
    const controlSql = String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'control'").get()?.sql);
    expect(controlSql).toContain("`id` = 1");
    sqlite.close();
  });
});

import { DatabaseSync } from "node:sqlite";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  desiredTicketReminders, japanMonthDayTime, notificationReminderService, paymentEveSendAt,
} from "../../../src/contexts/notification/index.ts";
import type { TicketReminderSnapshot } from "../../../src/contexts/notification/index.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";



function sqliteDatabase(sqlite: DatabaseSync): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement { return new Statement(this.sql, values); }
    async first<T>(): Promise<T | null> {
      return (sqlite.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> {
      return { results: sqlite.prepare(this.sql).all(...this.values) as T[] };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    async batch() { return []; },
  };
}

const hour = 60 * 60_000;
const jst = (text: string) => Date.parse(`${text}+09:00`);

function snapshot(overrides: Partial<TicketReminderSnapshot> = {}): TicketReminderSnapshot {
  return {
    applicationId: "01936a5c-7c00-7000-8000-000000000001",
    groupId: "01936a5c-7c00-7000-8000-000000000002",
    applicantUserId: "01936a5c-7c00-7000-8000-000000000003",
    status: "applied",
    concertTitle: "Spring Live",
    saleName: "FC先行",
    resultAnnouncedAt: null,
    paymentDeadline: null,
    pickupStartsAt: null,
    ...overrides,
  };
}

describe("N01 reminder time calculation", () => {
  it("uses JST 20:00 on the day before payment deadlines, including across a date boundary", () => {
    expect(paymentEveSendAt(jst("2027-01-10T21:00:00"))).toBe(jst("2027-01-09T20:00:00"));
    expect(paymentEveSendAt(jst("2027-01-01T00:30:00"))).toBe(jst("2026-12-31T20:00:00"));
    expect(japanMonthDayTime(jst("2027-01-08T12:00:00"))).toBe("1/8 12:00");
  });

  it("creates a late payment reminder before, but not exactly at, its recovery deadline", () => {
    const deadline = jst("2027-01-10T12:00:00");
    for (const [nowText, expected] of [["2027-01-10T09:30:00", true], ["2027-01-10T10:00:00", false]] as const) {
      const rows = desiredTicketReminders(snapshot({ status: "won", paymentDeadline: deadline }), jst(nowText));
      expect(rows.some((row) => row.kind === "payment:3h")).toBe(expected);
    }
  });

  it("creates a late previous-evening reminder before, but not exactly at, its recovery deadline", () => {
    const deadline = jst("2027-01-11T12:00:00");
    for (const [nowText, expected] of [["2027-01-10T20:30:00", true], ["2027-01-10T21:00:00", false]] as const) {
      const rows = desiredTicketReminders(snapshot({ status: "won", paymentDeadline: deadline }), jst(nowText));
      expect(rows.some((row) => row.kind === "payment:eve")).toBe(expected);
    }
  });

  it("selects exactly the reminder kinds and times required by each application status", () => {
    const time = fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2035, 0, 1) });
    const nullableTime = fc.option(time, { nil: null });
    fc.assert(fc.property(
      fc.constantFrom("applied", "won", "lost", "paid", "picked_up"),
      nullableTime,
      nullableTime,
      nullableTime,
      time,
      (status, resultAnnouncedAt, paymentDeadline, pickupStartsAt, now) => {
        const input = snapshot({ status, resultAnnouncedAt, paymentDeadline, pickupStartsAt });
        const first = desiredTicketReminders(input, now);
        const second = desiredTicketReminders(input, now);
        expect(second).toEqual(first);
        expect(new Set(first.map((row) => row.dedupeKey)).size).toBe(first.length);
        const expectedKinds = status === "applied" && resultAnnouncedAt !== null ? ["result"]
          : status === "won" && paymentDeadline !== null ? ["payment:eve", "payment:3h"]
          : status === "paid" && pickupStartsAt !== null ? ["pickup"]
          : [];
        const notExpired = (kind: string, sendAt: number, recoverUntil: number) => now < recoverUntil &&
          expectedKinds.includes(kind);
        expect(first.every((row) => notExpired(row.kind, row.sendAt, row.recoverUntil))).toBe(true);
        for (const row of first) {
          if (row.kind === "result") {
            expect(row.sendAt).toBe(resultAnnouncedAt);
            expect(row.recoverUntil).toBe(Number(resultAnnouncedAt) + hour);
            expect(row.title).toBe(`結果発表は${japanMonthDayTime(Number(resultAnnouncedAt))}です`);
          }
          if (row.kind === "payment:eve" || row.kind === "payment:3h") {
            const sendAt = row.kind === "payment:eve" ? paymentEveSendAt(Number(paymentDeadline)) : Number(paymentDeadline) - 3 * hour;
            expect(row.sendAt).toBe(sendAt);
            expect(row.recoverUntil).toBe(Math.min(sendAt + hour, Number(paymentDeadline)));
            expect(row.title).toBe(`入金期限は${japanMonthDayTime(Number(paymentDeadline))}です`);
          }
          if (row.kind === "pickup") {
            expect(row.sendAt).toBe(pickupStartsAt);
            expect(row.recoverUntil).toBe(Number(pickupStartsAt) + hour);
            expect(row.title).toBe("受取が始まりました");
          }
          expect(row.body).toBe("Spring Live / FC先行");
        }
        for (const kind of expectedKinds) {
          const sendAt = kind === "result" ? Number(resultAnnouncedAt)
            : kind === "payment:eve" ? paymentEveSendAt(Number(paymentDeadline))
            : kind === "payment:3h" ? Number(paymentDeadline) - 3 * hour
            : Number(pickupStartsAt);
          const recoverUntil = kind.startsWith("payment:") ? Math.min(sendAt + hour, Number(paymentDeadline)) : sendAt + hour;
          if (now < recoverUntil) expect(first.map((row) => row.kind)).toContain(kind);
        }
      },
    ), { numRuns: 200 });
  });

  it("aligns generated snapshot transitions idempotently", async () => {
    const time = fc.integer({ min: Date.UTC(2027, 0, 1), max: Date.UTC(2028, 0, 1) });
    const nullableTime = fc.option(time, { nil: null });
    let sequence = 0;
    await fc.assert(fc.asyncProperty(
      fc.constantFrom("applied", "won", "lost", "paid", "picked_up"), nullableTime, nullableTime, nullableTime,
      fc.constantFrom("applied", "won", "lost", "paid", "picked_up"), nullableTime, nullableTime, nullableTime,
      async (
        firstStatus, firstResult, firstPayment, firstPickup,
        secondStatus, secondResult, secondPayment, secondPickup,
      ) => {
        sequence += 1;
        const sqlite = new DatabaseSync(":memory:");
        sqlite.exec("PRAGMA foreign_keys = ON");
        sqlite.exec(`CREATE TABLE groups_users (id text PRIMARY KEY NOT NULL);
          CREATE TABLE write_guards (ok integer NOT NULL CHECK (ok = 1));
          CREATE TABLE notification_reminders (
            id text PRIMARY KEY NOT NULL, user_id text NOT NULL REFERENCES groups_users(id) ON DELETE restrict,
            dedupe_key text NOT NULL UNIQUE, send_at integer NOT NULL, attempts integer DEFAULT 0 NOT NULL,
            retry_at integer, recover_until integer NOT NULL, title text NOT NULL, body text NOT NULL, url text,
            status text NOT NULL, claimed_at integer, sent_at integer
          );`);
        sqlite.prepare("INSERT INTO groups_users (id) VALUES ('user')").run();
        const service = notificationReminderService({ db: sqliteDatabase(sqlite), now: () => 0 });
        const applicationId = `application-${sequence}`;
        const firstInput = snapshot({
          applicationId, applicantUserId: "user", status: firstStatus,
          resultAnnouncedAt: firstResult, paymentDeadline: firstPayment, pickupStartsAt: firstPickup,
        });
        const secondInput = snapshot({
          applicationId, applicantUserId: "user", status: secondStatus,
          resultAnnouncedAt: secondResult, paymentDeadline: secondPayment, pickupStartsAt: secondPickup,
        });
        const execute = async (input: TicketReminderSnapshot) => {
          const desired = desiredTicketReminders(input, 0);
          const alignment = await service.alignForApplication(applicationId, "user", desired);
          for (const statement of alignment.statements as unknown as { sql: string; values: (string | number | null)[] }[]) {
            sqlite.prepare(statement.sql).run(...statement.values);
          }
          return desired;
        };
        await execute(firstInput);
        const desired = await execute(secondInput);
        const active = sqlite.prepare(`SELECT dedupe_key AS dedupeKey, send_at AS sendAt, recover_until AS recoverUntil, title
          FROM notification_reminders WHERE dedupe_key LIKE ? AND dedupe_key NOT LIKE 'history:%' ORDER BY dedupe_key`)
          .all(`ticket:${applicationId}:%`) as { dedupeKey: string; sendAt: number; recoverUntil: number; title: string }[];
        expect(active).toEqual(desired.map((row) => ({
          dedupeKey: row.dedupeKey, sendAt: row.sendAt, recoverUntil: row.recoverUntil, title: row.title,
        })).sort((left, right) => left.dedupeKey.localeCompare(right.dedupeKey)));
        const repeat = await service.alignForApplication(applicationId, "user", desired);
        expect(repeat.statements).toEqual([]);
        sqlite.close();
      },
    ), { numRuns: 60 });
  });

  it("does not rewrite or recreate a reminder after its recovery deadline when only the sale name changes", async () => {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec(`CREATE TABLE groups_users (id text PRIMARY KEY NOT NULL);
      CREATE TABLE notification_reminders (
        id text PRIMARY KEY NOT NULL, user_id text NOT NULL REFERENCES groups_users(id) ON DELETE restrict,
        dedupe_key text NOT NULL UNIQUE, send_at integer NOT NULL, attempts integer DEFAULT 0 NOT NULL,
        retry_at integer, recover_until integer NOT NULL, title text NOT NULL, body text NOT NULL, url text,
        status text NOT NULL, claimed_at integer, sent_at integer
      );`);
    sqlite.prepare("INSERT INTO groups_users (id) VALUES ('user')").run();
    const sendAt = jst("2027-01-05T12:00:00");
    sqlite.prepare(`INSERT INTO notification_reminders
      (id, user_id, dedupe_key, send_at, attempts, recover_until, title, body, url, status, claimed_at, sent_at)
      VALUES ('reminder', 'user', 'ticket:application:result', ?, 0, ?, '結果発表は1/5 12:00です', 'Spring Live / FC先行',
        '/groups/g/ticket-applications/application', 'scheduled', NULL, NULL)`).run(sendAt, sendAt + hour);
    const service = notificationReminderService({ db: sqliteDatabase(sqlite), now: () => sendAt + hour });
    const input = snapshot({
      applicationId: "application", applicantUserId: "user", resultAnnouncedAt: sendAt, saleName: "FC後発",
    });
    const unchanged = await service.alignTicketReminders(input);
    expect(unchanged.statements).toEqual([]);
    const missing = await service.alignTicketReminders({ ...input, applicationId: "missing" });
    expect(missing.statements).toEqual([]);
    sqlite.close();
  });

  it("uses only the concert title in the body when the sale name is empty", () => {
    const rows = desiredTicketReminders(snapshot({ resultAnnouncedAt: jst("2027-01-05T12:00:00"), saleName: null }), 0);
    expect(rows[0]).toMatchObject({ body: "Spring Live" });
  });

  it("leaves timing and delivery state untouched when only the sale name changes", async () => {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec("PRAGMA foreign_keys = ON");
    sqlite.exec(`CREATE TABLE groups_users (id text PRIMARY KEY NOT NULL);
      CREATE TABLE notification_reminders (
        id text PRIMARY KEY NOT NULL, user_id text NOT NULL REFERENCES groups_users(id) ON DELETE restrict,
        dedupe_key text NOT NULL UNIQUE, send_at integer NOT NULL, attempts integer DEFAULT 0 NOT NULL,
        retry_at integer, recover_until integer NOT NULL, title text NOT NULL, body text NOT NULL, url text,
        status text NOT NULL, claimed_at integer, sent_at integer
      );`);
    sqlite.prepare("INSERT INTO groups_users (id) VALUES ('user')").run();
    const service = notificationReminderService({ db: sqliteDatabase(sqlite), now: () => 0 });
    let sequence = 0;
    await fc.assert(fc.asyncProperty(
      fc.constantFrom("scheduled", "sending", "sent", "canceled", "held"),
      fc.string({ maxLength: 20 }),
      async (status, saleName) => {
        sequence += 1;
        const applicationId = `application-${sequence}-${status}`;
        const sendAt = jst("2027-01-05T12:00:00");
        sqlite.prepare(`INSERT INTO notification_reminders
          (id, user_id, dedupe_key, send_at, attempts, recover_until, title, body, url, status, claimed_at, sent_at)
          VALUES (?, 'user', ?, ?, 0, ?, '結果発表は1/5 12:00です', 'Spring Live / FC先行', '/groups/g/ticket-applications/a', ?, NULL, ?)`)
          .run(`reminder-${sequence}-${status}`, `ticket:${applicationId}:result`, sendAt, sendAt + hour, status,
            status === "sent" ? sendAt : null);
        const desired = desiredTicketReminders(snapshot({
          applicationId, applicantUserId: "user", resultAnnouncedAt: sendAt, saleName: `${saleName}-changed`,
        }), 0);
        const alignment = await service.alignForApplication(applicationId, "user", desired);
        expect(alignment.statements).toEqual([]);
      },
    ), { numRuns: 40 });
    sqlite.close();
  });
});

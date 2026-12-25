import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  GroupDatabase,
  GroupStatement,
} from "../../../src/contexts/group/index.ts";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  notificationSender,
} from "../../../src/contexts/notification/index.ts";
import { ticketErasure } from "../../../src/contexts/ticket/index.ts";
import type { ErasureTarget } from "../../../src/erasure-types.ts";
import {
  applicationVersion,
  concertId,
  createSmartApplication,
  db,
  distributionInputItem,
  distributionRows,
  groupId,
  id,
  now,
  otherConcertId,
  otherGroupId,
  putDistributions,
  setupTicketDistributionFixtures,
  sqlite,
  start,
  users,
} from "./ticket-distribution-test-utils.ts";

setupTicketDistributionFixtures();

const minute = 60_000;
const migrations = "db/migrations";
let sendLogSqlite: DatabaseSync;
let sendLogDb: GroupDatabase;
let vapidPrivateKey = "";
let vapidPublicKey = "";

type ReminderStatus = "scheduled" | "sending" | "sent" | "canceled" | "held";
type SqlValue = string | number | null;

function sendDatabase(sqliteDatabase: DatabaseSync): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(
      readonly sql: string,
      readonly values: SqlValue[] = [],
    ) {}
    bind(...values: SqlValue[]): Statement {
      return new Statement(this.sql, values);
    }
    async first<T>(): Promise<T | null> {
      return (
        (sqliteDatabase.prepare(this.sql).get(...this.values) as
          | T
          | undefined) ?? null
      );
    }
    async all<T>(): Promise<{ results: T[] }> {
      return this.execute<T>();
    }
    execute<T>(): { results: T[] } {
      return {
        results: sqliteDatabase.prepare(this.sql).all(...this.values) as T[],
      };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    async batch<T>(statements: GroupStatement[]) {
      sqliteDatabase.exec("BEGIN");
      try {
        const results = statements.map((statement) =>
          (statement as Statement).execute<T>(),
        );
        sqliteDatabase.exec("COMMIT");
        return results;
      } catch (error) {
        sqliteDatabase.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

beforeAll(async () => {
  const vapid = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", vapid.privateKey);
  if (jwk.d === undefined || jwk.x === undefined || jwk.y === undefined)
    throw new Error("Missing test VAPID key");
  vapidPrivateKey = jwk.d;
  vapidPublicKey = bytesToBase64Url(
    new Uint8Array([4, ...base64UrlToBytes(jwk.x), ...base64UrlToBytes(jwk.y)]),
  );
});

beforeEach(() => {
  sendLogSqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(migrations, "send-log"))
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    sendLogSqlite.exec(
      readFileSync(join(migrations, "send-log", file), "utf8"),
    );
  }
  sendLogDb = sendDatabase(sendLogSqlite);
});

afterEach(() => {
  sendLogSqlite.close();
});

function erasure() {
  return ticketErasure({ db });
}

function leaveTarget(userId = users.b.user, group = groupId): ErasureTarget {
  return {
    kind: "leave",
    groupId: group,
    userId,
    joinedAt: now,
    acceptedAt: now,
  };
}

function disbandTarget(group = groupId): ErasureTarget {
  return {
    kind: "disband",
    groupId: group,
    userId: null,
    joinedAt: null,
    acceptedAt: now,
  };
}

function withdrawTarget(userId = users.b.user): ErasureTarget {
  return {
    kind: "withdraw",
    groupId: null,
    userId,
    joinedAt: null,
    acceptedAt: now,
  };
}

async function runStatements(target: ErasureTarget, times = 1) {
  const statements = await erasure().statements(target);
  for (let index = 0; index < times; index += 1) await db.batch(statements);
  return statements;
}

function insertMember(group: string, userId: string) {
  sqlite
    .prepare(
      "INSERT OR IGNORE INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')",
    )
    .run(group, userId, now);
}

function insertConcert(
  options: {
    group?: string;
    title?: string;
    date?: string;
  } = {},
) {
  const concert = id();
  const venue = id();
  const group = options.group ?? groupId;
  sqlite
    .prepare(
      "INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Hall')",
    )
    .run(venue, group);
  sqlite
    .prepare(
      "INSERT INTO catalog_concerts (id, group_id, venue_id, title, date) VALUES (?, ?, ?, ?, ?)",
    )
    .run(
      concert,
      group,
      venue,
      options.title ?? "Concert",
      options.date ?? "2027-01-18",
    );
  return concert;
}

function insertApplication(
  options: {
    id?: string;
    group?: string;
    concert?: string;
    applicant?: string;
    status?: "applied" | "won" | "lost" | "paid" | "picked_up";
    quantity?: number;
    pickupMethod?: "convenience" | "smart";
    updatedAt?: number;
  } = {},
) {
  const applicationId = options.id ?? id();
  sqlite
    .prepare(
      `INSERT INTO ticket_ticket_applications
    (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status,
      result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'FC先行', ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)`,
    )
    .run(
      applicationId,
      options.group ?? groupId,
      options.concert ?? concertId,
      options.applicant ?? users.b.user,
      options.quantity ?? 2,
      options.pickupMethod ?? "smart",
      options.status ?? "won",
      now,
      options.updatedAt ?? now,
    );
  return applicationId;
}

function insertDistribution(
  applicationId: string,
  seq: number,
  userId: string | null,
  distributedAt: number | null = null,
  guestName: string | null = null,
) {
  sqlite
    .prepare(
      `INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at)
    VALUES (?, ?, ?, ?, ?)`,
    )
    .run(applicationId, seq, userId, guestName, distributedAt);
}

function insertReminder(
  applicationId: string,
  options: {
    userId?: string;
    kind?: "result" | "payment:eve" | "payment:3h" | "pickup";
    status?: ReminderStatus;
    sendAt?: number;
    claimedAt?: number | null;
    retryAt?: number | null;
    sentAt?: number | null;
  } = {},
) {
  const reminderId = id();
  const kind = options.kind ?? "result";
  sqlite
    .prepare(
      `INSERT INTO notification_reminders
    (id, user_id, dedupe_key, send_at, attempts, retry_at, recover_until, title, body, url, status, claimed_at, sent_at)
    VALUES (?, ?, ?, ?, 0, ?, ?, 'Title', 'Body', NULL, ?, ?, ?)`,
    )
    .run(
      reminderId,
      options.userId ?? users.b.user,
      `ticket:${applicationId}:${kind}`,
      options.sendAt ?? now + 30 * minute,
      options.retryAt ?? null,
      now + 90 * minute,
      options.status ?? "scheduled",
      options.claimedAt ?? null,
      options.sentAt ?? null,
    );
  return reminderId;
}

function insertSubscriptionRow(userId: string, endpoint: string) {
  const subscriptionId = id();
  sqlite
    .prepare(
      `INSERT INTO notification_push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at, last_failed_at)
    VALUES (?, ?, ?, 'p256dh', 'auth', 'Device', ?, NULL)`,
    )
    .run(subscriptionId, userId, endpoint, now);
  return subscriptionId;
}

async function insertValidSubscription(userId: string, endpoint: string) {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const subscriptionId = id();
  const p256dh = bytesToBase64Url(
    new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
  );
  const auth = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  sqlite
    .prepare(
      `INSERT INTO notification_push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at, last_failed_at)
    VALUES (?, ?, ?, ?, ?, 'Device', ?, NULL)`,
    )
    .run(subscriptionId, userId, endpoint, p256dh, auth, now);
  return subscriptionId;
}

function insertDelivery(reminderId: string, subscriptionId: string) {
  sqlite
    .prepare(
      `INSERT INTO notification_reminder_deliveries (reminder_id, push_subscription_id, attempt_no, status, attempted_at)
    VALUES (?, ?, 1, 'sent', ?)`,
    )
    .run(reminderId, subscriptionId, now);
}

function applicationExists(applicationId: string) {
  return (
    countWhere(
      "FROM ticket_ticket_applications WHERE id = ?",
      applicationId,
    ) === 1
  );
}

function countWhere(sql: string, ...values: SqlValue[]) {
  const row = sqlite
    .prepare(`SELECT count(*) AS count ${sql}`)
    .get(...values) as { count: number };
  return row.count;
}

function reminderRow(reminderId: string) {
  return sqlite
    .prepare(
      `SELECT status, dedupe_key AS dedupeKey, claimed_at AS claimedAt, retry_at AS retryAt, sent_at AS sentAt
    FROM notification_reminders WHERE id = ?`,
    )
    .get(reminderId) as Record<string, unknown> | undefined;
}

function distributionCount(applicationId: string) {
  return countWhere(
    "FROM ticket_distributions WHERE ticket_application_id = ?",
    applicationId,
  );
}

describe("ticketErasure statements", () => {
  it("GT-01: leaveで対象の申込と分配を消し、対象のリマインドを止める", async () => {
    const first = insertApplication();
    const second = insertApplication();
    insertDistribution(first, 1, users.a.user, now);
    insertDistribution(second, 1, users.a.user);
    const firstReminder = insertReminder(first);
    const secondReminder = insertReminder(second);
    const other = insertApplication({ applicant: users.a.user });
    const otherReminder = insertReminder(other, { userId: users.a.user });

    await runStatements(leaveTarget());

    expect(applicationExists(first)).toBe(false);
    expect(applicationExists(second)).toBe(false);
    expect(distributionCount(first)).toBe(0);
    expect(distributionCount(second)).toBe(0);
    expect(reminderRow(firstReminder)).toMatchObject({
      status: "canceled",
      dedupeKey: `history:${firstReminder}`,
    });
    expect(reminderRow(secondReminder)).toMatchObject({
      status: "canceled",
      dedupeKey: `history:${secondReminder}`,
    });
    expect(applicationExists(other)).toBe(true);
    expect(reminderRow(otherReminder)).toMatchObject({ status: "scheduled" });
  });

  it("GT-02: 印の無い分配は行を消し、申込は残す", async () => {
    const application = insertApplication({ applicant: users.a.user });
    insertDistribution(application, 1, users.b.user);

    await runStatements(leaveTarget());

    expect(applicationExists(application)).toBe(true);
    expect(distributionRows(application)).toEqual([]);
  });

  it("GT-03: 印のある分配は渡し先だけ空にし、印の履歴を残す", async () => {
    const application = insertApplication({ applicant: users.a.user });
    insertDistribution(application, 1, users.b.user, now + minute);

    await runStatements(leaveTarget());

    expect(distributionRows(application)).toEqual([
      { seq: 1, userId: null, guestName: null, distributedAt: now + minute },
    ]);
  });

  it("GT-04: 空に戻した分配がある申込の版を進める", async () => {
    const unmarked = insertApplication({
      applicant: users.a.user,
      updatedAt: now,
    });
    const marked = insertApplication({
      applicant: users.a.user,
      updatedAt: now,
    });
    insertDistribution(unmarked, 1, users.b.user);
    insertDistribution(marked, 1, users.b.user, now + minute);
    const beforeUnmarked = applicationVersion(unmarked);
    const beforeMarked = applicationVersion(marked);

    await runStatements(leaveTarget());

    expect(applicationVersion(unmarked)).toBeGreaterThan(beforeUnmarked);
    expect(applicationVersion(marked)).toBeGreaterThan(beforeMarked);
  });

  it("GT-05: scheduled・held・sendingの予約を取り消し、占有と再送時刻を空にする", async () => {
    const application = insertApplication();
    const scheduled = insertReminder(application, {
      kind: "result",
      status: "scheduled",
    });
    const held = insertReminder(application, {
      kind: "payment:eve",
      status: "held",
    });
    const sending = insertReminder(application, {
      kind: "payment:3h",
      status: "sending",
      claimedAt: now,
      retryAt: now + 5 * minute,
    });

    await runStatements(leaveTarget());

    for (const reminderId of [scheduled, held, sending]) {
      expect(reminderRow(reminderId)).toMatchObject({
        status: "canceled",
        dedupeKey: `history:${reminderId}`,
        claimedAt: null,
        retryAt: null,
      });
    }
  });

  it("GT-06: withdrawでは全グループの申込と予約・送信結果を消し、ほかの人の予約を残す", async () => {
    insertMember(otherGroupId, users.b.user);
    const first = insertApplication();
    const second = insertApplication({
      group: otherGroupId,
      concert: otherConcertId,
    });
    const firstReminder = insertReminder(first);
    const secondReminder = insertReminder(second, { kind: "payment:eve" });
    const subscription = insertSubscriptionRow(
      users.b.user,
      "https://push.example/user-b",
    );
    insertDelivery(firstReminder, subscription);
    insertDelivery(secondReminder, subscription);
    const other = insertApplication({ applicant: users.a.user });
    const otherReminder = insertReminder(other, { userId: users.a.user });

    await runStatements(withdrawTarget());

    expect(applicationExists(first)).toBe(false);
    expect(applicationExists(second)).toBe(false);
    expect(reminderRow(firstReminder)).toBeUndefined();
    expect(reminderRow(secondReminder)).toBeUndefined();
    expect(
      countWhere(
        "FROM notification_reminder_deliveries WHERE reminder_id IN (?, ?)",
        firstReminder,
        secondReminder,
      ),
    ).toBe(0);
    expect(reminderRow(otherReminder)).toMatchObject({ status: "scheduled" });
  });

  it("GT-09: G1のleaveはG2とほかの人の申込・分配・リマインドを変えない", async () => {
    insertMember(otherGroupId, users.b.user);
    const target = insertApplication();
    const targetReminder = insertReminder(target);
    const otherGroupApplication = insertApplication({
      group: otherGroupId,
      concert: otherConcertId,
      applicant: users.b.user,
    });
    const otherGroupReminder = insertReminder(otherGroupApplication);
    const otherUserApplication = insertApplication({ applicant: users.a.user });
    insertDistribution(otherUserApplication, 1, users.c.user, now + minute);
    const otherUserReminder = insertReminder(otherUserApplication, {
      userId: users.a.user,
    });

    await runStatements(leaveTarget());

    expect(applicationExists(target)).toBe(false);
    expect(reminderRow(targetReminder)).toMatchObject({ status: "canceled" });
    expect(applicationExists(otherGroupApplication)).toBe(true);
    expect(reminderRow(otherGroupReminder)).toMatchObject({
      status: "scheduled",
    });
    expect(distributionRows(otherUserApplication)).toEqual([
      {
        seq: 1,
        userId: users.c.user,
        guestName: null,
        distributedAt: now + minute,
      },
    ]);
    expect(reminderRow(otherUserReminder)).toMatchObject({
      status: "scheduled",
    });
  });

  it("GT-10: 同じ文を2回流しても分配と予約の状態が変わらない", async () => {
    const owned = insertApplication();
    const reminder = insertReminder(owned);
    const other = insertApplication({ applicant: users.a.user });
    insertDistribution(other, 1, users.b.user, now + minute);
    insertDistribution(other, 2, users.b.user);
    const target = leaveTarget();
    const statements = await erasure().statements(target);

    await db.batch(statements);
    const firstDistributions = distributionRows(other);
    const firstVersion = applicationVersion(other);
    const firstReminder = reminderRow(reminder);
    await db.batch(statements);

    expect(distributionRows(other)).toEqual(firstDistributions);
    expect(applicationVersion(other)).toBe(firstVersion);
    expect(reminderRow(reminder)).toEqual(firstReminder);
    expect(
      countWhere("FROM ticket_distributions WHERE user_id = ?", users.b.user),
    ).toBe(0);
  });

  it("GT-12: 分配の保存と外す片づけがどちらの順でも、対象者を指す分配を残さない", async () => {
    const firstApplication = await createSmartApplication({ quantity: 1 }, "a");
    const saved = await putDistributions(
      firstApplication,
      [distributionInputItem(1, { userId: users.b.user })],
      { as: "a" },
    );
    expect(saved.status).toBe(200);
    const secondApplication = await createSmartApplication(
      { quantity: 1 },
      "a",
    );
    sqlite
      .prepare(
        "UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ?",
      )
      .run(groupId, users.b.user);

    await runStatements(leaveTarget());
    const raced = await putDistributions(
      secondApplication,
      [distributionInputItem(1, { userId: users.b.user })],
      { as: "a" },
    );

    expect(raced.status).not.toBe(200);
    expect(
      countWhere("FROM ticket_distributions WHERE user_id = ?", users.b.user),
    ).toBe(0);
    expect(
      countWhere(`FROM ticket_distributions d
      LEFT JOIN ticket_ticket_applications a ON a.id = d.ticket_application_id
      WHERE a.id IS NULL`),
    ).toBe(0);
  });

  it("GT-13: withdrawでは全グループで本人の申込を消し、他人の申込の分配を配布履歴に応じて戻す", async () => {
    insertMember(otherGroupId, users.b.user);
    const ownFirst = insertApplication();
    const ownSecond = insertApplication({
      group: otherGroupId,
      concert: otherConcertId,
    });
    const ownReminder = insertReminder(ownFirst);
    const otherFirst = insertApplication({
      applicant: users.a.user,
      updatedAt: now,
    });
    const otherSecond = insertApplication({
      group: otherGroupId,
      concert: otherConcertId,
      applicant: users.c.user,
      updatedAt: now,
    });
    insertDistribution(otherFirst, 1, users.b.user, now + minute);
    insertDistribution(otherFirst, 2, users.b.user);
    insertDistribution(otherSecond, 1, users.b.user, now + 2 * minute);
    insertDistribution(otherSecond, 2, users.b.user);

    await runStatements(withdrawTarget());

    expect(applicationExists(ownFirst)).toBe(false);
    expect(applicationExists(ownSecond)).toBe(false);
    expect(reminderRow(ownReminder)).toBeUndefined();
    expect(distributionRows(otherFirst)).toEqual([
      { seq: 1, userId: null, guestName: null, distributedAt: now + minute },
    ]);
    expect(distributionRows(otherSecond)).toEqual([
      {
        seq: 1,
        userId: null,
        guestName: null,
        distributedAt: now + 2 * minute,
      },
    ]);
    expect(applicationVersion(otherFirst)).toBeGreaterThan(now);
    expect(applicationVersion(otherSecond)).toBeGreaterThan(now);
  });

  it("解散ではグループの申込を全部消し、予約を取り消す", async () => {
    const first = insertApplication({ applicant: users.a.user });
    const second = insertApplication({ applicant: users.b.user });
    const reminder = insertReminder(first, { userId: users.a.user });
    const otherGroupApplication = insertApplication({
      group: otherGroupId,
      concert: otherConcertId,
      applicant: users.c.user,
    });

    await runStatements(disbandTarget());

    expect(applicationExists(first)).toBe(false);
    expect(applicationExists(second)).toBe(false);
    expect(reminderRow(reminder)).toMatchObject({
      status: "canceled",
      dedupeKey: `history:${reminder}`,
    });
    expect(applicationExists(otherGroupApplication)).toBe(true);
  });
});

describe("ticketErasure preview", () => {
  it("GT-08: activeTicketsは未来の当選・入金済み・受取済みだけを返す", async () => {
    const future = insertConcert({ title: "Future Live", date: "2027-01-18" });
    const todayConcert = insertConcert({
      title: "Today Live",
      date: "2027-01-10",
    });
    const past = insertConcert({ title: "Past Live", date: "2027-01-09" });
    const won = insertApplication({
      concert: future,
      status: "won",
      quantity: 4,
    });
    const paid = insertApplication({
      concert: todayConcert,
      status: "paid",
      quantity: 1,
    });
    const pickedUp = insertApplication({
      concert: future,
      status: "picked_up",
      quantity: 2,
    });
    insertApplication({ concert: future, status: "lost" });
    insertApplication({ concert: future, status: "applied" });
    insertApplication({ concert: past, status: "won" });
    insertDistribution(won, 1, users.a.user);
    insertDistribution(won, 2, null, null, "母");

    const result = await erasure().preview(leaveTarget(), "2027-01-10");

    expect(result.activeTickets).toEqual([
      {
        concertName: "Today Live",
        date: "2027-01-10",
        quantity: 1,
        recipientDisplayName: "",
      },
      {
        concertName: "Future Live",
        date: "2027-01-18",
        quantity: 4,
        recipientDisplayName: "Aya、母",
      },
      {
        concertName: "Future Live",
        date: "2027-01-18",
        quantity: 2,
        recipientDisplayName: "",
      },
    ]);
    expect(result.activeTickets.map((ticket) => ticket.quantity)).toEqual([
      1, 4, 2,
    ]);
    expect(paid).toBeTruthy();
    expect(pickedUp).toBeTruthy();
  });

  it("GT-11: 確かめの件数と実際に消える申込・戻る分配が一致する", async () => {
    const owned = insertApplication();
    const other = insertApplication({ applicant: users.a.user });
    insertDistribution(other, 1, users.b.user);
    insertDistribution(other, 2, users.b.user, now + minute);

    const before = await erasure().preview(leaveTarget(), "2027-01-10");
    expect(before.lost.ticketApplications).toBe(1);
    expect(before.lost.ticketDistributions).toBe(2);

    await runStatements(leaveTarget());

    expect(applicationExists(owned)).toBe(false);
    expect(distributionRows(other)).toEqual([
      { seq: 2, userId: null, guestName: null, distributedAt: now + minute },
    ]);
    expect(
      countWhere("FROM ticket_distributions WHERE user_id = ?", users.b.user),
    ).toBe(0);
  });
});

describe("senderとの組み立て", () => {
  function vapidCredentials() {
    return {
      privateKey: vapidPrivateKey,
      publicKey: vapidPublicKey,
      subject: "mailto:push-test@example.invalid",
    };
  }

  async function expectNoFurtherSend(
    sender: ReturnType<typeof notificationSender>,
    pushes: string[],
    reminderId: string,
    mode: "cancel" | "delete",
    clock: { current: number },
  ) {
    clock.current += 11 * minute;
    const second = await sender.sendDueReminders({ cleanup: false });
    expect(pushes).toHaveLength(1);
    expect(second.claimed).toBe(0);
    if (mode === "cancel")
      expect(reminderRow(reminderId)?.status).toBe("canceled");
    else expect(reminderRow(reminderId)).toBeUndefined();
  }

  it.each([
    ["leave", "cancel"],
    ["disband", "cancel"],
    ["withdraw", "delete"],
  ] as const)(
    "GT-07: %sのticketの文で送信中の実行が止まる",
    async (kind, mode) => {
      const application = insertApplication();
      await insertValidSubscription(users.b.user, "https://push.example/d1");
      await insertValidSubscription(users.b.user, "https://push.example/d2");
      const reminder = insertReminder(application, {
        sendAt: now - 1,
        status: "scheduled",
      });
      const target =
        kind === "leave"
          ? leaveTarget()
          : kind === "disband"
            ? disbandTarget()
            : withdrawTarget();
      const pushes: string[] = [];
      const clock = { current: now };
      const fetchImplementation = (async (input: RequestInfo | URL) => {
        pushes.push(String(input));
        return new Response(null, { status: 201 });
      }) as typeof fetch;

      let erasurePending = true;
      const wrappedDb: GroupDatabase = {
        prepare: (sql) => db.prepare(sql),
        async batch<T>(statements: GroupStatement[]) {
          const result = await db.batch<T>(statements);
          if (erasurePending) {
            erasurePending = false;
            await db.batch(await erasure().statements(target));
          }
          return result;
        },
      };
      const sender = notificationSender({
        db: wrappedDb,
        sendLogDb,
        vapid: vapidCredentials(),
        now: () => clock.current,
        fetchImplementation,
      });

      const first = await sender.sendDueReminders({ cleanup: false });
      expect(pushes).toHaveLength(1);
      expect(first.lostClaims).toBeGreaterThanOrEqual(1);

      await expectNoFurtherSend(sender, pushes, reminder, mode, clock);
    },
  );
});

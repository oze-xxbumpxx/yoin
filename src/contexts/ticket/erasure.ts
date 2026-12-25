import type {
  ErasureActiveTicket,
  ErasurePreview,
  ErasureTarget,
} from "../../erasure-types.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";
import { groupQueries } from "../group/index.ts";
import { notificationErasure } from "../notification/index.ts";

type BindValue = string | number | null;
type Condition = { sql: string; values: BindValue[] };
type CountRow = { count: number };

type ActiveTicketRow = {
  applicationId: string;
  concertName: string | null;
  date: string;
  quantity: number;
  displayName: string | null;
  guestName: string | null;
};

function ownedApplicationCondition(
  target: ErasureTarget,
  alias: string,
): Condition {
  if (target.kind === "disband") {
    return { sql: `${alias}.group_id = ?`, values: [target.groupId] };
  }
  if (target.kind === "leave") {
    return {
      sql: `${alias}.group_id = ? AND ${alias}.applicant_user_id = ?`,
      values: [target.groupId, target.userId],
    };
  }
  return { sql: `${alias}.applicant_user_id = ?`, values: [target.userId] };
}

function distributedApplicationCondition(
  target: ErasureTarget,
  alias: string,
): Condition | null {
  if (target.kind === "disband") return null;
  if (target.kind === "leave") {
    return {
      sql: `${alias}.group_id = ? AND ${alias}.applicant_user_id <> ?`,
      values: [target.groupId, target.userId],
    };
  }
  return { sql: `${alias}.applicant_user_id <> ?`, values: [target.userId] };
}

function emptyPreview(): ErasurePreview {
  return {
    lost: {
      attendances: 0,
      companions: 0,
      ticketApplications: 0,
      ticketDistributions: 0,
      merchRequests: 0,
      merchDrafts: 0,
      merchBuyerAssignments: 0,
      catalogDrafts: 0,
      changeNotices: 0,
      concerts: 0,
      merchItems: 0,
      members: 0,
      reminders: 0,
      pushSubscriptions: 0,
    },
    kept: { attendances: 0 },
    activeTickets: [],
  };
}

async function countRows(statement: GroupStatement): Promise<number> {
  const row = await statement.first<CountRow>();
  return Number(row?.count ?? 0);
}

/** ticketの段の文と、確かめの画面に出す申込の件数を作る。 */
export function ticketErasure({ db }: { db: GroupDatabase }) {
  const { query } = groupQueries(db);
  const notifications = notificationErasure({ db });

  async function applicationIdsForDeletion(
    target: ErasureTarget,
  ): Promise<string[]> {
    const condition = ownedApplicationCondition(target, "a");
    const { results } = await query(
      `SELECT a.id FROM ticket_ticket_applications a WHERE ${condition.sql} ORDER BY a.id`,
      ...condition.values,
    ).all<{ id: string }>();
    return results.map((row) => row.id);
  }

  function distributionResetStatements(
    target: ErasureTarget,
  ): GroupStatement[] {
    const condition = distributedApplicationCondition(target, "a");
    if (condition === null || target.userId === null) return [];
    const applications = `SELECT a.id FROM ticket_ticket_applications a WHERE ${condition.sql}`;
    return [
      query(
        `UPDATE ticket_ticket_applications
        SET updated_at = max(?, updated_at + 1)
        WHERE id IN (${applications})
          AND EXISTS (
            SELECT 1 FROM ticket_distributions d
            WHERE d.ticket_application_id = ticket_ticket_applications.id AND d.user_id = ?
          )`,
        target.acceptedAt,
        ...condition.values,
        target.userId,
      ),
      query(
        `UPDATE ticket_distributions
        SET user_id = NULL
        WHERE user_id = ? AND distributed_at IS NOT NULL
          AND ticket_application_id IN (${applications})`,
        target.userId,
        ...condition.values,
      ),
      query(
        `DELETE FROM ticket_distributions
        WHERE user_id = ? AND distributed_at IS NULL
          AND ticket_application_id IN (${applications})`,
        target.userId,
        ...condition.values,
      ),
    ];
  }

  return {
    /**
     * 対象の申込を消す文を返す。申込IDを読んでからnotification文脈の文を作るため、非同期にする。
     * 予約の文を申込のDELETEより先に置き、同じbatchで流す。
     */
    async statements(target: ErasureTarget): Promise<GroupStatement[]> {
      const applicationIds = await applicationIdsForDeletion(target);
      const mode = target.kind === "withdraw" ? "delete" : "cancel";
      return [
        ...notifications.cancelTicketReminderStatements({
          applicationIds,
          mode,
        }),
        ...distributionResetStatements(target),
        query(
          `DELETE FROM ticket_ticket_applications
          WHERE id IN (SELECT value FROM json_each(?))`,
          JSON.stringify(applicationIds),
        ),
      ];
    },

    /** 消える申込、空に戻る分配、これからの当選分を、片づけと同じ条件で返す。 */
    async preview(
      target: ErasureTarget,
      today: string,
    ): Promise<ErasurePreview> {
      const owned = ownedApplicationCondition(target, "a");
      const distributed = distributedApplicationCondition(target, "a");
      const ticketApplications = await countRows(
        query(
          `SELECT count(*) AS count FROM ticket_ticket_applications a WHERE ${owned.sql}`,
          ...owned.values,
        ),
      );
      const ticketDistributions =
        distributed === null || target.userId === null
          ? 0
          : await countRows(
              query(
                `SELECT count(*) AS count
          FROM ticket_distributions d
          JOIN ticket_ticket_applications a ON a.id = d.ticket_application_id
          WHERE d.user_id = ? AND ${distributed.sql}`,
                target.userId,
                ...distributed.values,
              ),
            );

      const activeRows = await query(
        `SELECT
          a.id AS applicationId,
          COALESCE(c.title, t.name) AS concertName,
          c.date,
          a.quantity,
          recipient.display_name AS displayName,
          d.guest_name AS guestName
        FROM ticket_ticket_applications a
        JOIN catalog_concerts c ON c.id = a.concert_id
        LEFT JOIN catalog_tours t ON t.group_id = c.group_id AND t.id = c.tour_id
        LEFT JOIN ticket_distributions d ON d.ticket_application_id = a.id
        LEFT JOIN groups_users recipient ON recipient.id = d.user_id
        WHERE ${owned.sql}
          AND a.status IN ('won', 'paid', 'picked_up')
          AND c.date >= ?
        ORDER BY c.date, a.id, d.seq`,
        ...owned.values,
        today,
      ).all<ActiveTicketRow>();

      const byApplication = new Map<
        string,
        { ticket: ErasureActiveTicket; names: string[] }
      >();
      for (const row of activeRows.results) {
        if (row.concertName === null) continue;
        let entry = byApplication.get(row.applicationId);
        if (entry === undefined) {
          entry = {
            ticket: {
              concertName: row.concertName,
              date: row.date,
              quantity: row.quantity,
              recipientDisplayName: "",
            },
            names: [],
          };
          byApplication.set(row.applicationId, entry);
        }
        const recipientName = row.displayName ?? row.guestName;
        if (recipientName !== null && !entry.names.includes(recipientName)) {
          entry.names.push(recipientName);
        }
      }
      const activeTickets = [...byApplication.values()].map((entry) => ({
        ...entry.ticket,
        recipientDisplayName: entry.names.join("、"),
      }));

      const preview = emptyPreview();
      preview.lost.ticketApplications = ticketApplications;
      preview.lost.ticketDistributions = ticketDistributions;
      preview.activeTickets = activeTickets;
      return preview;
    },
  };
}

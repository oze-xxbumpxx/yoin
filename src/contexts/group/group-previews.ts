import type { ErasureLostCounts, ErasurePreview, ErasureTarget } from "../../erasure-types.ts";
import { GroupError, groupAccess } from "./group-access.ts";
import { groupQueries } from "./infrastructure/queries.ts";
import type { GroupDatabase } from "./infrastructure/queries.ts";

export type RemovalPreview = ErasurePreview & {
  nextOwnerCandidates: { userId: string; displayName: string }[] | null;
};

export type WithdrawalPreview = ErasurePreview & {
  ownerGroups: { groupId: string; groupName: string; nextOwnerDisplayName: string | null }[];
};

type ErasureModule<Preview> = (options: { db: GroupDatabase }) => { preview: Preview };

export type GroupPreviewErasures = {
  attendanceErasure: ErasureModule<(target: ErasureTarget) => Promise<ErasurePreview>>;
  ticketErasure: ErasureModule<(target: ErasureTarget, today: string) => Promise<ErasurePreview>>;
  merchErasure: ErasureModule<(target: ErasureTarget) => Promise<ErasurePreview>>;
  catalogErasure: ErasureModule<(target: ErasureTarget) => Promise<Partial<ErasureLostCounts>>>;
  notificationErasure: ErasureModule<(target: ErasureTarget) => Promise<Partial<ErasureLostCounts>>>;
  japanToday: (timestamp: number) => string;
};

type CountRow = { count: number };

type TargetMemberRow = {
  joinedAt: number;
  memberStatus: "active" | "leaving";
  userStatus: "active" | "withdrawing";
};

type WithdrawalOwnerGroupRow = {
  groupId: string;
  groupName: string;
  kind: "shared" | "personal";
  status: "active" | "disbanding";
};

type WithdrawalSuccessorRow = {
  groupId: string;
  displayName: string;
};

const lostCountKeys = [
  "attendances",
  "companions",
  "ticketApplications",
  "ticketDistributions",
  "merchRequests",
  "merchDrafts",
  "merchBuyerAssignments",
  "catalogDrafts",
  "changeNotices",
  "concerts",
  "merchItems",
  "members",
  "reminders",
  "pushSubscriptions",
] as const satisfies readonly (keyof ErasureLostCounts)[];

function emptyLostCounts(): ErasureLostCounts {
  return {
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
  };
}

function emptyPreview(): ErasurePreview {
  return { lost: emptyLostCounts(), kept: { attendances: 0 }, activeTickets: [] };
}

function addLostCounts(total: ErasureLostCounts, addition: Partial<ErasureLostCounts>) {
  for (const key of lostCountKeys) total[key] += addition[key] ?? 0;
}

function addErasurePreview(total: ErasurePreview, addition: ErasurePreview) {
  addLostCounts(total.lost, addition.lost);
  total.kept.attendances += addition.kept.attendances;
  total.activeTickets.push(...addition.activeTickets);
}

function activeTarget(row: TargetMemberRow | null): row is TargetMemberRow {
  return row !== null && row.memberStatus === "active" && row.userStatus === "active";
}

/** 確かめの件数を、片づけの文脈ごとのpreviewと同じ条件で集める。読み取りだけで書き込まない。文脈の依存の輪を作らないよう、各previewは呼び出し側から受け取る。 */
export function groupPreviews({ db, now: clock, erasures }: {
  db: GroupDatabase;
  now?: () => number;
  erasures: GroupPreviewErasures;
}) {
  const now = clock ?? Date.now;
  const access = groupAccess(db);
  const { query } = groupQueries(db);

  async function buildBasePreview(target: ErasureTarget): Promise<ErasurePreview> {
    const preview = emptyPreview();
    addErasurePreview(preview, await erasures.attendanceErasure({ db }).preview(target));
    addErasurePreview(preview, await erasures.ticketErasure({ db }).preview(target, erasures.japanToday(target.acceptedAt)));
    addErasurePreview(preview, await erasures.merchErasure({ db }).preview(target));
    addLostCounts(preview.lost, await erasures.catalogErasure({ db }).preview(target));
    addLostCounts(preview.lost, await erasures.notificationErasure({ db }).preview(target));
    if (target.kind === "disband") {
      const members = await query(
        "SELECT count(*) AS count FROM groups_members WHERE group_id = ?",
        target.groupId,
      ).first<CountRow>();
      preview.lost.members = Number(members?.count ?? 0);
    }
    return preview;
  }

  async function readTargetMember(groupId: string, targetUserId: string) {
    return query(`SELECT m.joined_at AS joinedAt, m.status AS memberStatus, u.status AS userStatus
      FROM groups_members m JOIN groups_users u ON u.id = m.user_id
      WHERE m.group_id = ? AND m.user_id = ?`, groupId, targetUserId).first<TargetMemberRow>();
  }

  /** 本人かオーナーだけに返す。対象がオーナーのときだけ、次のオーナー候補を参加順に添える。 */
  async function buildRemovalPreview(
    authUserId: string | null,
    groupId: string,
    targetUserId: string,
  ): Promise<RemovalPreview> {
    const { actor, group } = await access.requireGroup(authUserId, groupId);
    if (group.kind !== "shared") throw new GroupError("forbidden");
    if (group.status !== "active") throw new GroupError("group_closing");
    if (actor.id !== targetUserId && !group.isOwner) throw new GroupError("forbidden");
    const target = await readTargetMember(groupId, targetUserId);
    if (!activeTarget(target)) throw new GroupError("not_found");

    const acceptedAt = now();
    const preview = await buildBasePreview({
      kind: "leave",
      groupId,
      userId: targetUserId,
      joinedAt: target.joinedAt,
      acceptedAt,
    });
    const nextOwnerCandidates = targetUserId === group.ownerUserId
      ? (await query(
        `SELECT u.id AS userId, u.display_name AS displayName
        FROM groups_members m JOIN groups_users u ON u.id = m.user_id
        WHERE m.group_id = ? AND m.status = 'active' AND u.status = 'active' AND u.id <> ?
        ORDER BY m.joined_at, u.id`,
        groupId,
        targetUserId,
      ).all<{ userId: string; displayName: string }>()).results
      : null;
    return { ...preview, nextOwnerCandidates };
  }

  /** オーナーだけに返す。解散で消える公演、品目、メンバーの件数も含める。 */
  async function buildDisbandPreview(authUserId: string | null, groupId: string): Promise<ErasurePreview> {
    const { group } = await access.requireGroup(authUserId, groupId);
    if (group.kind !== "shared" || !group.isOwner) throw new GroupError("forbidden");
    if (group.status !== "active") throw new GroupError("group_closing");
    return buildBasePreview({
      kind: "disband",
      groupId,
      userId: null,
      joinedAt: null,
      acceptedAt: now(),
    });
  }

  async function buildWithdrawalPreview(authUserId: string | null): Promise<WithdrawalPreview> {
    const actor = await access.requireUser(authUserId);
    const acceptedAt = now();
    const preview = await buildBasePreview({
      kind: "withdraw",
      groupId: null,
      userId: actor.id,
      joinedAt: null,
      acceptedAt,
    });
    const ownedGroups = (await query(
      `SELECT id AS groupId, name AS groupName, kind, status FROM groups_groups
      WHERE owner_user_id = ? ORDER BY id`,
      actor.id,
    ).all<WithdrawalOwnerGroupRow>()).results;
    const activeSharedIds = ownedGroups
      .filter((group) => group.kind === "shared" && group.status === "active")
      .map((group) => group.groupId);
    const successors = activeSharedIds.length === 0 ? [] : (await query(
      `SELECT m.group_id AS groupId, u.display_name AS displayName
      FROM groups_members m JOIN groups_users u ON u.id = m.user_id
      WHERE m.group_id IN (SELECT value FROM json_each(?))
        AND m.user_id <> ? AND m.status = 'active' AND u.status = 'active'
      ORDER BY m.group_id, m.joined_at, m.user_id`,
      JSON.stringify(activeSharedIds),
      actor.id,
    ).all<WithdrawalSuccessorRow>()).results;
    const firstSuccessors = new Map<string, string>();
    for (const successor of successors) {
      if (!firstSuccessors.has(successor.groupId)) firstSuccessors.set(successor.groupId, successor.displayName);
    }
    return {
      ...preview,
      ownerGroups: ownedGroups.map((group) => ({
        groupId: group.groupId,
        groupName: group.groupName,
        nextOwnerDisplayName: firstSuccessors.get(group.groupId) ?? null,
      })),
    };
  }

  return { buildRemovalPreview, buildDisbandPreview, buildWithdrawalPreview };
}

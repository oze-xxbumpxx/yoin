import { defineHandler } from "void";
import { getSession } from "void/auth";
import { catalogErasure, catalogService } from "../../src/contexts/catalog/index.ts";
import {
  attendanceAttendancesModule, attendanceErasure, countAttendancesByConcert, deleteAttendanceRecord, getArtistSummary, getMyAttendance,
  japanToday, listAttendanceYears, listCompanionNames, listConcertAttendances, listMyAttendances, saveAttendanceRecord,
} from "../../src/contexts/attendance/index.ts";
import {
  concertMerchDeletionStatements, confirmMerchDraft, countMerchByConcert, createImageUpload, createMerchDraft, merchErasure,
  deleteMerchBuyer, deleteMerchDraft, deleteMerchItem, deleteMerchRequest, getMerchItemDeletionImpact, getMerchSummary,
  listMerchDrafts, listMerchList, listMyPurchases, listMyRequests, merchDraftObjectsPrefix, putMerchBuyer,
  putMerchPurchaseStatus, putMerchRequest, readMerchImage, updateMerchDraft, updateMerchItem,
} from "../../src/contexts/merch/index.ts";
import { heldReminderService, notificationErasure, pushSubscriptionService } from "../../src/contexts/notification/index.ts";
import { countTicketApplicationsByConcert, ticketApplicationService, ticketErasure } from "../../src/contexts/ticket/index.ts";
import type { ConcertDraft } from "../../src/contexts/catalog/index.ts";
import type {
  MerchDraft, MerchImageContent, MerchItemResponse, MerchListItem, MerchPurchaseListItem, MerchRequestListItem,
  MerchStorage,
} from "../../src/contexts/merch/index.ts";
import type { TicketApplicationDetail } from "../../src/contexts/ticket/index.ts";
import type { ErasureJobId } from "../../src/erasure-types.ts";
import { isCrossOriginPost } from "../../src/http/cross-origin-post.ts";
import {
  expireRegistrationSessionCookie, GroupError, groupAccess, groupManagement, groupPreviews, groupRecovery, groupRegistration, readRegistrationCookie,
  registrationAuth, primaryDatabase, registrationCookie, ticketLifetime,
} from "../../src/contexts/group/index.ts";
import type { GroupDatabase, RegistrationSession } from "../../src/contexts/group/index.ts";
import { errorKind } from "../../src/error-log-redaction.ts";
import { maintenanceClosed } from "../../src/maintenance-control.ts";
import { catalogInputSchemas, zodIssueErrors } from "./_catalog-input.ts";
import type { OperationInput } from "./_catalog-input.ts";
import { merchInputSchemas } from "./_merch-input.ts";

export const problems = {
  unauthenticated: [401, "Unauthorized"],
  not_registered: [403, "Forbidden"],
  account_closing: [403, "Forbidden"],
  forbidden: [403, "Forbidden"],
  not_found: [404, "Not Found"],
  group_closing: [409, "Conflict"],
  id_conflict: [409, "Conflict"],
  already_exists: [409, "Conflict"],
  invite_unusable: [409, "Conflict"],
  setup_closed: [409, "Conflict"],
  recovery_unusable: [409, "Conflict"],
  recovery_pending: [401, "Unauthorized"],
  invalid_input: [422, "Unprocessable Content"],
  invalid_transition: [409, "Conflict"],
  reminder_conflict: [409, "Conflict"],
  stale_version: [409, "Conflict"],
  last_member: [409, "Conflict"],
  in_use: [409, "Conflict"],
  limit_reached: [409, "Conflict"],
  retry_later: [409, "Conflict"],
  too_many_attempts: [429, "Too Many Requests"],
  internal: [500, "Internal Server Error"],
  maintenance: [503, "Service Unavailable"],
  unavailable: [503, "Service Unavailable"],
} as const;

type Operation = "verifySetup" | "completeSetup" | "readInvite" | "restartInvite" | "acceptInvite" | "issueInvite" |
  "legalOperator" | "me" | "myGroups" | "group" | "members" | "createGroup" | "renameGroup" | "removalPreview" | "removeMember" | "disbandPreview" | "disbandGroup" | "withdrawalPreview" | "withdraw" | "issueRecoveryLink" | "readRecovery" | "completeRecovery" |
  "readOwnerRecovery" | "artists" | "createArtist" | "updateArtist" | "deleteArtist" | "venues" | "createVenue" | "updateVenue" |
  "deleteVenue" | "tours" | "updateTour" | "listConcertDrafts" | "createConcertDraft" | "updateConcertDraft" |
  "deleteConcertDraft" | "confirmConcertDraft" | "concerts" | "concert" | "updateConcert" | "deleteConcert" | "clearChangeNotice" |
  "setlist" | "saveSetlist" |
  "createImageUpload" | "readMerchImage" | "listMerchDrafts" | "createMerchDraft" | "updateMerchDraft" |
  "deleteMerchDraft" | "confirmMerchDraft" | "updateMerchItem" | "deleteMerchItem" | "getMerchItemDeletionImpact" |
  "getMerchSummary" | "listMerchList" | "putMerchRequest" | "deleteMerchRequest" | "putMerchBuyer" | "deleteMerchBuyer" |
  "putMerchPurchaseStatus" | "listMyPurchases" | "listMyRequests" |
  "pushSubscriptions" | "registerPushSubscription" | "removePushSubscription" |
  "ticketApplications" | "createTicketApplication" | "ticketApplication" | "updateTicketApplication" |
  "changeTicketApplicationStatus" | "deleteTicketApplication" | "saveTicketDistributions" | "heldReminders" | "decideHeldReminder" |
  "concertAttendances" | "createAttendance" | "cancelAttendance" | "saveAttendanceRecord" | "deleteAttendanceRecord" |
  "myAttendances" | "attendanceYears" | "myAttendance" | "deleteSnapshotAttendance" | "artistSummary" | "companionNames";
type ErasureQueueProducer = {
  send(message: { jobId: ErasureJobId }): Promise<unknown>;
};

type Environment = {
  DB: GroupDatabase; SEND_LOG_DB: GroupDatabase; BETTER_AUTH_SECRET: string; INVITE_TOKEN_SECRET: string;
  RECOVERY_TOKEN_SECRET: string; SETUP_PASSPHRASE: string; MAINTENANCE: string; OPERATOR_NAME?: string; STORAGE?: MerchStorage;
  QUEUE_ERASURE?: ErasureQueueProducer;
};

const catalogWriteOperations: ReadonlySet<Operation> = new Set(["createArtist", "updateArtist", "deleteArtist", "createVenue", "updateVenue", "deleteVenue", "updateTour", "createConcertDraft", "updateConcertDraft", "deleteConcertDraft", "confirmConcertDraft", "updateConcert", "deleteConcert", "clearChangeNotice", "saveSetlist"]);
const attendanceWriteOperations: ReadonlySet<Operation> = new Set(["createAttendance", "cancelAttendance", "saveAttendanceRecord", "deleteAttendanceRecord"]);
const merchWriteOperations: ReadonlySet<Operation> = new Set([
  "createImageUpload", "createMerchDraft", "updateMerchDraft", "deleteMerchDraft", "confirmMerchDraft",
  "updateMerchItem", "deleteMerchItem", "putMerchRequest", "deleteMerchRequest", "putMerchBuyer", "deleteMerchBuyer",
  "putMerchPurchaseStatus",
]);

function isGroupWriteOperation(operation: Operation) {
  return catalogWriteOperations.has(operation) || attendanceWriteOperations.has(operation) || merchWriteOperations.has(operation);
}

function staleVersionCurrent(input: unknown) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return undefined;
  const current = input as { version?: unknown; items?: unknown };
  return typeof current.version === "number" && Array.isArray(current.items) ? { version: current.version, items: current.items } : undefined;
}

function problem(error: keyof typeof problems | GroupError) {
  const code = typeof error === "string" ? error : error.code;
  const [status, title] = problems[code];
  const errors = error instanceof GroupError && error.details.errors !== undefined && error.details.errors.length > 0
    ? error.details.errors : [{ path: "", code: "invalid" }];
  const existingId = error instanceof GroupError ? error.details.existingId : undefined;
  const blockers = error instanceof GroupError && code === "in_use" ? error.details.blockers : undefined;
  const current = error instanceof GroupError && code === "stale_version" ? staleVersionCurrent(error.details.current) : undefined;
  return Response.json({
    type: "about:blank", title, status, code,
    ...(code === "invalid_input" ? { errors } : {}),
    ...(existingId === undefined ? {} : { existingId }),
    ...(blockers === undefined ? {} : { blockers }),
    ...(current === undefined ? {} : { current }),
  }, { status, headers: { "Content-Type": "application/problem+json", "Cache-Control": "no-store" } });
}

function json(body: unknown, status = 200, cookies: string[] = []) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return Response.json(body, { status, headers });
}

async function body(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new GroupError("invalid_input");
  }
}

async function optionalObjectBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new GroupError("invalid_input");
  }
}

async function emptyBody(request: Request): Promise<void> {
  const text = await request.text();
  if (text.trim() === "") return;
  try {
    const value: unknown = JSON.parse(text);
    if (value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0) return;
  } catch {
    throw new GroupError("invalid_input");
  }
  throw new GroupError("invalid_input");
}

function japanTime(timestamp: number) {
  return new Date(timestamp + 9 * 60 * 60_000).toISOString().replace(/Z$/u, "+09:00");
}

function draftResponse(draft: ConcertDraft) {
  return { ...draft, createdAt: japanTime(draft.createdAt) };
}

function optionalJapanTime(timestamp: number | null) {
  return timestamp === null ? null : japanTime(timestamp);
}

function pushSubscriptionResponse(subscription: {
  id: string; label: string; createdAt: number; lastFailedAt: number | null; endpoint: string;
}) {
  return {
    id: subscription.id,
    label: subscription.label,
    createdAt: japanTime(subscription.createdAt),
    lastFailedAt: optionalJapanTime(subscription.lastFailedAt),
    endpoint: subscription.endpoint,
  };
}

function ticketApplicationResponse(application: TicketApplicationDetail) {
  const { reminders, distributions, ...rest } = application;
  return {
    ...rest,
    resultAnnouncedAt: optionalJapanTime(application.resultAnnouncedAt),
    paymentDeadline: optionalJapanTime(application.paymentDeadline),
    pickupStartsAt: optionalJapanTime(application.pickupStartsAt),
    createdAt: japanTime(application.createdAt),
    updatedAt: japanTime(application.updatedAt),
    ...(distributions === undefined ? {} : {
      distributions: distributions.map((distribution) => ({ ...distribution, distributedAt: optionalJapanTime(distribution.distributedAt) })),
    }),
    ...(reminders === undefined ? {} : {
      reminders: reminders.map((reminder) => ({ ...reminder, sendAt: japanTime(reminder.sendAt) })),
    }),
  };
}

function merchImageUrl(groupId: string, imageKey: string | null) {
  return imageKey === null ? null : `/api/groups/${groupId}/images/${imageKey.split("/").map(encodeURIComponent).join("/")}`;
}

function withMerchImageUrl<T extends { imageKey: string | null }>(groupId: string, item: T) {
  const { imageKey, ...rest } = item;
  return { ...rest, imageUrl: merchImageUrl(groupId, imageKey) };
}

function merchDraftResponse(groupId: string, draft: MerchDraft) {
  return { ...withMerchImageUrl(groupId, draft), createdAt: japanTime(draft.createdAt) };
}

function merchItemResponse(groupId: string, item: MerchItemResponse) {
  return withMerchImageUrl(groupId, item);
}

function merchListItemResponse(groupId: string, item: MerchListItem) {
  return withMerchImageUrl(groupId, item);
}

function merchPurchaseListItemResponse(groupId: string, item: MerchPurchaseListItem) {
  return withMerchImageUrl(groupId, item);
}

function merchRequestListItemResponse(groupId: string, item: MerchRequestListItem) {
  return withMerchImageUrl(groupId, item);
}

function requestContentLength(request: Request) {
  const header = request.headers.get("Content-Length");
  if (header === null) return null;
  return /^\d+$/u.test(header) ? Number(header) : Number.NaN;
}

function requireMerchStorage(storage: MerchStorage | undefined) {
  if (storage === undefined) throw new GroupError("unavailable");
  return storage;
}

function merchDependencies(db: GroupDatabase, storage: MerchStorage | undefined) {
  return { db, storage: requireMerchStorage(storage) };
}

function merchImageResponse(image: MerchImageContent) {
  const headers = new Headers({
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": "attachment",
    "Cache-Control": "private, max-age=300",
    "Vary": "Cookie",
  });
  if (image.contentType !== null) headers.set("Content-Type", image.contentType);
  return new Response(image.body, { status: 200, headers });
}

function empty(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

function concertDetailResponse<T extends { changedAt: number | null }>(concert: T) {
  return { ...concert, changedAt: optionalJapanTime(concert.changedAt) };
}

function setlistResponse<T extends { updatedAt: number | null }>(setlist: T) {
  return { ...setlist, updatedAt: optionalJapanTime(setlist.updatedAt) };
}

function queryObject(request: Request) {
  const input: Record<string, string> = {};
  for (const [key, value] of new URL(request.url).searchParams.entries()) {
    if (!(key in input)) input[key] = value;
  }
  return input;
}

function parseInput(schema: NonNullable<OperationInput["body"]>, input: unknown, legacyDraftPaths: boolean) {
  const result = schema.safeParse(input);
  if (!result.success) throw new GroupError("invalid_input", { errors: zodIssueErrors(result.error, input, legacyDraftPaths) });
  return result.data;
}

async function validatedInput(request: Request, schema: OperationInput | undefined) {
  return {
    body: schema?.body === undefined ? undefined : parseInput(schema.body, await body(request), schema.legacyDraftPaths === true),
    query: schema?.query === undefined ? undefined : parseInput(schema.query, queryObject(request), false),
  };
}

function optionalQueryString(input: unknown, key: string) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("Validated query missing");
  const value = (input as Record<string, unknown>)[key];
  if (value !== undefined && typeof value !== "string") throw new Error("Validated query type mismatch");
  return value;
}

function requiredQueryString(input: unknown, key: string) {
  const value = optionalQueryString(input, key);
  if (value === undefined) throw new Error("Validated query type mismatch");
  return value;
}

/** The request is handled here so every app endpoint shares the no-store and problem boundaries. */
export async function groupRequest(
  operation: Operation, request: Request, env: Environment, session: RegistrationSession | null, id: string, resourceId = "",
  inputSchema?: OperationInput,
  isGroupRoute = true,
  subResourceId = "",
) {
  try {
    if (env.MAINTENANCE === "1") return problem("maintenance");
    const origin = new URL(request.url).origin;
    const originHeader = request.headers.get("Origin");
    // 下書きと申込の PATCH・PUT・DELETE も、POST と同じオリジン判定に乗せる。比較は共有の関数に置く。
    const originMethod = request.method === "PATCH" || request.method === "DELETE" || request.method === "PUT" ? "POST" : request.method;
    if (isCrossOriginPost(originMethod, originHeader, origin)) return problem("forbidden");
    const db = primaryDatabase(env.DB);
    const sendLogDb = primaryDatabase(env.SEND_LOG_DB);
    if (await maintenanceClosed(sendLogDb, env.MAINTENANCE)) return problem("maintenance");
    const access = groupAccess(db);
    const auth = registrationAuth(db, sendLogDb);
    const register = groupRegistration({
      db, discardRegistration: auth.discard,
      secrets: { auth: env.BETTER_AUTH_SECRET, invite: env.INVITE_TOKEN_SECRET, setup: env.SETUP_PASSPHRASE },
    });
    const recovery = groupRecovery({
      db, sendLogDb,
      secrets: { auth: env.BETTER_AUTH_SECRET, recovery: env.RECOVERY_TOKEN_SECRET },
    });
    const catalog = catalogService({
      db,
      countTicketApplications: (groupId, concertId) => countTicketApplicationsByConcert(db, groupId, concertId),
      countAttendances: (groupId, concertId) => countAttendancesByConcert(db, groupId, concertId),
      countMerchByConcert: (groupId, concertId) => countMerchByConcert(db, groupId, concertId),
      concertMerchDeletionStatements: (groupId, concertId) => concertMerchDeletionStatements(db, groupId, concertId),
    });
    const attendances = attendanceAttendancesModule({ db });
    const ticketApplications = ticketApplicationService({ db });
    const pushSubscriptions = pushSubscriptionService({ db });
    const heldReminders = heldReminderService({ db });
    const previews = groupPreviews({
      db,
      erasures: { attendanceErasure, ticketErasure, merchErasure, catalogErasure, notificationErasure, japanToday },
    });
    const actor = session?.authUserId ?? null;
    if (actor === null && operation !== "verifySetup" && operation !== "readInvite" && operation !== "readRecovery" &&
      operation !== "completeRecovery" && operation !== "readOwnerRecovery" && operation !== "legalOperator") return problem("unauthenticated");
    if (actor !== null && session !== null && operation !== "legalOperator" && !await auth.canUseSession(session)) return problem("recovery_pending");
    const schema = inputSchema ?? merchInputSchemas[operation] ?? catalogInputSchemas[operation];
    if (isGroupRoute && (schema !== undefined || isGroupWriteOperation(operation))) {
      const { group } = await access.requireGroup(actor, id);
      if (isGroupWriteOperation(operation) && group.status !== "active") {
        throw new GroupError("group_closing");
      }
    }
    const validated = await validatedInput(request, schema);
    const ticket = readRegistrationCookie(request.headers);
    switch (operation) {
      case "legalOperator":
        return json({ name: typeof env.OPERATOR_NAME === "string" && env.OPERATOR_NAME !== "" ? env.OPERATOR_NAME : null });
      case "verifySetup": {
        const result = await register.verifySetup(await body(request));
        return json({ ownerExists: result.ownerExists }, 200,
          [registrationCookie(result.ticket, result.ticket === null ? 0 : ticketLifetime / 1000)]);
      }
      case "completeSetup":
        return json(await register.completeSetup(session, ticket, await body(request)), 200, [registrationCookie(null, 0)]);
      case "readInvite": {
        const { ticket: issued, ...result } = await register.readInvite(id, actor);
        return json(result, 200, issued === null ? [] : [registrationCookie(issued, ticketLifetime / 1000)]);
      }
      case "restartInvite": {
        const issued = await register.restartInvite(id, session, ticket);
        return json({ registered: false }, 200, [
          registrationCookie(issued, ticketLifetime / 1000), expireRegistrationSessionCookie(),
        ]);
      }
      case "acceptInvite":
        return json(await register.acceptInvite(id, session, ticket, await body(request)), 200, [registrationCookie(null, 0)]);
      case "issueInvite": {
        const { token, status } = await register.issueInvite(actor, id, await body(request));
        return json({ url: new URL(`/join?token=${token}`, origin).href }, status);
      }
      case "issueRecoveryLink": {
        const { token, status } = await recovery.issueRecoveryLink(actor, id, resourceId, await body(request));
        return json({ url: new URL(`/recover/${token}`, origin).href }, status);
      }
      case "readRecovery": {
        const { ticket: issued, ...result } = await recovery.readRecoveryLink(id);
        return json(result, 200, [registrationCookie(issued, ticketLifetime / 1000)]);
      }
      case "completeRecovery":
        await emptyBody(request);
        return json(await recovery.readMemberResult(id, ticket));
      case "readOwnerRecovery":
        await emptyBody(request);
        return json(await recovery.readOwnerResult(ticket));
      case "me":
        return json(await access.me(actor));
      case "myGroups":
        return json((await access.myGroups(actor)).map((row) => ({ ...row, joinedAt: japanTime(row.joinedAt) })));
      case "group":
        return json((await access.requireGroup(actor, id)).group);
      case "renameGroup":
        return json(await groupManagement({ db }).renameGroup(actor, id, await body(request)));
      case "disbandPreview":
        return json(await previews.buildDisbandPreview(actor, id));
      case "disbandGroup": {
        const result = await groupManagement({ db }).disbandGroup(actor, id, await optionalObjectBody(request));
        try {
          if (env.QUEUE_ERASURE === undefined) throw new Error("queue binding missing");
          await env.QUEUE_ERASURE.send({ jobId: result.jobId });
        } catch {
          console.error("erasure_queue_send_failed");
        }
        return json({ accepted: true }, 202);
      }
      case "withdrawalPreview":
        return json(await previews.buildWithdrawalPreview(actor));
      case "withdraw": {
        await emptyBody(request);
        const result = await groupManagement({ db }).withdraw(actor, merchDraftObjectsPrefix);
        let sendFailed = false;
        for (const jobId of [...result.childJobIds, result.jobId]) {
          try {
            if (env.QUEUE_ERASURE === undefined) throw new Error("queue binding missing");
            await env.QUEUE_ERASURE.send({ jobId });
          } catch {
            sendFailed = true;
          }
        }
        if (sendFailed) console.error("erasure_queue_send_failed");
        return json({ accepted: true }, 202);
      }
      case "members":
        return json((await access.members(actor, id)).map((row) => ({ ...row, joinedAt: japanTime(row.joinedAt) })));
      case "removalPreview":
        return json(await previews.buildRemovalPreview(actor, id, resourceId));
      case "removeMember": {
        const result = await groupManagement({ db }).removeMember(
          actor,
          id,
          resourceId,
          await optionalObjectBody(request),
          (joinedAt) => merchDraftObjectsPrefix(id, resourceId, joinedAt),
        );
        try {
          if (env.QUEUE_ERASURE === undefined) throw new Error("queue binding missing");
          await env.QUEUE_ERASURE.send({ jobId: result.jobId });
        } catch {
          console.error("erasure_queue_send_failed");
        }
        return json({ accepted: true }, 202);
      }
      case "heldReminders": {
        const { group } = await access.requireGroup(actor, id);
        if (!group.isOwner) throw new GroupError("forbidden");
        return json((await heldReminders.listHeldReminders(id)).map((reminder) => ({
          ...reminder,
          sendAt: japanTime(reminder.sendAt),
        })));
      }
      case "decideHeldReminder": {
        const { actor: owner, group } = await access.requireGroup(actor, id);
        if (!group.isOwner) throw new GroupError("forbidden");
        const input = await body(request);
        if (input === null || typeof input !== "object" || Array.isArray(input) ||
          Object.keys(input).some((key) => key !== "decision") ||
          !("decision" in input) || (input.decision !== "send" && input.decision !== "cancel")) {
          throw new GroupError("invalid_input");
        }
        const result = await heldReminders.decideHeldReminder({
          groupId: id,
          reminderId: resourceId,
          decision: input.decision,
          ownerUserId: owner.id,
        });
        if (result === null) throw new GroupError("not_found");
        return json({ ...result, recoverUntil: japanTime(result.recoverUntil) });
      }
      case "pushSubscriptions":
        return json((await pushSubscriptions.listSubscriptions(actor)).map(pushSubscriptionResponse));
      case "registerPushSubscription": {
        const result = await pushSubscriptions.registerSubscription(actor, await body(request), request.headers.get("User-Agent"));
        return json(pushSubscriptionResponse(result.subscription), result.status);
      }
      case "removePushSubscription":
        await emptyBody(request);
        await pushSubscriptions.removePushSubscription(actor, resourceId);
        return empty(204);
      case "createGroup": {
        const result = await register.createGroup(actor, await body(request));
        return json({ id: result.id }, result.status);
      }
      case "artists":
        return json(await catalog.listArtists(actor, id));
      case "createArtist": {
        const result = await catalog.createArtist(actor, id, validated.body);
        return json(result.artist, result.status);
      }
      case "updateArtist":
        return json(await catalog.updateArtist(actor, id, resourceId, validated.body));
      case "deleteArtist":
        await emptyBody(request);
        await catalog.deleteArtist(actor, id, resourceId);
        return empty(204);
      case "venues":
        return json(await catalog.listVenues(actor, id));
      case "createVenue": {
        const result = await catalog.createVenue(actor, id, validated.body);
        return json(result.venue, result.status);
      }
      case "updateVenue":
        return json(await catalog.updateVenue(actor, id, resourceId, validated.body));
      case "deleteVenue":
        await emptyBody(request);
        await catalog.deleteVenue(actor, id, resourceId);
        return empty(204);
      case "tours":
        return json(await catalog.listTours(actor, id));
      case "updateTour":
        return json(await catalog.updateTour(actor, id, resourceId, validated.body));
      case "listConcertDrafts":
        return json((await catalog.listDrafts(actor, id)).map(draftResponse));
      case "createConcertDraft": {
        const result = await catalog.createDraft(actor, id, validated.body);
        return json(draftResponse(result.draft), result.status);
      }
      case "updateConcertDraft":
        return json(draftResponse(await catalog.updateDraft(actor, id, resourceId, validated.body)));
      case "deleteConcertDraft":
        await emptyBody(request);
        await catalog.deleteDraft(actor, id, resourceId);
        return empty(204);
      case "confirmConcertDraft": {
        const result = await catalog.confirmDraft(actor, id, resourceId, validated.body);
        return json({ concertIds: result.concertIds }, result.status);
      }
      case "concerts":
        return json(await catalog.listConcerts(actor, id, {
          when: optionalQueryString(validated.query, "when") ?? null,
          year: optionalQueryString(validated.query, "year") ?? null,
        }));
      case "concert":
        return json(concertDetailResponse(await catalog.readConcert(actor, id, resourceId)));
      case "updateConcert":
        return json(concertDetailResponse(await catalog.updateConcert(actor, id, resourceId, validated.body)));
      case "deleteConcert":
        await emptyBody(request);
        await catalog.deleteConcert(actor, id, resourceId);
        return empty(204);
      case "clearChangeNotice":
        await emptyBody(request);
        await catalog.clearChangeNotice(actor, id, resourceId, requiredQueryString(validated.query, "seenAt"));
        return empty(204);
      case "setlist":
        return json(setlistResponse(await catalog.readSetlist(actor, id, resourceId)));
      case "saveSetlist":
        return json(setlistResponse(await catalog.saveSetlist(actor, id, resourceId, validated.body)));
      case "concertAttendances":
        return json(await listConcertAttendances({ db }, actor, id, resourceId));
      case "createAttendance": {
        const result = await attendances.createAttendance(actor, id, resourceId, validated.body);
        return json(result.attendance, result.created ? 201 : 200);
      }
      case "cancelAttendance":
        await emptyBody(request);
        await attendances.cancelAttendance(actor, id, resourceId);
        return empty(204);
      case "saveAttendanceRecord":
        return json(await saveAttendanceRecord({ db }, actor, id, resourceId, validated.body));
      case "deleteAttendanceRecord":
        await emptyBody(request);
        await deleteAttendanceRecord({ db }, actor, id, resourceId);
        return empty(204);
      case "myAttendances":
        return json(await listMyAttendances({ db }, actor, {
          when: optionalQueryString(validated.query, "when") ?? null,
          year: optionalQueryString(validated.query, "year") ?? null,
          groupId: optionalQueryString(validated.query, "groupId") ?? null,
        }));
      case "attendanceYears":
        return json(await listAttendanceYears({ db }, actor));
      case "myAttendance":
        return json(await getMyAttendance({ db }, actor, resourceId));
      case "deleteSnapshotAttendance":
        await emptyBody(request);
        await attendanceErasure({ db }).deleteSnapshotAttendance(actor, resourceId);
        return empty(204);
      case "artistSummary":
        return json(await getArtistSummary({ db }, actor));
      case "companionNames":
        return json(await listCompanionNames({ db }, actor));
      case "createImageUpload": {
        const result = await createImageUpload(merchDependencies(db, env.STORAGE), actor, id, {
          contentType: request.headers.get("Content-Type"),
          contentLength: requestContentLength(request),
          body: request.body,
        });
        return json(result, 201);
      }
      case "readMerchImage":
        return merchImageResponse(await readMerchImage(merchDependencies(db, env.STORAGE), actor, id, resourceId));
      case "listMerchDrafts":
        return json((await listMerchDrafts(merchDependencies(db, env.STORAGE), actor, id)).map((draft) => merchDraftResponse(id, draft)));
      case "createMerchDraft": {
        const result = await createMerchDraft(merchDependencies(db, env.STORAGE), actor, id, validated.body);
        return json(merchDraftResponse(id, result.draft), result.status);
      }
      case "updateMerchDraft":
        return json(merchDraftResponse(id, await updateMerchDraft(merchDependencies(db, env.STORAGE), actor, id, resourceId, validated.body)));
      case "deleteMerchDraft":
        await emptyBody(request);
        await deleteMerchDraft(merchDependencies(db, env.STORAGE), actor, id, resourceId);
        return empty(204);
      case "confirmMerchDraft": {
        const result = await confirmMerchDraft(merchDependencies(db, env.STORAGE), actor, id, resourceId, validated.body);
        return json({ item: merchItemResponse(id, result.item) }, result.status);
      }
      case "updateMerchItem":
        return json(merchItemResponse(id, await updateMerchItem(merchDependencies(db, env.STORAGE), actor, id, resourceId, validated.body)));
      case "deleteMerchItem":
        await emptyBody(request);
        await deleteMerchItem({ db }, actor, id, resourceId);
        return empty(204);
      case "getMerchItemDeletionImpact":
        return json(await getMerchItemDeletionImpact({ db }, actor, id, resourceId));
      case "getMerchSummary":
        return json(await getMerchSummary({ db }, actor, id, resourceId));
      case "listMerchList": {
        const result = await listMerchList({ db }, actor, id, resourceId);
        return json({
          ...result,
          tourItems: result.tourItems.map((item) => merchListItemResponse(id, item)),
          concertItems: result.concertItems.map((item) => merchListItemResponse(id, item)),
        });
      }
      case "putMerchRequest":
        return json(await putMerchRequest({ db }, actor, id, resourceId, subResourceId, validated.body));
      case "deleteMerchRequest":
        await emptyBody(request);
        await deleteMerchRequest({ db }, actor, id, resourceId, subResourceId);
        return empty(204);
      case "putMerchBuyer":
        return json(await putMerchBuyer({ db }, actor, id, resourceId, subResourceId, validated.body));
      case "deleteMerchBuyer":
        await emptyBody(request);
        await deleteMerchBuyer({ db }, actor, id, resourceId, subResourceId);
        return empty(204);
      case "putMerchPurchaseStatus":
        return json(await putMerchPurchaseStatus({ db }, actor, id, resourceId, subResourceId, validated.body));
      case "listMyPurchases": {
        const result = await listMyPurchases({ db }, actor, id, resourceId);
        return json({ ...result, items: result.items.map((item) => merchPurchaseListItemResponse(id, item)) });
      }
      case "listMyRequests": {
        const result = await listMyRequests({ db }, actor, id, resourceId);
        return json({ ...result, items: result.items.map((item) => merchRequestListItemResponse(id, item)) });
      }
      case "ticketApplications": {
        const search = new URL(request.url).searchParams;
        return json((await ticketApplications.listApplications(actor, id, {
          concertId: search.get("concertId"),
          applicant: search.get("applicant"),
        })).map(ticketApplicationResponse));
      }
      case "createTicketApplication": {
        const result = await ticketApplications.createApplication(actor, id, await body(request));
        return json(ticketApplicationResponse(result.application), result.status);
      }
      case "ticketApplication":
        return json(ticketApplicationResponse(await ticketApplications.readApplication(actor, id, resourceId)));
      case "updateTicketApplication":
        return json(ticketApplicationResponse(await ticketApplications.updateApplication(actor, id, resourceId, await body(request))));
      case "changeTicketApplicationStatus":
        return json(ticketApplicationResponse(await ticketApplications.changeStatus(actor, id, resourceId, await body(request))));
      case "deleteTicketApplication":
        await emptyBody(request);
        await ticketApplications.deleteApplication(actor, id, resourceId);
        return empty(204);
      case "saveTicketDistributions":
        return json(ticketApplicationResponse(await ticketApplications.saveTicketDistributions(actor, id, resourceId, await body(request))));
    }
  } catch (error) {
    if (!(error instanceof GroupError)) console.error("api_unhandled_error", operation, errorKind(error));
    return problem(error instanceof GroupError ? error : "internal");
  }
}

export function groupHandler(
  operation: Operation,
  param: "token" | "groupId" | null = null,
  resourceParam: "userId" | "draftId" | "concertId" | "applicationId" | "subscriptionId" | "reminderId" |
    "artistId" | "venueId" | "tourId" | "attendanceId" | "itemId" | "key" | null = null,
  inputSchema?: OperationInput,
  subResourceParam: "itemId" | null = null,
) {
  return defineHandler((c) => {
    const state = getSession();
    const record = state?.session;
    const registrationTicketId = record && "registrationTicketId" in record && typeof record.registrationTicketId === "string"
      ? record.registrationTicketId : null;
    const recoveryId = record && "recoveryId" in record && typeof record.recoveryId === "string" ? record.recoveryId : null;
    const session = state === null ? null : {
      authSessionId: state.session.id, authUserId: state.user.id, registrationTicketId, recoveryId,
    };
    return groupRequest(operation, c.req.raw, {
      DB: c.env.DB,
      BETTER_AUTH_SECRET: c.env.BETTER_AUTH_SECRET as string,
      INVITE_TOKEN_SECRET: c.env.INVITE_TOKEN_SECRET as string,
      RECOVERY_TOKEN_SECRET: c.env.RECOVERY_TOKEN_SECRET as string,
      SEND_LOG_DB: c.env.SEND_LOG_DB as GroupDatabase,
      SETUP_PASSPHRASE: c.env.SETUP_PASSPHRASE as string,
      MAINTENANCE: c.env.MAINTENANCE as string,
      OPERATOR_NAME: c.env.OPERATOR_NAME as string | undefined,
      STORAGE: c.env.STORAGE as MerchStorage | undefined,
      QUEUE_ERASURE: c.env.QUEUE_ERASURE as ErasureQueueProducer | undefined,
    }, session, param === null ? "" : c.req.param(param) ?? "", resourceParam === null ? "" : c.req.param(resourceParam) ?? "", inputSchema,
      param === "groupId", subResourceParam === null ? "" : c.req.param(subResourceParam) ?? "");
  });
}

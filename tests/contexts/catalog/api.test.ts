import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupRequest } from "../../../routes/api/_group.ts";
import type { GroupDatabase, RegistrationSession } from "../../../src/contexts/group/index.ts";
import { createCatalogFixture, start, sqliteDatabase } from "./write-test-utils.ts";
import type { CatalogFixture } from "./write-test-utils.ts";

const origin = "https://yoin.test";
const sendLogMigrations = "db/migrations/send-log";
type UserKey = "a" | "b" | "c" | "d" | "x";
type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
type ApiResult = { status: number; body: unknown; headers: Headers };
type ConcertListItem = {
  id: string;
  title: string;
  date: string;
  doorsOpenAt: string | null;
  startsAt: string | null;
  changed: string[] | null;
  tour: { id: string; name: string; merchSalesInfo: string | null; officialUrl: string | null } | null;
  venue: { id: string; name: string };
  artists: { id: string; name: string; color: string; position: number }[];
};
type ConcertDetail = ConcertListItem & {
  changedAt: string | null;
  setlistCount: number;
  blockers: {
    ticketApplications: number; setlistItems: number; attendances: number; merchItems: number; merchLists: number;
  };
};
type SetlistItemResponse = { id: string; position: number; title: string; artistId: string | null; note: string | null };
type SetlistResponseBody = {
  version: number;
  items: SetlistItemResponse[];
  updatedBy: string | null;
  updatedAt: string | null;
};
type Problem = {
  code?: string;
  message?: string;
  errors?: { path: string; code: string }[];
  blockers?: unknown;
  current?: unknown;
  existingId?: string;
};

let fixture: CatalogFixture;
let sendSqlite: DatabaseSync;
let sendDb: GroupDatabase;

function session(user: UserKey): RegistrationSession {
  return {
    authSessionId: `session-${user}`,
    authUserId: `auth-${user}`,
    registrationTicketId: null,
    recoveryId: null,
  };
}

function env() {
  return {
    DB: fixture.db,
    SEND_LOG_DB: sendDb,
    BETTER_AUTH_SECRET: "fixture-auth",
    INVITE_TOKEN_SECRET: "fixture-invite",
    RECOVERY_TOKEN_SECRET: "fixture-recovery",
    SETUP_PASSPHRASE: "fixture-setup",
    MAINTENANCE: "0",
  };
}

async function api(operation: Parameters<typeof groupRequest>[0], options: {
  as?: UserKey | null;
  id?: string;
  resourceId?: string;
  input?: unknown;
  method?: Method;
  query?: string;
} = {}): Promise<ApiResult> {
  const method = options.method ?? (options.input === undefined ? "GET" : "POST");
  const headers = new Headers({ Origin: origin });
  if (options.input !== undefined) headers.set("Content-Type", "application/json");
  const response = await groupRequest(operation, new Request(`${origin}/api/test${options.query ?? ""}`, {
    method,
    headers,
    ...(options.input === undefined ? {} : { body: JSON.stringify(options.input) }),
  }), env(), options.as === null ? null : session(options.as ?? "a"), options.id ?? fixture.groupId, options.resourceId ?? "");
  return {
    status: response.status,
    body: response.status === 204 ? null : await response.json() as unknown,
    headers: response.headers,
  };
}

function objectBody(body: unknown) {
  expect(body).not.toBeNull();
  expect(typeof body).toBe("object");
  return body as Record<string, unknown>;
}

function problemBody(body: unknown): Problem {
  const problem = objectBody(body) as Problem;
  expect(problem.message).toBeUndefined();
  return problem;
}

function expectCleanInvalidInput(body: unknown) {
  const problem = problemBody(body);
  expect(problem.code).toBe("invalid_input");
  expect(Array.isArray(problem.errors)).toBe(true);
  for (const error of problem.errors ?? []) {
    expect(Object.keys(error).sort()).toEqual(["code", "path"]);
    expect(["required", "too_big", "duplicate", "invalid"]).toContain(error.code);
  }
  const serialized = JSON.stringify(problem) ?? "";
  expect(serialized).not.toMatch(/invalid_type|unrecognized_keys|invalid_union|invalid_format|too_small/u);
}

function countInGroup(table: string) {
  return Number(fixture.sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE group_id = ?`).get(fixture.groupId)?.n);
}

function countRows(table: string, where = "1 = 1", values: (string | number)[] = []) {
  return Number(fixture.sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get(...values)?.n);
}

function insertTour(name = "Existing Tour") {
  const tourId = fixture.id();
  fixture.sqlite.prepare("INSERT INTO catalog_tours (id, group_id, name, merch_sales_info, official_url) VALUES (?, ?, ?, NULL, NULL)")
    .run(tourId, fixture.groupId, name);
  return tourId;
}

function validConcert(date = "2027-02-10", title: string | null = "Concert Title") {
  return {
    title,
    date,
    doorsOpenAt: "17:30",
    startsAt: "18:00",
    officialUrl: null,
    venue: { name: "Draft Hall", nearestStation: null, memo: null },
    artists: [{ name: "Draft Act" }],
  };
}

function validSetlistItems(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    title: `Song ${index + 1}`,
    artistId: index === 0 ? fixture.artistId : null,
    note: index === count - 1 ? "アンコール" : null,
  }));
}

beforeEach(() => {
  fixture = createCatalogFixture();
  sendSqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(sendLogMigrations).filter((file) => file.endsWith(".sql")).sort()) {
    sendSqlite.exec(readFileSync(join(sendLogMigrations, file), "utf8"));
  }
  sendDb = sqliteDatabase(sendSqlite);
  vi.spyOn(Date, "now").mockReturnValue(start);
});

afterEach(() => {
  vi.restoreAllMocks();
  fixture.close();
  sendSqlite.close();
});

describe("catalog API wiring", () => {
  it("P-01/P-02/P-03: confirms drafts and reads tour concerts through the wired API", async () => {
    const sharedVenue = { name: "Tour Hall", nearestStation: "Shinjuku", memo: null };
    const draftId = fixture.id();
    const tourId = fixture.id();
    const concertIds = [fixture.id(), fixture.id(), fixture.id()];
    const created = await api("createConcertDraft", {
      input: {
        id: draftId,
        tour: { name: "Winter Tour", merchSalesInfo: "17:00から", officialUrl: "https://example.test/tour" },
        concerts: [
          { ...validConcert("2027-02-01", null), venue: sharedVenue, artists: [{ name: "Main Act" }] },
          { ...validConcert("2027-02-02", "Second Day"), venue: sharedVenue, artists: [{ name: "Ｍａｉｎ　Ａｃｔ" }, { name: "Guest Act" }] },
          { ...validConcert("2027-02-03", "Final Day"), venue: { ...sharedVenue, memo: "別入口" }, artists: [] },
        ],
      },
    });
    expect(created.status).toBe(201);

    const confirmed = await api("confirmConcertDraft", { resourceId: draftId, input: { tourId, concertIds } });
    expect(confirmed.status).toBe(201);
    expect(confirmed.body).toEqual({ concertIds });
    expect(countInGroup("catalog_tours")).toBe(1);
    expect(countInGroup("catalog_venues")).toBe(4);
    expect(countInGroup("catalog_artists")).toBe(4);
    expect(countInGroup("catalog_concerts")).toBe(4);
    expect(countRows("catalog_drafts", "id = ?", [draftId])).toBe(0);

    const upcoming = await api("concerts");
    expect(upcoming.status).toBe(200);
    const upcomingRows = upcoming.body as ConcertListItem[];
    for (const concertId of concertIds) {
      expect(upcomingRows.some((concert) => concert.id === concertId)).toBe(true);
    }

    const detail = await api("concert", { resourceId: concertIds[0] ?? "" });
    expect(detail.status).toBe(200);
    const firstDetail = objectBody(detail.body) as unknown as ConcertDetail;
    expect(firstDetail.title).toBe("Winter Tour");
    expect(firstDetail.tour).toMatchObject({
      id: tourId,
      merchSalesInfo: "17:00から",
      officialUrl: "https://example.test/tour",
    });
    expect(firstDetail.changedAt).toBeNull();

    const additionalDraftId = fixture.id();
    const additionalConcertId = fixture.id();
    const additional = await api("createConcertDraft", {
      input: { id: additionalDraftId, tour: { tourId }, concerts: [{ ...validConcert("2027-02-04", null) }] },
    });
    expect(additional.status).toBe(201);
    const added = await api("confirmConcertDraft", {
      resourceId: additionalDraftId,
      input: { tourId: fixture.id(), concertIds: [additionalConcertId] },
    });
    expect(added.status).toBe(201);
    expect(countInGroup("catalog_tours")).toBe(1);
    expect(countInGroup("catalog_concerts")).toBe(5);
    const addedDetail = objectBody((await api("concert", { resourceId: additionalConcertId })).body) as unknown as ConcertDetail;
    expect(addedDetail.tour?.id).toBe(tourId);

    const pastDraftId = fixture.id();
    const pastConcertId = fixture.id();
    const pastCreated = await api("createConcertDraft", {
      input: {
        id: pastDraftId,
        tour: null,
        concerts: [{ ...validConcert("2024-01-10", "Three Years Ago"), doorsOpenAt: null, startsAt: null }],
      },
    });
    expect(pastCreated.status).toBe(201);
    const pastConfirmed = await api("confirmConcertDraft", {
      resourceId: pastDraftId,
      input: { concertIds: [pastConcertId] },
    });
    expect(pastConfirmed.status).toBe(201);
    const past = await api("concerts", { query: "?when=past" });
    expect(past.status).toBe(200);
    expect(past.body).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: pastConcertId, doorsOpenAt: null, startsAt: null }),
    ]));
  });

  it("P-04: PATCH creates a change notice and DELETE clears it with a Japan-time timestamp", async () => {
    const patched = await api("updateConcert", {
      resourceId: fixture.concertId,
      method: "PATCH",
      input: { venueId: fixture.secondVenueId },
    });
    expect(patched.status).toBe(200);
    const updaterDetail = objectBody(patched.body) as unknown as ConcertDetail;
    expect(updaterDetail.venue.id).toBe(fixture.secondVenueId);
    expect(updaterDetail.changed).toBeNull();

    const listForOther = await api("concerts", { as: "b" });
    expect(listForOther.status).toBe(200);
    expect(listForOther.body).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: fixture.concertId, changed: ["venue"] }),
    ]));
    const detailForOther = objectBody((await api("concert", { as: "b", resourceId: fixture.concertId })).body) as unknown as ConcertDetail;
    expect(detailForOther.changed).toEqual(["venue"]);
    expect(detailForOther.changedAt).toBe("2027-01-01T09:00:00.000+09:00");

    const updaterList = await api("concerts", { as: "a" });
    expect(updaterList.body).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: fixture.concertId, changed: null }),
    ]));

    const cleared = await api("clearChangeNotice", {
      as: "b",
      resourceId: fixture.concertId,
      method: "DELETE",
      query: `?seenAt=${encodeURIComponent(detailForOther.changedAt ?? "")}`,
    });
    expect(cleared.status).toBe(204);
    const afterClear = objectBody((await api("concert", { as: "b", resourceId: fixture.concertId })).body) as unknown as ConcertDetail;
    expect(afterClear.changed).toBeNull();
    expect(afterClear.changedAt).toBeNull();
  });

  it("P-05/E-08/E-09: saves and reads setlists, returns current on stale_version, and rejects non-performers", async () => {
    const items = validSetlistItems(20);
    const saved = await api("saveSetlist", {
      resourceId: fixture.concertId,
      method: "PUT",
      input: { version: 0, items },
    });
    expect(saved.status).toBe(200);
    const savedBody = objectBody(saved.body) as unknown as SetlistResponseBody;
    expect(savedBody.version).toBe(1);
    expect(savedBody.items).toHaveLength(20);
    expect(savedBody.items.map((item) => item.position)).toEqual(Array.from({ length: 20 }, (_, index) => index + 1));
    expect(new Set(savedBody.items.map((item) => item.id)).size).toBe(20);
    expect(savedBody.items[0]).toMatchObject({ title: "Song 1", artistId: fixture.artistId });
    expect(savedBody.items[19]).toMatchObject({ note: "アンコール" });
    expect(savedBody.updatedBy).toBe("Aya");
    expect(savedBody.updatedAt).toBe("2027-01-01T09:00:00.000+09:00");

    const read = await api("setlist", { as: "b", resourceId: fixture.concertId });
    expect(read.status).toBe(200);
    const readBody = objectBody(read.body) as unknown as SetlistResponseBody;
    expect(readBody.version).toBe(1);
    expect(readBody.items.map((item) => [item.title, item.artistId, item.note])).toEqual(
      savedBody.items.map((item) => [item.title, item.artistId, item.note]),
    );

    const replacement = savedBody.items.map((item) => ({ title: item.title, artistId: item.artistId, note: item.note }));
    const first = replacement[0];
    expect(first).toBeDefined();
    if (first !== undefined) first.title = "Song 1 revised";
    const secondSave = await api("saveSetlist", {
      resourceId: fixture.concertId,
      method: "PUT",
      input: { version: 1, items: replacement },
    });
    expect(secondSave.status).toBe(200);
    expect(objectBody(secondSave.body)).toMatchObject({ version: 2 });

    const stale = await api("saveSetlist", {
      as: "b",
      resourceId: fixture.concertId,
      method: "PUT",
      input: { version: 1, items: replacement },
    });
    expect(stale.status).toBe(409);
    const staleProblem = problemBody(stale.body);
    expect(staleProblem.code).toBe("stale_version");
    const current = staleProblem.current as { version?: number; items?: SetlistItemResponse[]; updatedAt?: unknown; updatedBy?: unknown };
    expect(Object.keys(current).sort()).toEqual(["items", "version"]);
    expect(current.version).toBe(2);
    expect(current.items).toHaveLength(20);
    expect(current.items?.[0]).toMatchObject({ title: "Song 1 revised" });

    const invalidPerformer = await api("saveSetlist", {
      resourceId: fixture.concertId,
      method: "PUT",
      input: { version: 2, items: [{ title: "SecretSongTitle", artistId: fixture.secondArtistId, note: "SecretMemo" }] },
    });
    expect(invalidPerformer.status).toBe(422);
    expectCleanInvalidInput(invalidPerformer.body);
    expect(JSON.stringify(invalidPerformer.body)).not.toContain("SecretSongTitle");
    expect(JSON.stringify(invalidPerformer.body)).not.toContain("SecretMemo");
    const afterInvalid = objectBody((await api("setlist", { resourceId: fixture.concertId })).body) as unknown as SetlistResponseBody;
    expect(afterInvalid.version).toBe(2);
    expect(afterInvalid.items).toHaveLength(20);
  });

  it("E-10: removing a performer clears only that artist from setlist items and advances the version", async () => {
    const bothPerformers = await api("updateConcert", {
      resourceId: fixture.concertId,
      method: "PATCH",
      input: { artists: [{ artistId: fixture.artistId }, { artistId: fixture.secondArtistId }] },
    });
    expect(bothPerformers.status).toBe(200);
    const saved = await api("saveSetlist", {
      resourceId: fixture.concertId,
      method: "PUT",
      input: {
        version: 0,
        items: [
          { title: "First song", artistId: fixture.artistId, note: null },
          { title: "Second song", artistId: fixture.secondArtistId, note: null },
        ],
      },
    });
    expect(saved.status).toBe(200);

    const removed = await api("updateConcert", {
      resourceId: fixture.concertId,
      method: "PATCH",
      input: { artists: [{ artistId: fixture.secondArtistId }] },
    });
    expect(removed.status).toBe(200);
    const detail = objectBody(removed.body) as unknown as ConcertDetail;
    expect(detail.artists.map((artist) => artist.id)).toEqual([fixture.secondArtistId]);
    const setlist = objectBody((await api("setlist", { resourceId: fixture.concertId })).body) as unknown as SetlistResponseBody;
    expect(setlist.version).toBe(2);
    expect(setlist.items.map((item) => [item.title, item.artistId])).toEqual([
      ["First song", null],
      ["Second song", fixture.secondArtistId],
    ]);

    const restored = await api("updateConcert", {
      resourceId: fixture.concertId,
      method: "PATCH",
      input: { artists: [{ artistId: fixture.artistId }, { artistId: fixture.secondArtistId }] },
    });
    expect(restored.status).toBe(200);
    const stale = await api("saveSetlist", {
      resourceId: fixture.concertId,
      method: "PUT",
      input: {
        version: 1,
        items: [
          { title: "First song", artistId: fixture.artistId, note: null },
          { title: "Second song", artistId: fixture.secondArtistId, note: null },
        ],
      },
    });
    expect(stale.status).toBe(409);
    const staleProblem = problemBody(stale.body);
    expect(staleProblem.code).toBe("stale_version");
    expect(staleProblem.current).toMatchObject({
      version: 2,
      items: [
        expect.objectContaining({ title: "First song", artistId: null }),
        expect.objectContaining({ title: "Second song", artistId: fixture.secondArtistId }),
      ],
    });
  });

  it("P-06/E-03/E-04/E-05: deletes only unblocked concerts and maps deleted concerts to not_found", async () => {
    fixture.insertSetlist([
      { title: "One" },
      { title: "Two" },
      { title: "Three" },
    ]);
    fixture.insertApplication();
    fixture.insertApplication();

    const blocked = await api("deleteConcert", { resourceId: fixture.concertId, method: "DELETE" });
    expect(blocked.status).toBe(409);
    const blockedProblem = problemBody(blocked.body);
    expect(blockedProblem.code).toBe("in_use");
    expect(blockedProblem.blockers).toEqual({ ticketApplications: 2, setlistItems: 3, attendances: 0, merchItems: 0, merchLists: 0 });
    expect(countRows("catalog_concerts", "id = ?", [fixture.concertId])).toBe(1);
    expect(countRows("catalog_setlist_items", "concert_id = ?", [fixture.concertId])).toBe(3);

    fixture.sqlite.prepare("DELETE FROM ticket_ticket_applications WHERE concert_id = ?").run(fixture.concertId);
    fixture.sqlite.prepare("DELETE FROM catalog_setlist_items WHERE concert_id = ?").run(fixture.concertId);
    const deleted = await api("deleteConcert", { resourceId: fixture.concertId, method: "DELETE" });
    expect(deleted.status).toBe(204);
    expect(countRows("catalog_concerts", "id = ?", [fixture.concertId])).toBe(0);
    expect(countRows("catalog_concert_artists", "concert_id = ?", [fixture.concertId])).toBe(0);
    expect(countRows("catalog_setlists", "concert_id = ?", [fixture.concertId])).toBe(0);
    expect(countRows("catalog_venues", "id = ?", [fixture.venueId])).toBe(1);
    expect(countRows("catalog_artists", "id = ?", [fixture.artistId])).toBe(1);

    const deletedAgain = await api("deleteConcert", { resourceId: fixture.concertId, method: "DELETE" });
    expect(deletedAgain.status).toBe(404);
    expect(problemBody(deletedAgain.body).code).toBe("not_found");
    for (const missing of [
      await api("concert", { resourceId: fixture.concertId }),
      await api("updateConcert", { resourceId: fixture.concertId, method: "PATCH", input: { title: "Missing" } }),
      await api("setlist", { resourceId: fixture.concertId }),
      await api("saveSetlist", { resourceId: fixture.concertId, method: "PUT", input: { version: 0, items: [] } }),
    ]) {
      expect(missing.status).toBe(404);
      expect(problemBody(missing.body).code).toBe("not_found");
    }
  });

  it("P-07/P-08/E-06/E-07: wires master writes, blocks used masters, and keeps duplicate names unchanged", async () => {
    const unusedVenueId = fixture.id();
    const createdVenue = await api("createVenue", {
      input: { id: unusedVenueId, name: "  Unused Hall  ", nearestStation: " ", memo: " " },
    });
    expect(createdVenue.status).toBe(201);
    expect(createdVenue.body).toMatchObject({ id: unusedVenueId, name: "Unused Hall", nearestStation: null, memo: null, inUse: false });
    const patchedVenue = await api("updateVenue", {
      resourceId: unusedVenueId,
      method: "PATCH",
      input: { name: "Renamed Hall", nearestStation: "Ikebukuro", memo: "venue memo" },
    });
    expect(patchedVenue.status).toBe(200);
    expect(patchedVenue.body).toMatchObject({ name: "Renamed Hall", nearestStation: "Ikebukuro", memo: "venue memo" });
    expect((await api("deleteVenue", { resourceId: unusedVenueId, method: "DELETE" })).status).toBe(204);
    expect((await api("deleteVenue", { resourceId: unusedVenueId, method: "DELETE" })).status).toBe(404);

    const unusedArtistId = fixture.id();
    const createdArtist = await api("createArtist", { input: { id: unusedArtistId, name: "Unused Act" } });
    expect(createdArtist.status).toBe(201);
    expect(createdArtist.body).toMatchObject({ id: unusedArtistId, name: "Unused Act", inUse: false });
    expect((await api("deleteArtist", { resourceId: unusedArtistId, method: "DELETE" })).status).toBe(204);
    expect((await api("deleteArtist", { resourceId: unusedArtistId, method: "DELETE" })).status).toBe(404);

    const usedVenue = await api("deleteVenue", { resourceId: fixture.venueId, method: "DELETE" });
    expect(usedVenue.status).toBe(409);
    expect(problemBody(usedVenue.body).code).toBe("in_use");
    expect(problemBody(usedVenue.body).blockers).toBeUndefined();
    const usedArtist = await api("deleteArtist", { resourceId: fixture.artistId, method: "DELETE" });
    expect(usedArtist.status).toBe(409);
    expect(problemBody(usedArtist.body).code).toBe("in_use");
    expect(problemBody(usedArtist.body).blockers).toBeUndefined();
    const venues = await api("venues");
    const artists = await api("artists");
    expect(venues.body).toEqual(expect.arrayContaining([expect.objectContaining({ id: fixture.venueId, inUse: true })]));
    expect(artists.body).toEqual(expect.arrayContaining([expect.objectContaining({ id: fixture.artistId, inUse: true })]));

    const duplicate = await api("updateArtist", {
      resourceId: fixture.secondArtistId,
      method: "PATCH",
      input: { name: "first　act" },
    });
    expect(duplicate.status).toBe(409);
    expect(problemBody(duplicate.body).code).toBe("already_exists");
    expect(problemBody(duplicate.body).existingId).toBe(fixture.artistId);
    const unchangedArtist = (artists.body as { id: string; name: string }[]).find((artist) => artist.id === fixture.secondArtistId);
    expect(unchangedArtist?.name).toBe("Second Act");

    const renamed = await api("updateArtist", {
      resourceId: fixture.artistId,
      method: "PATCH",
      input: { name: "Renamed Act", color: "#2E7D32" },
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({ id: fixture.artistId, name: "Renamed Act", color: "#2E7D32" });
    const concert = objectBody((await api("concert", { resourceId: fixture.concertId })).body) as unknown as ConcertDetail;
    expect(concert.artists[0]).toMatchObject({ id: fixture.artistId, name: "Renamed Act", color: "#2E7D32" });

    const tourId = insertTour();
    const patchedTour = await api("updateTour", {
      resourceId: tourId,
      method: "PATCH",
      input: { name: "Renamed Tour", merchSalesInfo: " 18:00から ", officialUrl: " https://example.test/tour " },
    });
    expect(patchedTour.status).toBe(200);
    expect(patchedTour.body).toMatchObject({
      id: tourId,
      name: "Renamed Tour",
      merchSalesInfo: "18:00から",
      officialUrl: "https://example.test/tour",
    });
    const tours = await api("tours");
    expect(tours.body).toEqual(expect.arrayContaining([expect.objectContaining({ id: tourId, name: "Renamed Tour" })]));
  });

  it("E-01: rejects unauthenticated, non-member, and other-group resource access on catalog routes", async () => {
    const tourId = insertTour();
    const unauthenticated = [
      await api("artists", { as: null }),
      await api("venues", { as: null }),
      await api("tours", { as: null }),
      await api("concerts", { as: null }),
      await api("concert", { as: null, resourceId: fixture.concertId }),
      await api("setlist", { as: null, resourceId: fixture.concertId }),
      await api("createArtist", { as: null, input: { id: fixture.id(), name: "Nope" } }),
    ];
    for (const response of unauthenticated) {
      expect(response.status).toBe(401);
      expect(problemBody(response.body).code).toBe("unauthenticated");
    }

    fixture.sqlite.prepare("INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, 'X', 'x@example.invalid', 0, ?, ?)")
      .run("auth-x", start, start);
    fixture.sqlite.prepare("INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)")
      .run("session-x", "auth-x", "token-x", start + 60_000, start, start);
    for (const response of [
      await api("artists", { as: "x" }),
      await api("createArtist", { as: "x", input: { id: fixture.id(), name: "Nope" } }),
      await api("createArtist", { as: "x", input: { id: fixture.id(), name: 42 } }),
    ]) {
      expect(response.status).toBe(403);
      expect(problemBody(response.body).code).toBe("not_registered");
    }

    const nonMemberRequests = [
      await api("artists", { as: "c" }),
      await api("venues", { as: "c" }),
      await api("tours", { as: "c" }),
      await api("concerts", { as: "c" }),
      await api("concert", { as: "c", resourceId: fixture.concertId }),
      await api("setlist", { as: "c", resourceId: fixture.concertId }),
      await api("createArtist", { as: "c", input: { id: fixture.id(), name: "Nope" } }),
      await api("updateVenue", { as: "c", resourceId: fixture.venueId, method: "PATCH", input: { name: "Nope" } }),
      await api("updateTour", { as: "c", resourceId: tourId, method: "PATCH", input: { name: "Nope" } }),
      await api("deleteArtist", { as: "c", resourceId: fixture.artistId, method: "DELETE" }),
      await api("deleteVenue", { as: "c", resourceId: fixture.venueId, method: "DELETE" }),
      await api("updateConcert", { as: "c", resourceId: fixture.concertId, method: "PATCH", input: { title: "Nope" } }),
      await api("updateConcert", { as: "c", resourceId: fixture.concertId, method: "PATCH", input: { date: "2027-02-30" } }),
      await api("concerts", { as: "c", query: "?when=all" }),
      await api("deleteConcert", { as: "c", resourceId: fixture.concertId, method: "DELETE" }),
      await api("deleteConcert", { as: "c", resourceId: fixture.concertId, method: "DELETE", input: { unexpected: true } }),
      await api("clearChangeNotice", {
        as: "c",
        resourceId: fixture.concertId,
        method: "DELETE",
        query: `?seenAt=${encodeURIComponent("2027-01-01T09:00:00.000+09:00")}`,
      }),
      await api("saveSetlist", { as: "c", resourceId: fixture.concertId, method: "PUT", input: { version: 0, items: [] } }),
    ];
    for (const response of nonMemberRequests) {
      expect(response.status).toBe(404);
      expect(problemBody(response.body).code).toBe("not_found");
    }

    const otherGroupResources = [
      await api("concert", { as: "c", id: fixture.otherGroupId, resourceId: fixture.concertId }),
      await api("setlist", { as: "c", id: fixture.otherGroupId, resourceId: fixture.concertId }),
      await api("updateArtist", { as: "c", id: fixture.otherGroupId, resourceId: fixture.artistId, method: "PATCH", input: { name: "Nope" } }),
      await api("deleteArtist", { as: "c", id: fixture.otherGroupId, resourceId: fixture.artistId, method: "DELETE" }),
      await api("updateVenue", { as: "c", id: fixture.otherGroupId, resourceId: fixture.venueId, method: "PATCH", input: { name: "Nope" } }),
      await api("deleteVenue", { as: "c", id: fixture.otherGroupId, resourceId: fixture.venueId, method: "DELETE" }),
      await api("updateTour", { as: "c", id: fixture.otherGroupId, resourceId: tourId, method: "PATCH", input: { name: "Nope" } }),
      await api("updateConcert", { as: "c", id: fixture.otherGroupId, resourceId: fixture.concertId, method: "PATCH", input: { title: "Nope" } }),
      await api("deleteConcert", { as: "c", id: fixture.otherGroupId, resourceId: fixture.concertId, method: "DELETE" }),
      await api("saveSetlist", {
        as: "c",
        id: fixture.otherGroupId,
        resourceId: fixture.concertId,
        method: "PUT",
        input: { version: 0, items: [] },
      }),
    ];
    for (const response of otherGroupResources) {
      expect(response.status).toBe(404);
      expect(problemBody(response.body).code).toBe("not_found");
    }
    expect(countInGroup("catalog_concerts")).toBe(1);
    expect(countInGroup("catalog_artists")).toBe(2);
    expect(countInGroup("catalog_venues")).toBe(2);
  });

  it("checks user state and group state before catalog input validation", async () => {
    fixture.sqlite.prepare("UPDATE groups_users SET status = 'withdrawing' WHERE id = ?").run(fixture.users.a.user);
    const closingUser = await api("createArtist", { input: { id: fixture.id(), name: 42 } });
    expect(closingUser.status).toBe(403);
    expect(problemBody(closingUser.body).code).toBe("account_closing");

    fixture.sqlite.prepare("UPDATE groups_users SET status = 'active' WHERE id = ?").run(fixture.users.a.user);
    fixture.sqlite.prepare("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?").run(fixture.groupId);
    const closingGroup = await api("updateConcert", {
      as: "b",
      resourceId: fixture.concertId,
      method: "PATCH",
      input: { date: "2027-02-30" },
    });
    expect(closingGroup.status).toBe(409);
    expect(problemBody(closingGroup.body).code).toBe("group_closing");
  });

  it("E-02/E-11: returns row paths for incomplete confirms and hides drafts from other members", async () => {
    const beforeTours = countInGroup("catalog_tours");
    const beforeVenues = countInGroup("catalog_venues");
    const beforeArtists = countInGroup("catalog_artists");
    const beforeConcerts = countInGroup("catalog_concerts");
    const incompleteDraftId = fixture.id();
    const incomplete = await api("createConcertDraft", {
      input: {
        id: incompleteDraftId,
        tour: null,
        concerts: [{
          title: null,
          date: null,
          doorsOpenAt: null,
          startsAt: null,
          officialUrl: null,
          venue: null,
          artists: [],
        }],
      },
    });
    expect(incomplete.status).toBe(201);
    const rejected = await api("confirmConcertDraft", {
      resourceId: incompleteDraftId,
      input: { concertIds: [fixture.id()] },
    });
    expect(rejected.status).toBe(422);
    expectCleanInvalidInput(rejected.body);
    expect((problemBody(rejected.body).errors ?? [])).toEqual(expect.arrayContaining([
      { path: "concerts.0.venue", code: "required" },
      { path: "concerts.0.date", code: "required" },
      { path: "concerts.0.title", code: "required" },
    ]));
    expect(countInGroup("catalog_tours")).toBe(beforeTours);
    expect(countInGroup("catalog_venues")).toBe(beforeVenues);
    expect(countInGroup("catalog_artists")).toBe(beforeArtists);
    expect(countInGroup("catalog_concerts")).toBe(beforeConcerts);

    const draftId = fixture.id();
    const created = await api("createConcertDraft", {
      input: { id: draftId, tour: null, concerts: [validConcert()] },
    });
    expect(created.status).toBe(201);
    for (const response of [
      await api("updateConcertDraft", { as: "b", resourceId: draftId, method: "PATCH", input: { concerts: [validConcert("2027-02-11", "Changed")] } }),
      await api("deleteConcertDraft", { as: "b", resourceId: draftId, method: "DELETE" }),
      await api("confirmConcertDraft", { as: "b", resourceId: draftId, input: { concertIds: [fixture.id()] } }),
    ]) {
      expect(response.status).toBe(404);
      expect(problemBody(response.body).code).toBe("not_found");
    }
    const draftsForOther = await api("listConcertDrafts", { as: "b" });
    expect(draftsForOther.body).toEqual([]);
    expect(countRows("catalog_drafts", "id = ?", [draftId])).toBe(1);
  });

  it("rejects reversed times when confirming a draft but keeps the reversed draft saveable", async () => {
    const reversedDraftId = fixture.id();
    const reversed = await api("createConcertDraft", {
      input: {
        id: reversedDraftId,
        tour: null,
        concerts: [{ ...validConcert(), doorsOpenAt: "19:00", startsAt: "18:00" }],
      },
    });
    expect(reversed.status).toBe(201);
    const beforeConcerts = countInGroup("catalog_concerts");

    const rejected = await api("confirmConcertDraft", {
      resourceId: reversedDraftId,
      input: { concertIds: [fixture.id()] },
    });
    expect(rejected.status).toBe(422);
    expectCleanInvalidInput(rejected.body);
    expect(problemBody(rejected.body).errors).toEqual([{ path: "concerts.0.doorsOpenAt", code: "invalid" }]);
    expect(countInGroup("catalog_concerts")).toBe(beforeConcerts);
    expect(countRows("catalog_drafts", "id = ?", [reversedDraftId])).toBe(1);

    const allowedTimes: { doorsOpenAt: string | null; startsAt: string | null }[] = [
      { doorsOpenAt: "18:00", startsAt: "18:00" },
      { doorsOpenAt: "17:30", startsAt: null },
      { doorsOpenAt: null, startsAt: null },
    ];
    for (const times of allowedTimes) {
      const draftId = fixture.id();
      const created = await api("createConcertDraft", {
        input: { id: draftId, tour: null, concerts: [{ ...validConcert(), ...times }] },
      });
      expect(created.status).toBe(201);
      const confirmed = await api("confirmConcertDraft", { resourceId: draftId, input: { concertIds: [fixture.id()] } });
      expect(confirmed.status).toBe(201);
    }
  });

  it("rejects reversed times through the concert PATCH API, including a merged partial patch", async () => {
    for (const input of [
      { doorsOpenAt: "19:00", startsAt: "18:00" },
      { doorsOpenAt: "18:30" },
      { startsAt: "17:00" },
    ]) {
      const response = await api("updateConcert", { resourceId: fixture.concertId, method: "PATCH", input });
      expect(response.status).toBe(422);
      expectCleanInvalidInput(response.body);
      expect(problemBody(response.body).errors).toEqual([{ path: "doorsOpenAt", code: "invalid" }]);
    }
    const detail = await api("concert", { resourceId: fixture.concertId });
    expect(detail.body).toMatchObject({ doorsOpenAt: "17:30", startsAt: "18:00" });
  });

  it("CE-13: Zod rejects unknown keys and wrong types without exposing issue names or exception messages", async () => {
    const tourId = insertTour();
    const validDraftConcert = validConcert();
    const cases: {
      operation: Parameters<typeof groupRequest>[0];
      input?: unknown;
      method?: Method;
      resourceId?: string;
      query?: string;
    }[] = [
      { operation: "createConcertDraft", input: { id: fixture.id(), tour: null, concerts: [validDraftConcert], unknown: true } },
      { operation: "createConcertDraft", input: { id: fixture.id(), title: "Legacy", concerts: [validDraftConcert] } },
      {
        operation: "createConcertDraft",
        input: {
          id: fixture.id(),
          tour: null,
          concerts: [{ ...validDraftConcert, venue: { venueId: fixture.venueId, name: "Both" } }],
        },
      },
      {
        operation: "createConcertDraft",
        input: {
          id: fixture.id(),
          tour: null,
          concerts: [{ ...validDraftConcert, artists: [{ artistId: fixture.artistId, name: "Both" }] }],
        },
      },
      {
        operation: "createConcertDraft",
        input: {
          id: fixture.id(),
          tour: { tourId: fixture.id(), name: "Both" },
          concerts: [validDraftConcert],
        },
      },
      { operation: "createConcertDraft", input: { id: fixture.id(), tour: null, concerts: {} } },
      { operation: "createArtist", input: { id: fixture.id(), name: 42 } },
      { operation: "updateArtist", resourceId: fixture.artistId, method: "PATCH", input: { color: "#000000" } },
      { operation: "saveSetlist", resourceId: fixture.concertId, method: "PUT", input: { version: 0, items: {} } },
      { operation: "saveSetlist", resourceId: fixture.concertId, method: "PUT", input: { version: 1.5, items: [] } },
      { operation: "saveSetlist", resourceId: fixture.concertId, method: "PUT", input: { version: -1, items: [] } },
      { operation: "updateConcert", resourceId: fixture.concertId, method: "PATCH", input: { date: "2027-02-30" } },
      { operation: "updateConcert", resourceId: fixture.concertId, method: "PATCH", input: { startsAt: "24:00" } },
      { operation: "updateConcert", resourceId: fixture.concertId, method: "PATCH", input: { officialUrl: "ftp://example.test/x" } },
      { operation: "createArtist", input: { id: "not-a-uuid", name: "Act" } },
      { operation: "concerts", query: "?when=all" },
      { operation: "concerts", query: "?year=20aa" },
      { operation: "clearChangeNotice", resourceId: fixture.concertId, method: "DELETE", query: "?seenAt=not-a-time" },
      { operation: "updateVenue", resourceId: fixture.venueId, method: "PATCH", input: { unknown: true } },
      { operation: "updateTour", resourceId: tourId, method: "PATCH", input: { unknown: true } },
      {
        operation: "saveSetlist",
        resourceId: fixture.concertId,
        method: "PUT",
        input: { version: 0, items: [{ title: "Song", artistId: null, note: null, unknown: true }] },
      },
    ];

    const before = {
      drafts: countRows("catalog_drafts"),
      artists: countRows("catalog_artists"),
      venues: countRows("catalog_venues"),
      tours: countRows("catalog_tours"),
      concerts: countRows("catalog_concerts"),
      setlists: countRows("catalog_setlists"),
      setlistItems: countRows("catalog_setlist_items"),
    };
    for (const testCase of cases) {
      const response = await api(testCase.operation, {
        resourceId: testCase.resourceId,
        method: testCase.method,
        input: testCase.input,
        query: testCase.query,
      });
      expect(response.status, `${testCase.operation}: ${JSON.stringify(testCase.input ?? testCase.query)}`).toBe(422);
      expectCleanInvalidInput(response.body);
    }
    const badConcertDate = await api("updateConcert", {
      resourceId: fixture.concertId,
      method: "PATCH",
      input: { date: "2027-02-30" },
    });
    expect((problemBody(badConcertDate.body).errors ?? [])[0]).toMatchObject({ path: "date" });
    const missingVenueName = await api("createConcertDraft", {
      input: {
        id: fixture.id(),
        tour: null,
        concerts: [{ ...validDraftConcert, venue: { nearestStation: "Shibuya" } }],
      },
    });
    expect(missingVenueName.status).toBe(422);
    expect(problemBody(missingVenueName.body).errors ?? []).toEqual([
      { path: "concerts.0.venue.name", code: "required" },
    ]);
    expect(countRows("catalog_drafts")).toBe(before.drafts);
    expect(countRows("catalog_artists")).toBe(before.artists);
    expect(countRows("catalog_venues")).toBe(before.venues);
    expect(countRows("catalog_tours")).toBe(before.tours);
    expect(countRows("catalog_concerts")).toBe(before.concerts);
    expect(countRows("catalog_setlists")).toBe(before.setlists);
    expect(countRows("catalog_setlist_items")).toBe(before.setlistItems);
  });

  it("CE-13: rejects inconsistent confirm IDs for a new-tour draft without writing rows", async () => {
    const draftId = fixture.id();
    const concertIds = [fixture.id(), fixture.id()];
    const created = await api("createConcertDraft", {
      input: {
        id: draftId,
        tour: { name: "Confirm Tour", merchSalesInfo: null, officialUrl: null },
        concerts: [validConcert("2027-03-01", null), validConcert("2027-03-02", null)],
      },
    });
    expect(created.status).toBe(201);
    const beforeTours = countInGroup("catalog_tours");
    const beforeConcerts = countInGroup("catalog_concerts");
    for (const input of [
      { concertIds },
      { tourId: fixture.id(), concertIds: [concertIds[0]] },
      { tourId: "not-a-uuid", concertIds },
    ]) {
      const response = await api("confirmConcertDraft", { resourceId: draftId, input });
      expect(response.status).toBe(422);
      expectCleanInvalidInput(response.body);
    }
    expect(countInGroup("catalog_tours")).toBe(beforeTours);
    expect(countInGroup("catalog_concerts")).toBe(beforeConcerts);
    expect(countRows("catalog_drafts", "id = ?", [draftId])).toBe(1);
  });
});

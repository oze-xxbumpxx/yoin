import { describe, expect, it, vi } from "vitest";
import { createAccountActions, createRegistrationApi, inviteNextStep } from "../../src/app/registration";
import type { ConcertDraftPayload } from "../../src/app/registration";
import { createSessionStore } from "../../src/app/session";

const origin = "https://yoin.example";
const firstToken = "a".repeat(64);
const secondToken = "b".repeat(64);
const user = { userId: "member-id", displayName: "Member", personalGroupId: "personal-id", canIssueRecoveryLinks: false };
const invite = { groupName: "Band", usable: true, registered: false, member: false };
const singleDraftPayload = (): ConcertDraftPayload => ({
  tour: null,
  concerts: [{ title: "Draft Live", date: "2027-01-10", doorsOpenAt: null, startsAt: null, officialUrl: null, venue: null, artists: [] }],
});

describe("registration API", () => {
  it("verifies setup and submits the details without resending the passphrase", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ownerExists: false }))
      .mockResolvedValueOnce(Response.json({ userId: "owner-id", groupId: "group-id" }))
      .mockResolvedValueOnce(Response.json({ ownerExists: true }));
    const api = createRegistrationApi(origin, fetcher);
    const details = { groupId: "group-id", groupName: "Band", displayName: "Owner" };

    await expect(api.verifySetup("initial phrase")).resolves.toEqual({ ownerExists: false });
    await expect(api.completeSetup(details)).resolves.toEqual({ userId: "owner-id", groupId: "group-id" });
    await expect(api.verifySetup("initial phrase")).resolves.toEqual({ ownerExists: true });
    const [[verify, options], [complete]] = fetcher.mock.calls;
    expect(verify).toMatchObject({ url: origin + "/api/setup/verify", method: "POST" });
    expect(options).toMatchObject({ mode: "same-origin", credentials: "same-origin", redirect: "error", cache: "no-store" });
    expect(await (verify as Request).json()).toEqual({ passphrase: "initial phrase" });
    expect(complete).toMatchObject({ url: origin + "/api/setup/complete", method: "POST" });
    expect(await (complete as Request).json()).toEqual(details);
  });

  it("preserves the API error code and handles a non-JSON service error", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ code: "too_many_attempts" }, { status: 429 }))
      .mockResolvedValueOnce(new Response("temporarily unavailable", { status: 503 }));
    const api = createRegistrationApi(origin, fetcher);
    await expect(api.verifySetup("wrong")).rejects.toMatchObject({ status: 429, code: "too_many_attempts" });
    await expect(api.readInvite(firstToken)).rejects.toMatchObject({ status: 503, code: "request_failed" });
  });

  it("keeps invite lookup, acceptance, and explicit restart separate", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(invite))
      .mockResolvedValueOnce(Response.json({ groupId: "band" }))
      .mockResolvedValueOnce(Response.json({ groupId: "band" }))
      .mockResolvedValueOnce(Response.json({ registered: false }));
    const api = createRegistrationApi(origin, fetcher);

    await expect(api.readInvite("")).rejects.toMatchObject({ status: 409, code: "invite_unusable" });
    await expect(api.readInvite("..")).rejects.toMatchObject({ status: 409, code: "invite_unusable" });
    expect(fetcher).not.toHaveBeenCalled();
    await expect(api.readInvite(firstToken)).resolves.toEqual(invite);
    await expect(api.acceptInvite(firstToken, "First Member")).resolves.toEqual({ groupId: "band" });
    await expect(api.acceptInvite(firstToken)).resolves.toEqual({ groupId: "band" });
    await expect(api.restartInvite(secondToken)).resolves.toEqual({ registered: false });

    const requests = fetcher.mock.calls.map(([request]) => request as Request);
    expect(requests.map(({ url, method }) => [url, method])).toEqual([
      [origin + "/api/invites/" + firstToken, "GET"],
      [origin + "/api/invites/" + firstToken + "/accept", "POST"],
      [origin + "/api/invites/" + firstToken + "/accept", "POST"],
      [origin + "/api/invites/" + secondToken + "/restart", "POST"],
    ]);
    expect(await requests[1].json()).toEqual({ displayName: "First Member" });
    expect(await requests[2].json()).toEqual({});
    expect(requests[3].body).toBeNull();
  });

  it("distinguishes a missing session from a provisional account when choosing the next invite step", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ code: "unauthenticated" }, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ code: "not_registered" }, { status: 403 }))
      .mockResolvedValueOnce(Response.json(user));
    const api = createRegistrationApi(origin, fetcher);
    const anonymous = await api.readAccount();
    const provisional = await api.readAccount();
    const registered = await api.readAccount();
    expect(inviteNextStep(invite, anonymous)).toBe("login");
    expect(inviteNextStep(invite, provisional)).toBe("enter_name");
    expect(inviteNextStep({ ...invite, registered: true }, registered)).toBe("accept");
    expect(inviteNextStep({ ...invite, usable: false }, provisional)).toBe("unusable");
    expect(inviteNextStep({ ...invite, registered: true, member: true, usable: false }, registered)).toBe("open_group");
  });

  it("TC-01 saves ticket distributions with the planned PUT URL and body", async () => {
    const application = { id: "application", distributions: [], updatedAt: "2027-01-01T09:00:00.000+09:00" };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(application));
    const api = createRegistrationApi(origin, fetcher);
    const input = {
      updatedAt: "2027-01-01T09:00:00.000+09:00",
      items: [{ seq: 1, userId: "member-id", guestName: null, distributed: true }],
    };

    await expect(api.saveTicketDistributions("group id", "application id", input)).resolves.toEqual(application);
    const [request] = fetcher.mock.calls.map(([value]) => value as Request);
    expect(request).toMatchObject({
      url: origin + "/api/groups/group%20id/ticket-applications/application%20id/distributions",
      method: "PUT",
    });
    expect(await request.json()).toEqual(input);
  });
});


describe("catalog API client", () => {
  it("uses the planned methods, URLs, bodies, and encoded seenAt for the new catalog calls", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const request = input as Request;
      return request.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json({});
    });
    const api = createRegistrationApi(origin, fetcher);
    const setlistItems = [{ title: "Song", note: null, artistId: null }];

    await api.createArtist("group", { id: "artist", name: "Act" });
    await api.updateArtist("group", "artist", { name: "Act 2", color: "#1565C0" });
    await api.deleteArtist("group", "artist");
    await api.createVenue("group", { id: "venue", name: "Hall", nearestStation: null, memo: null });
    await api.updateVenue("group", "venue", { nearestStation: "Station", memo: null });
    await api.deleteVenue("group", "venue");
    await api.tours("group");
    await api.updateTour("group", "tour", { merchSalesInfo: "17:00", officialUrl: null });
    await api.updateConcert("group", "concert", { title: "Edited", doorsOpenAt: null, artists: [{ artistId: "artist" }] });
    await api.deleteConcert("group", "concert");
    await api.clearChangeNotice("group", "concert", "2027-01-10T20:00:00+09:00");
    await api.setlist("group", "concert");
    await api.saveSetlist("group", "concert", { version: 2, items: setlistItems });
    await api.confirmConcertDraft("group", "draft", { tourId: "tour", concertIds: ["concert"] }, singleDraftPayload());

    const requests = fetcher.mock.calls.map(([request]) => request as Request);
    expect(requests.map(({ url, method }) => [url, method])).toEqual([
      [origin + "/api/groups/group/artists", "POST"],
      [origin + "/api/groups/group/artists/artist", "PATCH"],
      [origin + "/api/groups/group/artists/artist", "DELETE"],
      [origin + "/api/groups/group/venues", "POST"],
      [origin + "/api/groups/group/venues/venue", "PATCH"],
      [origin + "/api/groups/group/venues/venue", "DELETE"],
      [origin + "/api/groups/group/tours", "GET"],
      [origin + "/api/groups/group/tours/tour", "PATCH"],
      [origin + "/api/groups/group/concerts/concert", "PATCH"],
      [origin + "/api/groups/group/concerts/concert", "DELETE"],
      [origin + "/api/groups/group/concerts/concert/change-notice?seenAt=2027-01-10T20%3A00%3A00%2B09%3A00", "DELETE"],
      [origin + "/api/groups/group/concerts/concert/setlist", "GET"],
      [origin + "/api/groups/group/concerts/concert/setlist", "PUT"],
      [origin + "/api/groups/group/concert-drafts/draft/confirm", "POST"],
    ]);
    expect(await requests[0].json()).toEqual({ id: "artist", name: "Act" });
    expect(await requests[1].json()).toEqual({ name: "Act 2", color: "#1565C0" });
    expect(await requests[3].json()).toEqual({ id: "venue", name: "Hall", nearestStation: null, memo: null });
    expect(await requests[4].json()).toEqual({ nearestStation: "Station", memo: null });
    expect(await requests[7].json()).toEqual({ merchSalesInfo: "17:00", officialUrl: null });
    expect(await requests[8].json()).toEqual({ title: "Edited", doorsOpenAt: null, artists: [{ artistId: "artist" }] });
    expect(await requests[12].json()).toEqual({ version: 2, items: setlistItems });
    expect(await requests[13].json()).toEqual({ tourId: "tour", concertIds: ["concert"] });
    expect(requests[2].body).toBeNull();
    expect(requests[10].body).toBeNull();
  });

  it("keeps blockers, current, and existingId from problem responses readable", async () => {
    const item = { id: "item", position: 1, title: "Song", artistId: null, note: null };
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ code: "in_use", blockers: { ticketApplications: 2, setlistItems: 3 } }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ code: "in_use", blockers: { ticketApplications: 2, setlistItems: 3, attendances: 4, merchItems: 5, merchLists: 6 } }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ code: "stale_version", current: { version: 4, items: [item] } }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ code: "already_exists", existingId: "existing-artist" }, { status: 409 }));
    const api = createRegistrationApi(origin, fetcher);

    await expect(api.deleteConcert("group", "concert")).rejects.toMatchObject({
      code: "in_use", blockers: { ticketApplications: 2, setlistItems: 3, attendances: 0, merchItems: 0, merchLists: 0 },
    });
    await expect(api.deleteConcert("group", "concert")).rejects.toMatchObject({
      code: "in_use", blockers: { ticketApplications: 2, setlistItems: 3, attendances: 4, merchItems: 5, merchLists: 6 },
    });
    await expect(api.saveSetlist("group", "concert", { version: 2, items: [] })).rejects.toMatchObject({
      code: "stale_version", current: { version: 4, items: [item] },
    });
    await expect(api.createArtist("group", { id: "artist", name: "Act" })).rejects.toMatchObject({
      code: "already_exists", existingId: "existing-artist",
    });
  });

  it("fills list and detail fields that the pre-catalog backend does not return yet", async () => {
    const concert = {
      id: "concert", title: "Live", date: "2027-01-10", doorsOpenAt: null, startsAt: null, officialUrl: null,
      venue: { id: "venue", name: "Hall", nearestStation: null, memo: null }, artists: [], tour: null,
    };
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json([concert]))
      .mockResolvedValueOnce(Response.json(concert))
      .mockResolvedValueOnce(Response.json({ ...concert, blockers: { ticketApplications: 1, setlistItems: 2 } }));
    const api = createRegistrationApi(origin, fetcher);

    await expect(api.concerts("group", "upcoming")).resolves.toEqual([{ ...concert, changed: null }]);
    await expect(api.concert("group", "concert")).resolves.toEqual({
      ...concert,
      setlistCount: 0,
      blockers: { ticketApplications: 0, setlistItems: 0, attendances: 0, merchItems: 0, merchLists: 0 },
      changed: null,
      changedAt: null,
    });
    await expect(api.concert("group", "concert")).resolves.toMatchObject({
      blockers: { ticketApplications: 1, setlistItems: 2, attendances: 0, merchItems: 0, merchLists: 0 },
    });
  });

  it("sends drafts in the new shape first and falls back for the pre-catalog backend", async () => {
    const legacyDraft = {
      id: "draft", createdAt: "2027-01-01T00:00:00+09:00", title: "Draft Live", date: "2027-01-10",
      doorsOpenAt: null, startsAt: null, officialUrl: null, venue: null, artists: [],
    };
    const unknownKey = () => Response.json({ code: "invalid_input", errors: [{ path: "", code: "invalid" }] }, { status: 422 });
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json([legacyDraft]))
      .mockResolvedValueOnce(unknownKey())
      .mockResolvedValueOnce(Response.json(legacyDraft))
      .mockResolvedValueOnce(unknownKey())
      .mockResolvedValueOnce(Response.json(legacyDraft));
    const api = createRegistrationApi(origin, fetcher);
    const payload = singleDraftPayload();
    const legacyPayload = {
      title: "Draft Live", date: "2027-01-10", doorsOpenAt: null, startsAt: null, officialUrl: null, venue: null, artists: [],
    };

    await expect(api.concertDrafts("group")).resolves.toEqual([{ id: "draft", createdAt: legacyDraft.createdAt, ...payload }]);
    await api.createConcertDraft("group", { id: "draft", ...payload });
    await api.updateConcertDraft("group", "draft", payload);

    const [, createRequest, createRetryRequest, updateRequest, updateRetryRequest] = fetcher.mock.calls.map(([request]) => request as Request);
    expect(await createRequest.json()).toEqual({ id: "draft", ...payload });
    expect(await createRetryRequest.json()).toEqual({ id: "draft", ...legacyPayload });
    expect(await updateRequest.json()).toEqual(payload);
    expect(await updateRetryRequest.json()).toEqual(legacyPayload);
  });

  it("retries confirmation without tourId only for a legacy single-concert draft", async () => {
    const unknownKey = () => Response.json({ code: "invalid_input", errors: [{ path: "", code: "invalid" }] }, { status: 422 });
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(unknownKey())
      .mockResolvedValueOnce(Response.json({ concertIds: ["concert"] }))
      .mockResolvedValueOnce(unknownKey())
      .mockResolvedValueOnce(unknownKey())
      .mockResolvedValueOnce(Response.json({ code: "invalid_input", errors: [{ path: "concertIds", code: "invalid" }] }, { status: 422 }));
    const api = createRegistrationApi(origin, fetcher);
    const payload = singleDraftPayload();
    const tourPayload: ConcertDraftPayload = { ...payload, tour: { tourId: "existing-tour" } };
    const firstConcert = payload.concerts[0];
    if (firstConcert === undefined) throw new Error("test payload requires one concert");
    const multiPayload: ConcertDraftPayload = { ...payload, concerts: [firstConcert, { ...firstConcert, title: "Second Live" }] };

    await expect(api.confirmConcertDraft("group", "draft", { tourId: "tour", concertIds: ["concert"] }, payload))
      .resolves.toEqual({ concertIds: ["concert"] });
    await expect(api.confirmConcertDraft("group", "draft", { tourId: "tour", concertIds: ["concert"] }, tourPayload)).rejects.toMatchObject({
      status: 422, code: "invalid_input",
    });
    await expect(api.confirmConcertDraft("group", "draft", { tourId: "tour", concertIds: ["concert"] }, multiPayload)).rejects.toMatchObject({
      status: 422, code: "invalid_input",
    });
    await expect(api.confirmConcertDraft("group", "draft", { tourId: "tour", concertIds: [] }, payload)).rejects.toMatchObject({
      status: 422, code: "invalid_input",
    });

    const [firstRequest, retryRequest, tourRequest, multiRequest, fieldErrorRequest] = fetcher.mock.calls.map(([request]) => request as Request);
    expect(await firstRequest.json()).toEqual({ tourId: "tour", concertIds: ["concert"] });
    expect(await retryRequest.json()).toEqual({ concertIds: ["concert"] });
    expect(await tourRequest.json()).toEqual({ tourId: "tour", concertIds: ["concert"] });
    expect(await multiRequest.json()).toEqual({ tourId: "tour", concertIds: ["concert"] });
    expect(await fieldErrorRequest.json()).toEqual({ tourId: "tour", concertIds: [] });
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

});

describe("attendance API client", () => {
  it("uses the planned attendance URLs, methods, bodies, and query parameters", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const request = input as Request;
      return request.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json({});
    });
    const api = createRegistrationApi(origin, fetcher);
    const record = { seat: "A-1", comment: null, companions: [{ userId: "member" }, { name: "母" }] };

    await api.concertAttendances("group", "concert");
    await api.createAttendance("group", "concert", { id: "attendance" });
    await api.cancelAttendance("group", "attendance");
    await api.saveAttendanceRecord("group", "attendance", record);
    await api.deleteAttendanceRecord("group", "attendance");
    await api.myAttendances();
    await api.myAttendances({ when: "past", year: 2026, groupId: "group" });
    await api.attendanceYears();
    await api.myAttendance("attendance");
    await api.artistSummary();
    await api.companionNames();

    const requests = fetcher.mock.calls.map(([request]) => request as Request);
    expect(requests.map(({ url, method }) => [url, method])).toEqual([
      [origin + "/api/groups/group/concerts/concert/attendances", "GET"],
      [origin + "/api/groups/group/concerts/concert/attendances", "POST"],
      [origin + "/api/groups/group/attendances/attendance", "DELETE"],
      [origin + "/api/groups/group/attendances/attendance/record", "PUT"],
      [origin + "/api/groups/group/attendances/attendance/record", "DELETE"],
      [origin + "/api/me/attendances", "GET"],
      [origin + "/api/me/attendances?when=past&year=2026&groupId=group", "GET"],
      [origin + "/api/me/attendance-years", "GET"],
      [origin + "/api/me/attendances/attendance", "GET"],
      [origin + "/api/me/artist-summary", "GET"],
      [origin + "/api/me/companion-names", "GET"],
    ]);
    expect(await requests[1].json()).toEqual({ id: "attendance" });
    expect(await requests[3].json()).toEqual(record);
    expect(requests[2].body).toBeNull();
    expect(requests[4].body).toBeNull();
  });
});

describe("push subscription API client", () => {
  it("TC-02 sends DELETE to the encoded subscription URL with an empty body", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    const api = createRegistrationApi(origin, fetcher);

    await expect(api.removePushSubscription("device/1?")).resolves.toBeNull();

    const [request] = fetcher.mock.calls.map(([input]) => input as Request);
    expect(request).toMatchObject({
      url: origin + "/api/me/push-subscriptions/device%2F1%3F",
      method: "DELETE",
    });
    expect(request.body).toBeNull();
  });
});

describe("account actions", () => {
  it("starts a session after login and preserves it on failed sign-out until the server accepts sign-out", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ code: "maintenance" }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ success: true }));
    const api = createRegistrationApi(origin, fetcher);
    const signIn = vi.fn(async () => {});
    const readAccount = vi.fn(async () => ({ kind: "registered" as const, user }));
    const store = createSessionStore();
    const account = createAccountActions({ ...api, signIn, readAccount }, store);

    await expect(account.signIn()).resolves.toMatchObject({ kind: "registered" });
    const session = store.getSnapshot();
    expect(session?.queryKey(null)).toEqual(["user", "member-id", "group", null]);
    await expect(account.signOut()).rejects.toMatchObject({ status: 503, code: "maintenance" });
    expect(store.getSnapshot()).toBe(session);
    await account.signOut();
    expect(store.getSnapshot()).toBeNull();
    expect(session?.signal.aborted).toBe(true);
    expect(signIn).toHaveBeenCalledOnce();
    for (const [request] of fetcher.mock.calls) {
      expect(request).toMatchObject({ method: "POST", url: origin + "/api/auth/sign-out" });
    }
  });

  it("does not reopen a logged-out session with a stale account response", async () => {
    const lookup = Promise.withResolvers<{ kind: "registered"; user: typeof user }>();
    const store = createSessionStore();
    const account = createAccountActions({
      signIn: async () => {},
      signOut: async () => {},
      readAccount: () => lookup.promise,
    }, store);
    const pending = account.refresh();
    await account.signOut();
    lookup.resolve({ kind: "registered", user });
    await expect(pending).resolves.toBeNull();
    expect(store.getSnapshot()).toBeNull();
  });
});

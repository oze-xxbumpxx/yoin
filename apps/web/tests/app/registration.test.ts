import { describe, expect, it, vi } from "vitest";
import { createAccountActions, createRegistrationApi, inviteNextStep } from "../../src/app/registration";
import { createSessionStore } from "../../src/app/session";

const origin = "https://yoin.example";
const firstToken = "a".repeat(64);
const secondToken = "b".repeat(64);
const user = { userId: "member-id", displayName: "Member", personalGroupId: "personal-id", canIssueRecoveryLinks: false };
const invite = { groupName: "Band", usable: true, registered: false, member: false };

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

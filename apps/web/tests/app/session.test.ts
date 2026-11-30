import { isCancelledError } from "@tanstack/react-query";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { createSessionApi, sameOriginFetch } from "../../src/app/api";
import { createSessionStore } from "../../src/app/session";

const baseUrl = "https://api.example.test";
describe("W01 session isolation", () => {
  it.each(["request", "session"] as const)("falls back to the %s abort without AbortSignal.any", async (source) => {
    const any = Object.getOwnPropertyDescriptor(AbortSignal, "any")!;
    Object.defineProperty(AbortSignal, "any", { value: undefined });
    try {
      const sent = Promise.withResolvers<AbortSignal>();
      const reply = Promise.withResolvers<Response>();
      const fetcher = vi.fn<typeof fetch>(async (_input, init) => {
        if (!init?.signal) throw new Error("Missing signal");
        sent.resolve(init.signal);
        return reply.promise;
      });
      const session = new AbortController();
      const request = new AbortController();
      const fetchSameOrigin = sameOriginFetch(baseUrl, fetcher, session.signal);
      const successful = sameOriginFetch(baseUrl, async () => new Response(null, { status: 204 }), session.signal);
      await expect(successful(baseUrl)).resolves.toMatchObject({ status: 204 });
      const result = fetchSameOrigin(baseUrl, { signal: request.signal });
      const rejected = expect(result).rejects.toMatchObject({ name: "AbortError" });
      const merged = await sent.promise;
      (source === "request" ? request : session).abort();
      expect(merged.aborted).toBe(true);
      reply.resolve(new Response(null, { status: 204 }));
      await rejected;
      await expect(fetchSameOrigin(baseUrl, { signal: request.signal })).rejects.toMatchObject({ name: "AbortError" });
      session.abort();
      await expect(fetchSameOrigin(baseUrl)).rejects.toMatchObject({ name: "AbortError" });
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(AbortSignal, "any", any);
    }
  });
  it("aborts the old cookie-authenticated request and rejects a delayed response after the account changes", async () => {
    const oldRequest = Promise.withResolvers<AbortSignal>();
    const oldResponse = Promise.withResolvers<void>();
    const oldQueryResult = Promise.withResolvers<unknown>();
    const app = new Hono().get("/api/auth/get-session", async (c) => {
      if (c.req.header("Cookie") === "session=first-member") {
        oldRequest.resolve(c.req.raw.signal);
        await oldResponse.promise;
        return c.json({ user: { id: "first-member" } });
      }
      if (c.req.header("Cookie") === "session=second-member") {
        return c.json({ user: { id: "second-member" } });
      }
      return c.json(null);
    });
    let cookie = "session=first-member";
    const fakeFetch: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      expect(request.credentials).toBe("same-origin");
      expect(request.mode).toBe("same-origin");
      expect(request.headers.has("Authorization")).toBe(false);
      request.headers.set("Cookie", cookie);
      return app.request(request);
    };
    const store = createSessionStore();
    const first = store.startSession("first-member");
    const firstKey = first.queryKey("shared-group", "me");
    const secondKeyInFirstSession = first.queryKey("personal-group", "me");
    const firstApi = createSessionApi(baseUrl, first, fakeFetch);
    first.queryClient.setQueryData(firstKey, { id: "first-member-cached" });
    first.queryClient.setQueryData(secondKeyInFirstSession, { id: "first-member-personal" });
    expect(firstKey).toEqual(["user", "first-member", "group", "shared-group", "me"]);
    expect(secondKeyInFirstSession).not.toEqual(firstKey);

    const request = first.queryClient.fetchQuery({
      queryKey: firstKey,
      queryFn: async ({ signal }) => {
        try {
          const { data } = await firstApi.getSession({
            fetchOptions: { signal, headers: { authorization: "stale-authorization" } },
          });
          oldQueryResult.resolve(data);
          return data;
        } catch (error) {
          oldQueryResult.resolve(error);
          throw error;
        }
      },
    });
    const cancelled = request.catch((error: unknown) => error);
    const networkSignal = await oldRequest.promise;

    cookie = "session=second-member";
    const second = store.startSession("second-member");
    expect(networkSignal.aborted).toBe(true);
    expect(first.queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(second.queryClient).not.toBe(first.queryClient);
    expect(second.queryClient.getQueryCache().getAll()).toHaveLength(0);
    const secondKey = second.queryKey("shared-group", "me");
    expect(secondKey).toEqual(["user", "second-member", "group", "shared-group", "me"]);
    const secondApi = createSessionApi(baseUrl, second, fakeFetch);
    await expect(second.queryClient.fetchQuery({
      queryKey: secondKey,
      queryFn: async () => (await secondApi.getSession()).data,
    })).resolves.toEqual({ user: { id: "second-member" } });

    oldResponse.resolve();
    expect(isCancelledError(await cancelled)).toBe(true);
    await expect(oldQueryResult.promise).resolves.toMatchObject({ name: "AbortError" });
    expect(first.queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(second.queryClient.getQueryData(firstKey)).toBeUndefined();
    expect(second.queryClient.getQueryData(secondKey)).toEqual({ user: { id: "second-member" } });
    await expect(firstApi.getSession()).rejects.toMatchObject({ name: "AbortError" });
  });

  it("clears query and mutation caches and aborts untracked requests on logout", async () => {
    const store = createSessionStore();
    const session = store.startSession("member");
    const sent = Promise.withResolvers<AbortSignal>();
    const reply = Promise.withResolvers<Response>();
    const fetcher: typeof fetch = async (_input, init) => {
      if (!init?.signal) throw new Error("Missing session signal");
      expect(init).toMatchObject({ credentials: "same-origin", mode: "same-origin", redirect: "error", cache: "no-store" });
      sent.resolve(init.signal);
      return reply.promise;
    };
    const api = createSessionApi(baseUrl, session, fetcher);
    const mutation = session.queryClient.getMutationCache().build(session.queryClient, {
      mutationFn: () => api.signOut(),
    });
    session.queryClient.setQueryData(session.queryKey("group", "me"), { id: "member" });
    const rejected = expect(mutation.execute(null)).rejects.toMatchObject({ name: "AbortError" });
    const networkSignal = await sent.promise;

    store.stopSession();
    expect(networkSignal.aborted).toBe(true);
    expect(store.getSnapshot()).toBeNull();
    expect(session.queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(session.queryClient.getMutationCache().getAll()).toHaveLength(0);
    reply.resolve(Response.json({ ok: true }));
    await rejected;
  });

  it("does not send a request made with a stopped session", async () => {
    const store = createSessionStore();
    const session = store.startSession("member");
    const fetcher = vi.fn<typeof fetch>();
    const api = createSessionApi(baseUrl, session, fetcher);
    store.stopSession();
    expect(session.signal.aborted).toBe(true);
    await expect(api.getSession()).rejects.toMatchObject({ name: "AbortError" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([200, 401])("rejects a delayed response body with status %s after switching accounts", async (status) => {
    const store = createSessionStore();
    const session = store.startSession("first-member");
    const reading = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        reading.resolve();
        await finish.promise;
        controller.enqueue(new TextEncoder().encode(JSON.stringify({ user: { id: "first-member" } })));
        controller.close();
      },
    }, { highWaterMark: 0 });
    const client = createSessionApi(baseUrl, session, async () =>
      new Response(body, { status, headers: { "Content-Type": "application/json" } }));
    const rejected = expect(client.getSession()).rejects.toMatchObject({ name: "AbortError" });
    await reading.promise;
    store.startSession("second-member");
    finish.resolve();
    await rejected;
  });

  it("returns an empty cookie session or an HTTP error without credentials in the response data", async () => {
    const session = createSessionStore().startSession("member");
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(null))
      .mockResolvedValueOnce(Response.json({ code: "UNAUTHORIZED" }, { status: 401 }));
    const api = createSessionApi(baseUrl, session, fetcher);
    await expect(api.getSession()).resolves.toMatchObject({ data: null, error: null });
    await expect(api.getSession()).resolves.toMatchObject({ data: null, error: { status: 401 } });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("refuses cross-origin requests before sending anything", async () => {
    const session = createSessionStore().startSession("member");
    const fetcher = vi.fn<typeof fetch>();
    const api = createSessionApi(baseUrl, session, fetcher);
    await expect(api.$fetch("https://external.example/api/auth/get-session"))
      .rejects.toThrow("Invalid API request origin");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("starts separate contexts signed out and never shares their clients", () => {
    const safari = createSessionStore();
    const pwa = createSessionStore();
    const first = safari.startSession("member");
    expect(pwa.getSnapshot()).toBeNull();
    const second = pwa.startSession("member");
    safari.stopSession();
    expect(pwa.getSnapshot()).toBe(second);
    expect(second.queryClient).not.toBe(first.queryClient);
    expect(second.signal.aborted).toBe(false);
  });
});

import { createAuthClient } from "void/client";
import type { Session } from "./session";

function mergeSignals(session: AbortSignal, request: AbortSignal) {
  if (typeof AbortSignal.any === "function") return { signal: AbortSignal.any([session, request]) };
  if (session.aborted) return { signal: session };
  if (request.aborted) return { signal: request };
  const controller = new AbortController();
  const onSession = () => controller.abort(session.reason);
  const onRequest = () => controller.abort(request.reason);
  session.addEventListener("abort", onSession, { once: true });
  request.addEventListener("abort", onRequest, { once: true });
  return {
    signal: controller.signal,
    dispose() {
      session.removeEventListener("abort", onSession);
      request.removeEventListener("abort", onRequest);
    },
  };
}

export function sameOriginFetch(
  baseUrl: string,
  fetcher: typeof fetch = fetch,
  sessionSignal?: AbortSignal,
) {
  const base = new URL(baseUrl);
  if ((base.protocol !== "https:" && base.protocol !== "http:") || base.username || base.password) {
    throw new TypeError("Invalid API base URL");
  }
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (new URL(request.url).origin !== base.origin) {
      throw new TypeError("Invalid API request origin");
    }
    const { signal, dispose } = sessionSignal === undefined ? { signal: request.signal } : mergeSignals(sessionSignal, request.signal);
    try {
      signal.throwIfAborted();
      const headers = new Headers(request.headers);
      headers.delete("authorization");
      const response = await fetcher(request, {
        headers,
        signal,
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
      });
      signal.throwIfAborted();
      return response;
    } finally {
      dispose?.();
    }
  };
}

export function createSessionApi(baseUrl: string, session: Session, fetcher: typeof fetch = fetch) {
  const requireActiveSession = () => session.signal.throwIfAborted();
  return createAuthClient({
    baseURL: new URL(baseUrl).origin,
    basePath: "/api/auth",
    disableDefaultFetchPlugins: true,
    fetchOptions: {
      onSuccess: requireActiveSession,
      onError: requireActiveSession,
      customFetchImpl: sameOriginFetch(baseUrl, fetcher, session.signal),
    },
  });
}

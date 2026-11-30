import { createAuthClient } from "void/client";
import type { Session } from "./session";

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
    const signal = sessionSignal === undefined ? request.signal : AbortSignal.any([sessionSignal, request.signal]);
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

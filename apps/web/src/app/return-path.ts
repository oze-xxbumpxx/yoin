function isRootRelative(path: string) {
  return path.startsWith("/") && !/^\/(?:[\/\\]|%2f|%5c)/iu.test(path);
}

export function safeReturnPath(value: string | null, origin: string): string | null {
  if (value === null || !isRootRelative(value) || /[\\\x00-\x20\x7f]/u.test(value)) return null;
  const [pathname] = value.split(/[?#]/u, 1);
  if (pathname.includes("//") || /%(?:25)*(?:2f|5c)/iu.test(pathname)
    || pathname.split("/").some((segment) => /^(?:\.|%(?:25)*2e){1,2}$/iu.test(segment))) return null;
  const url = new URL(value, origin);
  const path = url.pathname + url.search + url.hash;
  return url.origin === origin && isRootRelative(path) ? path : null;
}

export function safeNotificationReturnPath(value: string | null, origin: string): string | null {
  const path = safeReturnPath(value, origin);
  if (path === null) return null;
  const { pathname } = new URL(path, origin);
  return /^\/groups\/[^/]+\/ticket-applications\/[^/]+$/u.test(pathname) ? path : null;
}

export function safeLoginReturnPath(value: string | null, origin: string): string | null {
  const path = safeReturnPath(value, origin);
  if (path === null) return null;
  const { pathname } = new URL(path, origin);
  if (pathname === "/join"
    || /^\/groups\/[^/]+(?:\/(?:members|account|first-run))?\/?$/u.test(pathname)
    || /^\/groups\/[^/]+\/concerts\/[^/]+\/(?:edit|setlist)\/?$/u.test(pathname)
    || /^\/groups\/[^/]+\/attendances\/[^/]+\/record\/?$/u.test(pathname)
    || /^\/me\/(?:attendances|artist-summary)\/?$/u.test(pathname)) return path;
  return safeNotificationReturnPath(path, origin);
}

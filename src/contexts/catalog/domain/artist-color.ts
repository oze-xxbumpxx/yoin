export const artistColors = [
  "#C2185B", "#1565C0", "#2E7D32", "#6A1B9A", "#E65100", "#00838F",
  "#AD1457", "#283593", "#558B2F", "#4527A0", "#BF360C", "#00695C",
] as const;

export function normalizeArtistName(name: string) {
  return name.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");
}

export function artistColorForName(name: string) {
  const key = normalizeArtistName(name);
  let hash = 0x811c9dc5;
  for (const character of key) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return artistColors[(hash >>> 0) % artistColors.length];
}

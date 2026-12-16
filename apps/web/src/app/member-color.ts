export const memberColors = [
  "#C2185B", "#1565C0", "#2E7D32", "#6A1B9A", "#E65100", "#00838F",
  "#AD1457", "#283593", "#558B2F", "#4527A0", "#BF360C", "#00695C",
] as const;

const encoder = new TextEncoder();

/** 同じユーザーIDには常に同じ色を返す。 */
export function memberColor(userId: string) {
  let hash = 0x811c9dc5;
  for (const byte of encoder.encode(userId)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return memberColors[hash % memberColors.length] ?? memberColors[0];
}

/** メンバーが0人のときは透明な輪を返す。 */
export function memberRingGradient(userIds: readonly string[]) {
  if (userIds.length === 0) return "conic-gradient(transparent 0deg 360deg)";
  const step = 360 / userIds.length;
  const stops = userIds.map((userId, index) =>
    `${memberColor(userId)} ${index * step}deg ${(index + 1) * step}deg`
  );
  return `conic-gradient(${stops.join(", ")})`;
}

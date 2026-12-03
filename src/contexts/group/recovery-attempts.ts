export const recoveryRecordWindow = 11 * 60_000;

export type RecoveryAttempt = {
  ticketIssuedAt: number;
  passkeyId: string | null;
  sessionId: string | null;
  previousCompletedRecoveryId: string | null;
};

export type RecoveryAttempts = Record<string, RecoveryAttempt>;

function optionalText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function parseRecoveryAttempt(value: unknown): RecoveryAttempt | null {
  const input = typeof value === "string" ? JSON.parse(value) as unknown : value;
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const row = input as Record<string, unknown>;
  if (typeof row.ticket_issued_at !== "number" || !Number.isSafeInteger(row.ticket_issued_at)) return null;
  return {
    ticketIssuedAt: row.ticket_issued_at,
    passkeyId: optionalText(row.passkey_id),
    sessionId: optionalText(row.session_id),
    previousCompletedRecoveryId: optionalText(row.previous_completed_recovery_id),
  };
}

export function parseRecoveryAttempts(value: string | null): RecoveryAttempts {
  if (value === null) return {};
  let input: unknown;
  try {
    input = JSON.parse(value);
  } catch {
    return {};
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const entries: RecoveryAttempts = {};
  for (const [recoveryId, attempt] of Object.entries(input)) {
    const parsed = parseRecoveryAttempt(attempt);
    if (parsed !== null) entries[recoveryId] = parsed;
  }
  return entries;
}

export function encodeRecoveryAttempt(attempt: RecoveryAttempt): string {
  return JSON.stringify({
    ticket_issued_at: attempt.ticketIssuedAt,
    ...(attempt.passkeyId === null ? {} : { passkey_id: attempt.passkeyId }),
    ...(attempt.sessionId === null ? {} : { session_id: attempt.sessionId }),
    ...(attempt.previousCompletedRecoveryId === null ? {} : { previous_completed_recovery_id: attempt.previousCompletedRecoveryId }),
  });
}

export function reusableRecoveryAttempt(attempts: RecoveryAttempts, timestamp: number): string | null {
  const entry = Object.entries(attempts)
    .sort(([left], [right]) => left.localeCompare(right))
    .find(([, attempt]) => attempt.passkeyId === null && attempt.sessionId === null &&
      timestamp - attempt.ticketIssuedAt < recoveryRecordWindow);
  return entry?.[0] ?? null;
}

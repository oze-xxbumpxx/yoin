import type { GroupDatabase } from "./contexts/group/index.ts";

export type MaintenanceControl = {
  pausedAt: number | null;
  reconciledAt: number | null;
};

export async function readMaintenanceControl(sendLogDb: GroupDatabase): Promise<MaintenanceControl | null> {
  return await sendLogDb.prepare("SELECT paused_at AS pausedAt, reconciled_at AS reconciledAt FROM control WHERE id = 1")
    .first<MaintenanceControl>();
}

export async function maintenanceClosed(sendLogDb: GroupDatabase, maintenance: string | undefined): Promise<boolean> {
  if (maintenance === "1") return true;
  try {
    const control = await readMaintenanceControl(sendLogDb);
    return control !== null && control.pausedAt !== null && control.reconciledAt === null;
  } catch {
    return true;
  }
}

export async function recordMaintenancePause(sendLogDb: GroupDatabase, timestamp: number): Promise<MaintenanceControl> {
  await sendLogDb.batch([
    sendLogDb.prepare(`INSERT INTO control (id, paused_at, reconciled_at) VALUES (1, ?, NULL)
      ON CONFLICT (id) DO UPDATE SET paused_at = excluded.paused_at, reconciled_at = NULL
      WHERE control.paused_at IS NULL OR control.reconciled_at IS NOT NULL`).bind(timestamp),
  ]);
  const control = await readMaintenanceControl(sendLogDb);
  if (control === null) throw new Error("maintenance control is missing");
  return control;
}

export async function markMaintenanceReconciled(sendLogDb: GroupDatabase, timestamp: number): Promise<void> {
  await sendLogDb.batch([
    sendLogDb.prepare(`UPDATE control SET reconciled_at = ?
      WHERE id = 1 AND paused_at IS NOT NULL AND reconciled_at IS NULL`).bind(timestamp),
  ]);
}

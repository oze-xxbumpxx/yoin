import type { BetterAuthOptions, DBAdapter } from "better-auth";

type CapturedCreate = {
  model: string;
  data: Record<string, unknown>;
  select?: string[];
  forceAllowId?: boolean;
};

export function captureRegistrationWrites(
  adapter: DBAdapter<BetterAuthOptions>,
  writeRecovery: (passkey: Record<string, unknown>, session: Record<string, unknown>) => Promise<void>,
): DBAdapter<BetterAuthOptions> {
  return {
    ...adapter,
    transaction: async <R,>(callback: (trx: Omit<DBAdapter<BetterAuthOptions>, "transaction">) => Promise<R>): Promise<R> => {
      const captured: CapturedCreate[] = [];
      const createCapture = async (input: { model: string; data: Record<string, unknown>; select?: string[]; forceAllowId?: boolean }) => {
        if (input.model !== "passkey" && input.model !== "session") return adapter.create(input as never);
        const data = { ...input.data };
        if (typeof data.id !== "string") data.id = crypto.randomUUID().replaceAll("-", "");
        captured.push({ ...input, data });
        return data as never;
      };
      const trx = { ...adapter, create: createCapture } as unknown as Omit<DBAdapter<BetterAuthOptions>, "transaction">;
      const result = await callback(trx);
      const passkeys = captured.filter((item) => item.model === "passkey");
      const sessions = captured.filter((item) => item.model === "session");
      const recoverySessions = sessions.filter((item) => typeof item.data.recoveryId === "string");
      if (passkeys.length === 1 && sessions.length === 1 && recoverySessions.length === 1) {
        await writeRecovery(passkeys[0].data, sessions[0].data);
        return result;
      }
      if (recoverySessions.length > 0) throw new Error("Unexpected recovery registration shape");
      for (const item of captured) {
        await adapter.create({
          model: item.model, data: item.data, select: item.select, forceAllowId: true,
        } as never);
      }
      return result;
    },
  };
}


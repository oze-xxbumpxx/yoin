import { describe, expect, it, vi } from "vitest";
import type { BetterAuthOptions, DBAdapter } from "better-auth";
import { captureRegistrationWrites } from "../auth-registration-capture.ts";

type CreateCall = {
  model: string;
  data: Record<string, unknown>;
  forceAllowId?: boolean;
};

function fixtureAdapter() {
  const creates: CreateCall[] = [];
  const adapter = {
    id: "fixture",
    create: async (input: CreateCall) => {
      creates.push(input);
      return input.data;
    },
  } as unknown as DBAdapter<BetterAuthOptions>;
  return { adapter, creates };
}

describe("captureRegistrationWrites", () => {
  it("holds a recovery passkey and session until the domain batch writer accepts them", async () => {
    const { adapter, creates } = fixtureAdapter();
    const writeRecovery = vi.fn(async () => {});
    const wrapped = captureRegistrationWrites(adapter, writeRecovery);
    const result = await wrapped.transaction(async (trx) => {
      const passkey = await trx.create({ model: "passkey", data: { userId: "auth-user", credentialID: "credential" } });
      const session = await trx.create({ model: "session", data: { userId: "auth-user", recoveryId: "recovery" } });
      expect(creates).toEqual([]);
      return { passkey, session };
    });

    expect(writeRecovery).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: result.passkey.id, userId: "auth-user", credentialID: "credential" }),
      expect.objectContaining({ id: result.session.id, userId: "auth-user", recoveryId: "recovery" }),
    );
    expect(creates).toEqual([]);
    expect(result.passkey.id).toBeTypeOf("string");
    expect(result.session.id).toBeTypeOf("string");
  });

  it("flushes non-recovery registrations with the same ids after the callback", async () => {
    const { adapter, creates } = fixtureAdapter();
    const writeRecovery = vi.fn(async () => {});
    const wrapped = captureRegistrationWrites(adapter, writeRecovery);
    const result = await wrapped.transaction(async (trx) => {
      const passkey = await trx.create({ model: "passkey", data: { userId: "auth-user" } });
      const session = await trx.create({ model: "session", data: { userId: "auth-user", recoveryId: null } });
      return { passkey, session };
    });

    expect(writeRecovery).not.toHaveBeenCalled();
    expect(creates).toEqual([
      expect.objectContaining({ model: "passkey", forceAllowId: true, data: expect.objectContaining({ id: result.passkey.id }) }),
      expect.objectContaining({ model: "session", forceAllowId: true, data: expect.objectContaining({ id: result.session.id }) }),
    ]);
  });


  it("does not flush a recovery credential when the registration shape is unexpected", async () => {
    const { adapter, creates } = fixtureAdapter();
    const writeRecovery = vi.fn(async () => {});
    const wrapped = captureRegistrationWrites(adapter, writeRecovery);
    await expect(wrapped.transaction(async (trx) => {
      await trx.create({ model: "passkey", data: { userId: "auth-user", credentialID: "first" } });
      await trx.create({ model: "passkey", data: { userId: "auth-user", credentialID: "second" } });
      await trx.create({ model: "session", data: { userId: "auth-user", recoveryId: "recovery" } });
    })).rejects.toThrow("Unexpected recovery registration shape");
    expect(writeRecovery).not.toHaveBeenCalled();
    expect(creates).toEqual([]);
  });

  it("discards captured credentials when the registration callback fails", async () => {
    const { adapter, creates } = fixtureAdapter();
    const writeRecovery = vi.fn(async () => {});
    const wrapped = captureRegistrationWrites(adapter, writeRecovery);
    await expect(wrapped.transaction(async (trx) => {
      await trx.create({ model: "passkey", data: { userId: "auth-user", credentialID: "credential" } });
      throw new Error("registration failed");
    })).rejects.toThrow("registration failed");
    expect(writeRecovery).not.toHaveBeenCalled();
    expect(creates).toEqual([]);
  });
});

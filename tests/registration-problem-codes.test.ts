import { describe, expect, it } from "vitest";
import { RegistrationError } from "../apps/web/src/app/registration.ts";
import { registrationMessage } from "../apps/web/src/app/registration-screen.tsx";
import { problems } from "../routes/api/_group.ts";

const fallback = "通信を確かめて、時間をおいてもう一度お試しください。";

/**
 * サーバの problems のうち、画面の文にしない code。
 * 今は無い。足すときは、この配列と PR の「新しく決めたこと」の両方に書く。
 */
const problemCodesWithoutScreenCopy = [] as const;

describe("server problem codes and screen copy", () => {
  it("gives every server problem code its own sentence unless the code is listed as omitted", () => {
    const omitted = new Set<string>(problemCodesWithoutScreenCopy);
    for (const code of problemCodesWithoutScreenCopy) expect(code in problems).toBe(true);
    for (const code of Object.keys(problems)) {
      const message = registrationMessage(new RegistrationError(0, code));
      if (omitted.has(code)) expect(message).toBe(fallback);
      else expect(message).not.toBe(fallback);
    }
  });
});

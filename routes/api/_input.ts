import { z } from "zod";
import { isUuid7 } from "../../src/contexts/group/index.ts";

export function trimInput(value: unknown) {
  return typeof value === "string" ? value.trim() : value;
}

function addIssue(ctx: z.RefinementCtx, code: "invalid") {
  ctx.addIssue({ code: "custom", message: code, params: { yoinCode: code } });
}

export const uuid7 = z.string().superRefine((value, ctx) => {
  if (!isUuid7(value)) addIssue(ctx, "invalid");
});

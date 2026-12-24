import { z } from "zod";
import { isUuid7 } from "../../src/contexts/group/index.ts";
import type { OperationInput } from "./_catalog-input.ts";

const nameMaxLength = 200;
const priceMax = 999_999;

function addIssue(ctx: z.RefinementCtx, code: "required" | "too_big" | "invalid") {
  ctx.addIssue({ code: "custom", message: code, params: { yoinCode: code } });
}

function trimInput(value: unknown) {
  return typeof value === "string" ? value.trim() : value;
}

const uuid7 = z.string().superRefine((value, ctx) => {
  if (!isUuid7(value)) addIssue(ctx, "invalid");
});

const merchName = z.preprocess(trimInput, z.string().superRefine((value, ctx) => {
  if (value === "") addIssue(ctx, "required");
  else if ([...value].length > nameMaxLength) addIssue(ctx, "too_big");
}));

const merchPrice = z.union([z.null(), z.number().superRefine((value, ctx) => {
  if (!Number.isInteger(value) || value < 0) addIssue(ctx, "invalid");
  else if (value > priceMax) addIssue(ctx, "too_big");
})]);

const merchOwner = z.strictObject({
  kind: z.enum(["tour", "concert"]),
  id: uuid7,
});

const createMerchDraftSchema = z.strictObject({
  id: uuid7,
  name: merchName,
  price: merchPrice,
  owner: merchOwner,
  uploadKey: z.string().optional(),
});

const updateMerchDraftSchema = z.strictObject({
  name: merchName.optional(),
  price: merchPrice.optional(),
  owner: merchOwner.optional(),
  uploadKey: z.union([z.null(), z.string()]).optional(),
});

const confirmMerchDraftSchema = z.strictObject({
  itemId: uuid7,
});

const updateMerchItemSchema = z.strictObject({
  name: merchName.optional(),
  price: merchPrice.optional(),
  uploadKey: z.union([z.null(), z.string()]).optional(),
});

const putMerchRequestSchema = z.strictObject({
  quantity: z.number().superRefine((value, ctx) => {
    if (!Number.isInteger(value)) addIssue(ctx, "invalid");
    else if (value < 1) addIssue(ctx, "required");
    else if (value > 99) addIssue(ctx, "too_big");
  }),
});

const putMerchBuyerSchema = z.strictObject({
  userId: uuid7,
});

const putMerchPurchaseStatusSchema = z.strictObject({
  purchaseStatus: z.union([z.null(), z.enum(["bought", "sold_out"])]),
});

export const merchInputSchemas: Partial<Record<string, OperationInput>> = {
  createMerchDraft: { body: createMerchDraftSchema },
  updateMerchDraft: { body: updateMerchDraftSchema },
  confirmMerchDraft: { body: confirmMerchDraftSchema },
  updateMerchItem: { body: updateMerchItemSchema },
  putMerchRequest: { body: putMerchRequestSchema },
  putMerchBuyer: { body: putMerchBuyerSchema },
  putMerchPurchaseStatus: { body: putMerchPurchaseStatusSchema },
};

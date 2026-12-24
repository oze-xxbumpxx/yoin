import { groupHandler } from "../../_group.ts";
import { merchInputSchemas } from "../../_merch-input.ts";
export const GET = groupHandler("listMerchDrafts", "groupId");
export const POST = groupHandler("createMerchDraft", "groupId", null, merchInputSchemas.createMerchDraft);

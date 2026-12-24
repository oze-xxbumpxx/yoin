import { groupHandler } from "../../../_group.ts";
import { merchInputSchemas } from "../../../_merch-input.ts";
export const PATCH = groupHandler("updateMerchDraft", "groupId", "draftId", merchInputSchemas.updateMerchDraft);
export const DELETE = groupHandler("deleteMerchDraft", "groupId", "draftId");

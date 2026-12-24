import { groupHandler } from "../../../_group.ts";
import { merchInputSchemas } from "../../../_merch-input.ts";

export const PATCH = groupHandler("updateMerchItem", "groupId", "itemId", merchInputSchemas.updateMerchItem);
export const DELETE = groupHandler("deleteMerchItem", "groupId", "itemId");

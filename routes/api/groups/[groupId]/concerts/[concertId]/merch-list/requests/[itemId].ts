import { groupHandler } from "../../../../../../_group.ts";
import { merchInputSchemas } from "../../../../../../_merch-input.ts";

export const PUT = groupHandler("putMerchRequest", "groupId", "concertId", merchInputSchemas.putMerchRequest, "itemId");
export const DELETE = groupHandler("deleteMerchRequest", "groupId", "concertId", undefined, "itemId");

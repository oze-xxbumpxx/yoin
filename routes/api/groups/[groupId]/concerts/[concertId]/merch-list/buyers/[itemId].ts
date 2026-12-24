import { groupHandler } from "../../../../../../_group.ts";
import { merchInputSchemas } from "../../../../../../_merch-input.ts";

export const PUT = groupHandler("putMerchBuyer", "groupId", "concertId", merchInputSchemas.putMerchBuyer, "itemId");
export const DELETE = groupHandler("deleteMerchBuyer", "groupId", "concertId", undefined, "itemId");

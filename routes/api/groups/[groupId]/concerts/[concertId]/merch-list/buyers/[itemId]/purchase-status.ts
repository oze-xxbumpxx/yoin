import { groupHandler } from "../../../../../../../_group.ts";
import { merchInputSchemas } from "../../../../../../../_merch-input.ts";

export const PUT = groupHandler("putMerchPurchaseStatus", "groupId", "concertId", merchInputSchemas.putMerchPurchaseStatus, "itemId");

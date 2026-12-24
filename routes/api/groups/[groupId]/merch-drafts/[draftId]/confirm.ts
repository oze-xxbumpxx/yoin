import { groupHandler } from "../../../../_group.ts";
import { merchInputSchemas } from "../../../../_merch-input.ts";
export const POST = groupHandler("confirmMerchDraft", "groupId", "draftId", merchInputSchemas.confirmMerchDraft);

import { groupHandler } from "../../../../_group.ts";
import { catalogInputSchemas } from "../../../../_catalog-input.ts";
export const POST = groupHandler("confirmConcertDraft", "groupId", "draftId", catalogInputSchemas.confirmConcertDraft);

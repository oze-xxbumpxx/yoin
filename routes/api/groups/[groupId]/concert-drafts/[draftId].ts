import { groupHandler } from "../../../_group.ts";
import { catalogInputSchemas } from "../../../_catalog-input.ts";
export const PATCH = groupHandler("updateConcertDraft", "groupId", "draftId", catalogInputSchemas.updateConcertDraft);
export const DELETE = groupHandler("deleteConcertDraft", "groupId", "draftId");

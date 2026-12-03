import { groupHandler } from "../../../_group.ts";
export const PATCH = groupHandler("updateConcertDraft", "groupId", "draftId");
export const DELETE = groupHandler("deleteConcertDraft", "groupId", "draftId");

import { groupHandler } from "../../../_group.ts";
export const GET = groupHandler("readConcertDraft", "groupId", "draftId");
export const PATCH = groupHandler("updateConcertDraft", "groupId", "draftId");
export const DELETE = groupHandler("deleteConcertDraft", "groupId", "draftId");

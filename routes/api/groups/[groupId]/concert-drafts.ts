import { groupHandler } from "../../_group.ts";
export const GET = groupHandler("listConcertDrafts", "groupId");
export const POST = groupHandler("createConcertDraft", "groupId");

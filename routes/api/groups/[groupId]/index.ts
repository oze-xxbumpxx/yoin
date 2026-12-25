import { groupHandler } from "../../_group.ts";

export const GET = groupHandler("group", "groupId");
export const PATCH = groupHandler("renameGroup", "groupId");
export const DELETE = groupHandler("disbandGroup", "groupId");

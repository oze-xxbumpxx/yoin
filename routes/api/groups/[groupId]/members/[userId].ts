import { groupHandler } from "../../../_group.ts";

export const DELETE = groupHandler("removeMember", "groupId", "userId");

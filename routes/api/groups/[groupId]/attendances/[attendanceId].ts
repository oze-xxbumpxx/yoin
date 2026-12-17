import { groupHandler } from "../../../_group.ts";

export const DELETE = groupHandler("cancelAttendance", "groupId", "attendanceId");

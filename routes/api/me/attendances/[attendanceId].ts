import { groupHandler } from "../../_group.ts";

export const GET = groupHandler("myAttendance", null, "attendanceId");
export const DELETE = groupHandler("deleteSnapshotAttendance", null, "attendanceId");

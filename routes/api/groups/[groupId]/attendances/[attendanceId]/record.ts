import { groupHandler } from "../../../../_group.ts";
import { attendanceInputSchemas } from "../../../../_catalog-input.ts";

export const PUT = groupHandler("saveAttendanceRecord", "groupId", "attendanceId", attendanceInputSchemas.saveAttendanceRecord);
export const DELETE = groupHandler("deleteAttendanceRecord", "groupId", "attendanceId");

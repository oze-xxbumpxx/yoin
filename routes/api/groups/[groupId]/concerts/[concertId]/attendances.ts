import { groupHandler } from "../../../../_group.ts";
import { attendanceInputSchemas } from "../../../../_catalog-input.ts";

export const GET = groupHandler("concertAttendances", "groupId", "concertId");
export const POST = groupHandler("createAttendance", "groupId", "concertId", attendanceInputSchemas.createAttendance);

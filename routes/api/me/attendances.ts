import { groupHandler } from "../_group.ts";
import { attendanceInputSchemas } from "../_catalog-input.ts";

export const GET = groupHandler("myAttendances", null, null, attendanceInputSchemas.myAttendances);

import { groupHandler } from "../../../../_group.ts";
import { catalogInputSchemas } from "../../../../_catalog-input.ts";
export const DELETE = groupHandler("clearChangeNotice", "groupId", "concertId", catalogInputSchemas.clearChangeNotice);

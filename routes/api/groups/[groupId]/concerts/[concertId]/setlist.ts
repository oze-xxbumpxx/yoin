import { groupHandler } from "../../../../_group.ts";
import { catalogInputSchemas } from "../../../../_catalog-input.ts";
export const GET = groupHandler("setlist", "groupId", "concertId");
export const PUT = groupHandler("saveSetlist", "groupId", "concertId", catalogInputSchemas.saveSetlist);

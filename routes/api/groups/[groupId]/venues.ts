import { groupHandler } from "../../_group.ts";
import { catalogInputSchemas } from "../../_catalog-input.ts";
export const GET = groupHandler("venues", "groupId");
export const POST = groupHandler("createVenue", "groupId", null, catalogInputSchemas.createVenue);

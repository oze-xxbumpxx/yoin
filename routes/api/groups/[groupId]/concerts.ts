import { groupHandler } from "../../_group.ts";
import { catalogInputSchemas } from "../../_catalog-input.ts";
export const GET = groupHandler("concerts", "groupId", null, catalogInputSchemas.concerts);

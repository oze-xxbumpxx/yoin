import { groupHandler } from "../../_group.ts";
import { catalogInputSchemas } from "../../_catalog-input.ts";
export const GET = groupHandler("artists", "groupId");
export const POST = groupHandler("createArtist", "groupId", null, catalogInputSchemas.createArtist);

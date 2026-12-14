import { groupHandler } from "../../../_group.ts";
import { catalogInputSchemas } from "../../../_catalog-input.ts";
export const PATCH = groupHandler("updateArtist", "groupId", "artistId", catalogInputSchemas.updateArtist);
export const DELETE = groupHandler("deleteArtist", "groupId", "artistId");

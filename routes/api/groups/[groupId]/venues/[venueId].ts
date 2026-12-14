import { groupHandler } from "../../../_group.ts";
import { catalogInputSchemas } from "../../../_catalog-input.ts";
export const PATCH = groupHandler("updateVenue", "groupId", "venueId", catalogInputSchemas.updateVenue);
export const DELETE = groupHandler("deleteVenue", "groupId", "venueId");

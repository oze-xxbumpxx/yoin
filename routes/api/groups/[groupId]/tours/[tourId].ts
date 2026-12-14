import { groupHandler } from "../../../_group.ts";
import { catalogInputSchemas } from "../../../_catalog-input.ts";
export const PATCH = groupHandler("updateTour", "groupId", "tourId", catalogInputSchemas.updateTour);

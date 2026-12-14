import { groupHandler } from "../../../_group.ts";
import { catalogInputSchemas } from "../../../_catalog-input.ts";
export const GET = groupHandler("concert", "groupId", "concertId");
export const PATCH = groupHandler("updateConcert", "groupId", "concertId", catalogInputSchemas.updateConcert);
export const DELETE = groupHandler("deleteConcert", "groupId", "concertId");

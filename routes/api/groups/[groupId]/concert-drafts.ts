import { groupHandler } from "../../_group.ts";
import { catalogInputSchemas } from "../../_catalog-input.ts";
export const GET = groupHandler("listConcertDrafts", "groupId");
export const POST = groupHandler("createConcertDraft", "groupId", null, catalogInputSchemas.createConcertDraft);

import { groupHandler } from "../../../_group.ts";
export const GET = groupHandler("ticketApplication", "groupId", "applicationId");
export const PATCH = groupHandler("updateTicketApplication", "groupId", "applicationId");
export const DELETE = groupHandler("deleteTicketApplication", "groupId", "applicationId");

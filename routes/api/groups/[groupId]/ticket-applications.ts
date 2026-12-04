import { groupHandler } from "../../_group.ts";
export const GET = groupHandler("ticketApplications", "groupId");
export const POST = groupHandler("createTicketApplication", "groupId");

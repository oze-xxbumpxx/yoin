import { groupHandler } from "../_group.ts";

export const GET = groupHandler("pushSubscriptions");
export const POST = groupHandler("registerPushSubscription");

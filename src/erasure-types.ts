export const erasureKinds = ["disband", "leave", "withdraw"] as const;
export type ErasureKind = (typeof erasureKinds)[number];

export const erasureSteps = ["attendance", "ticket", "merch", "catalog", "notification", "objects", "group"] as const;
export type ErasureStep = (typeof erasureSteps)[number];

export type ErasureStatus = "running" | "failed";
export type DisbandErasureJobId = `disband:${string}`;
export type LeaveErasureJobId = `leave:${string}:${string}`;
export type WithdrawErasureJobId = `withdraw:${string}`;
export type ErasureJobId = DisbandErasureJobId | LeaveErasureJobId | WithdrawErasureJobId;

export function disbandErasureJobId(groupId: string): DisbandErasureJobId {
  return `disband:${groupId}`;
}

export function leaveErasureJobId(groupId: string, userId: string): LeaveErasureJobId {
  return `leave:${groupId}:${userId}`;
}

export function withdrawErasureJobId(userId: string): WithdrawErasureJobId {
  return `withdraw:${userId}`;
}

export type ErasureTarget =
  | { kind: "disband"; groupId: string; userId: null; joinedAt: null; acceptedAt: number }
  | { kind: "leave"; groupId: string; userId: string; joinedAt: number; acceptedAt: number }
  | { kind: "withdraw"; groupId: null; userId: string; joinedAt: null; acceptedAt: number };

export type ErasureJob = {
  id: ErasureJobId;
  kind: ErasureKind;
  groupId: string | null;
  userId: string | null;
  draftsPrefixes: string[] | null;
  step: ErasureStep;
  status: ErasureStatus;
  attempts: number;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
  queuedAt: number;
};

export type ErasureActiveTicket = {
  concertName: string;
  date: string;
  quantity: number;
  recipientDisplayName: string;
};

export type ErasureLostCounts = {
  attendances: number;
  companions: number;
  ticketApplications: number;
  ticketDistributions: number;
  merchRequests: number;
  merchDrafts: number;
  merchBuyerAssignments: number;
  catalogDrafts: number;
  changeNotices: number;
  concerts: number;
  merchItems: number;
  members: number;
  reminders: number;
  pushSubscriptions: number;
};

export type ErasurePreview = {
  lost: ErasureLostCounts;
  kept: { attendances: number };
  activeTickets: ErasureActiveTicket[];
};

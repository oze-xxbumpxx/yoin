import { sql } from "void/db";
import { check, integer, primaryKey, sqliteTable, text } from "void/schema-d1";
import { catalogConcerts } from "../../catalog/index.ts";
import { groups, groupUsers } from "../../group/index.ts";

export const ticketTicketApplications = sqliteTable("ticket_ticket_applications", {
  id: text().primaryKey(),
  groupId: text("group_id").notNull().references(() => groups.id, { onDelete: "restrict" }),
  concertId: text("concert_id").notNull().references(() => catalogConcerts.id, { onDelete: "restrict" }),
  applicantUserId: text("applicant_user_id").notNull().references(() => groupUsers.id, { onDelete: "restrict" }),
  saleName: text("sale_name"),
  quantity: integer().notNull(),
  pickupMethod: text("pickup_method").notNull(),
  status: text().notNull(),
  resultAnnouncedAt: integer("result_announced_at"),
  paymentDeadline: integer("payment_deadline"),
  pickupStartsAt: integer("pickup_starts_at"),
  seatOrEntryNumber: text("seat_or_entry_number"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t) => [
  check("ticket_applications_quantity", sql`${t.quantity} BETWEEN 1 AND 99`),
  check("ticket_applications_pickup_method", sql`${t.pickupMethod} IN ('convenience', 'smart')`),
  check("ticket_applications_status", sql`${t.status} IN ('applied', 'won', 'lost', 'paid', 'picked_up')`),
]);

export const ticketTicketDistributions = sqliteTable("ticket_distributions", {
  ticketApplicationId: text("ticket_application_id").notNull().references(() => ticketTicketApplications.id, { onDelete: "cascade" }),
  seq: integer().notNull(),
  userId: text("user_id").references(() => groupUsers.id, { onDelete: "restrict" }),
  guestName: text("guest_name"),
  distributedAt: integer("distributed_at"),
}, (t) => [
  primaryKey({ columns: [t.ticketApplicationId, t.seq] }),
  check("ticket_distributions_seq", sql`${t.seq} BETWEEN 1 AND 99`),
  check("ticket_distributions_recipient", sql`NOT (${t.userId} IS NOT NULL AND ${t.guestName} IS NOT NULL)`),
  check("ticket_distributions_guest_name", sql`${t.guestName} IS NULL OR length(trim(${t.guestName})) BETWEEN 1 AND 50`),
  check("ticket_distributions_not_empty", sql`${t.userId} IS NOT NULL OR ${t.guestName} IS NOT NULL OR ${t.distributedAt} IS NOT NULL`),
]);

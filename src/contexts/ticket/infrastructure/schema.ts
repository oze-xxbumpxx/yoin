import { sql } from "void/db";
import { check, integer, sqliteTable, text } from "void/schema-d1";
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

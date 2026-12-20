import type { GroupDatabase } from "../group/index.ts";

export type ConcertPlacement = { groupId: string; tourId: string | null };
export type TourPlacement = { groupId: string };

export async function readConcertGroupAndTour(
  db: GroupDatabase,
  groupId: string,
  concertId: string,
): Promise<ConcertPlacement | null> {
  return db.prepare(`SELECT group_id AS groupId, tour_id AS tourId
    FROM catalog_concerts WHERE id = ? AND group_id = ?`).bind(concertId, groupId).first<ConcertPlacement>();
}

export async function readTourGroup(
  db: GroupDatabase,
  groupId: string,
  tourId: string,
): Promise<TourPlacement | null> {
  return db.prepare("SELECT group_id AS groupId FROM catalog_tours WHERE id = ? AND group_id = ?")
    .bind(tourId, groupId).first<TourPlacement>();
}

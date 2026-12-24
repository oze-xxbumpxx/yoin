export {
  catalogArtists, catalogConcertArtists, catalogConcertChangeNotices, catalogConcerts, catalogDrafts, catalogSetlistItems,
  catalogSetlists, catalogTours, catalogVenues,
} from "./infrastructure/schema.ts";
export { artistColorForName, artistColors, normalizeArtistName } from "./domain/artist-color.ts";
export { catalogErasure } from "./erasure.ts";
export type { CatalogErasurePreview } from "./erasure.ts";
export { readConcertGroupAndTour, readTourGroup } from "./concert-placement.ts";
export type { ConcertPlacement, TourPlacement } from "./concert-placement.ts";
export type { Concert, ConcertArtist, ConcertBlockers, ConcertChange, ConcertDetail, ConcertListItem } from "./concerts.ts";
export type { ConcertDraft, ConcertDraftPayload } from "./draft-payload.ts";
export type { CatalogServiceOptions } from "./shared.ts";

import { catalogChangeNoticesModule } from "./change-notices.ts";
import { catalogConcertsModule } from "./concerts.ts";
import { catalogDraftsModule } from "./drafts.ts";
import { catalogSetlistsModule } from "./setlists.ts";
import { catalogToursModule } from "./tours.ts";
import { catalogVenuesArtistsModule } from "./venues-artists.ts";
import type { CatalogServiceOptions } from "./shared.ts";

const zeroTicketApplications = async () => 0;

export function catalogService(options: CatalogServiceOptions) {
  const moduleOptions = {
    ...options,
    countTicketApplications: options.countTicketApplications ?? zeroTicketApplications,
  };
  return {
    ...catalogDraftsModule(moduleOptions),
    ...catalogConcertsModule(moduleOptions),
    ...catalogVenuesArtistsModule(moduleOptions),
    ...catalogToursModule(moduleOptions),
    ...catalogChangeNoticesModule(moduleOptions),
    ...catalogSetlistsModule(moduleOptions),
  };
}

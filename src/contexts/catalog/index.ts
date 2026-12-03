export {
  catalogArtists, catalogConcertArtists, catalogConcerts, catalogDrafts, catalogTours, catalogVenues,
} from "./infrastructure/schema.ts";
export { catalogConcerts as catalogService } from "./concerts.ts";
export type { Concert, ConcertArtist, ConcertDraft, ConcertDraftPayload } from "./concerts.ts";
export { artistColorForName, artistColors, normalizeArtistName } from "./domain/artist-color.ts";

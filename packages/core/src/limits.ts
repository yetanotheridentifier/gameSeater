/**
 * The caps that keep one player or one script from using up the free tier (NFR-1, NFR-6): stated
 * once here, used by the Worker and by the client's schemas alike. Field caps that are tighter for a
 * reason of their own (a display name is 24 characters) live with their schema.
 */
export const API_LIMITS = Object.freeze({
  /** Largest request body the API reads, in bytes (16 KB). A larger one is refused unread. */
  bodyBytes: 16 * 1024,
  /** Most game suggestions one night can hold. */
  suggestionsPerNight: 30,
  /** Longest free-text field, in characters, unless the field has a tighter cap of its own. */
  textFieldMax: 200,
  /** Most entries a type-ahead offers at once: a night's location, a game's name. */
  typeAheadOffers: 10,
  /** Most of a group's game names the type-ahead looks through, the latest suggested first. */
  gameNamesSearched: 1000,
})

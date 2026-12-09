/** A path segment of an archive URL: an address or Message-ID keeps its `@`, everything else is escaped. */
export const archiveSegment = (s: string) => encodeURIComponent(s).replaceAll('%40', '@')

/** `<origin>/lists/<list address>/archive/<path>`; Message-IDs go without their angle brackets. */
export const archiveUrl = (origin: string, list: string, path = '') =>
  `${origin}/lists/${archiveSegment(list)}/archive/${path}`

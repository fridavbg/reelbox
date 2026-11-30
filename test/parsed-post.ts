import type { ParsedPost } from "@/lib/export/parse-export";

/**
 * A save as the export parser returns it, for tests. Every field has a plain
 * default; pass only what the test is about.
 */
export function parsedPost(
  shortcode: string,
  overrides: Partial<ParsedPost> = {},
): ParsedPost {
  return {
    shortcode,
    url: `https://www.instagram.com/reel/${shortcode}/`,
    kind: "REEL",
    caption: null,
    creatorUsername: "creator",
    creatorName: null,
    creatorUrl: "https://www.instagram.com/creator",
    hashtags: [],
    fbid: null,
    savedAt: new Date("2026-10-01T00:00:00Z"),
    ...overrides,
  };
}

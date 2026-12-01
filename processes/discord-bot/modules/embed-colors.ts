/** Embed colours used by the bot, in one place so posts, DMs and alerts stay consistent. */
export const EMBED_COLORS = {
  /** Discord blurple: neutral/system embeds and the fallback for a game without a colour. */
  brand: 0x5865f2,
  /** Muted gray: cancelled / unknown states. */
  muted: 0x95a5a6,
  /** Ties and "needs attention" results. */
  tie: 0xffa500,
  /** Ruleset accents on event announcements without a game colour. */
  competitive: 0xff6b35,
  casual: 0x4caf50,
  /** Generic informational / live-update accent without a game colour. */
  info: 0x3498db,
  /** Match start accent without a game colour. */
  matchStart: 0xe74c3c,
  /** Signup / reminder posts without a game colour. */
  signup: 0x00ff00,
  /** Map code DMs without a game colour. */
  mapCodes: 0x2196f3,
  /** Map score and match result posts without a game colour. */
  result: 0x00d4aa,
  /** Tournament winner posts without a game colour. */
  champion: 0xffd700,
  /** Team sides (scorecards, stats reports, team DMs). */
  teamBlue: 0x5b9bd5,
  teamRed: 0xe06c75,
  teamNeutral: 0x7289da,
  /** Health alert severities. */
  alertCritical: 0xff0000,
  alertWarning: 0xffff00,
} as const;

/** `#rrggbb` / `rrggbb` -> number; `fallback` for a missing or malformed value. */
export function parseHexColor(color: string | null | undefined, fallback: number = EMBED_COLORS.brand): number {
  if (!color) return fallback;
  const n = Number.parseInt(color.replace('#', ''), 16);
  return Number.isFinite(n) ? n : fallback;
}

/** Colour for a team side; anything other than blue/red gets the neutral colour. */
export function teamSideColor(side: string | null | undefined): number {
  if (side === 'blue') return EMBED_COLORS.teamBlue;
  if (side === 'red') return EMBED_COLORS.teamRed;
  return EMBED_COLORS.teamNeutral;
}

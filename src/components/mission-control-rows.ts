/**
 * Row model for the home page's Mission Control table.
 *
 * Hierarchy (each level sorted in-progress first, then by soonest start):
 *   series                      (depth 0)
 *     tournament of the series  (depth 1)
 *       its matches             (depth 2)
 *     match of the series       (depth 1)
 *   tournament                  (depth 0)
 *     its matches               (depth 1)
 *   standalone match            (depth 0)
 *
 * A match inside a tournament always nests under that tournament, even when the tournament belongs to a series.
 * An event whose series is not in the list (finished series) falls back to its own top-level row.
 */

export interface SeriesRefItem {
  id: string;
  name: string;
}

export interface MatchItem {
  id: string;
  name: string;
  game_name?: string;
  game_icon?: string;
  game_color?: string;
  status: string;
  start_time?: string;
  tournament_id?: string | null;
  tournament_name?: string;
  participant_count?: number;
  max_participants?: number;
  series?: SeriesRefItem[];
}

export interface TournamentItem {
  id: string;
  name: string;
  game_name?: string;
  game_icon?: string;
  game_color?: string;
  status: string;
  start_time?: string;
  participant_count?: number;
  max_participants?: number;
  series?: SeriesRefItem[];
}

export interface SeriesItem {
  id: string;
  name: string;
  status: string;
  start_date?: string | null;
  event_count: number;
  completed_event_count: number;
  participant_count: number;
  next_event?: { start_date: string | null; game_icon: string | null; game_color: string | null } | null;
  series_game?: { game_icon: string | null; game_color: string | null } | null;
}

export type MissionControlRowType = 'series' | 'tournament' | 'match';

export interface MissionControlRow {
  key: string;
  name: string;
  game_icon?: string;
  game_color?: string;
  status: string;
  start_time?: string;
  participant_count?: number;
  max_participants?: number;
  type: MissionControlRowType;
  /** Nesting level: 0 top-level, 1 child of a series/tournament, 2 match of a series tournament. */
  depth: number;
  /** Explicit stage-ring progress (series: share of finished events); matches/tournaments derive it from status. */
  progress?: number;
  navigateTo: string;
}

const IN_PROGRESS_STATUSES = new Set(['battle']);

export function isInProgress(status: string): boolean {
  return IN_PROGRESS_STATUSES.has(status);
}

interface Node {
  row: Omit<MissionControlRow, 'depth'>;
  /** Live (battle) here or anywhere below: sorts the node to the top of its level. */
  live: boolean;
  /** Sort time; a series without its own start uses its earliest child. */
  time: number;
  children: Node[];
}

function toTime(ts: string | null | undefined): number {
  if (!ts) return Infinity;
  const t = new Date(ts).getTime();
  return Number.isNaN(t) ? Infinity : t;
}

function compareNodes(a: Node, b: Node): number {
  if (a.live !== b.live) return a.live ? -1 : 1;
  return a.time - b.time;
}

function matchNode(m: MatchItem): Node {
  return {
    row: {
      key: `match-${m.id}`,
      name: m.name,
      game_icon: m.game_icon,
      game_color: m.game_color,
      status: m.status,
      start_time: m.start_time,
      participant_count: m.participant_count,
      max_participants: m.max_participants,
      type: 'match',
      navigateTo: `/matches/${m.id}`,
    },
    live: isInProgress(m.status),
    time: toTime(m.start_time),
    children: [],
  };
}

function tournamentNode(t: TournamentItem, childMatches: MatchItem[]): Node {
  const children = childMatches.map(matchNode).sort(compareNodes);
  return {
    row: {
      key: `tournament-${t.id}`,
      name: t.name,
      game_icon: t.game_icon,
      game_color: t.game_color,
      status: t.status,
      start_time: t.start_time,
      participant_count: t.participant_count,
      max_participants: t.max_participants,
      type: 'tournament',
      navigateTo: `/tournaments/${t.id}`,
    },
    live: isInProgress(t.status),
    time: toTime(t.start_time),
    children,
  };
}

function seriesNode(s: SeriesItem, children: Node[]): Node {
  children.sort(compareNodes);
  const ownStart = s.start_date ?? s.next_event?.start_date ?? null;
  const identity = s.next_event?.game_icon ? s.next_event : s.series_game;
  return {
    row: {
      key: `series-${s.id}`,
      name: s.name,
      game_icon: identity?.game_icon ?? undefined,
      game_color: identity?.game_color ?? undefined,
      status: s.status,
      start_time: ownStart ?? undefined,
      participant_count: s.participant_count,
      type: 'series',
      progress: s.event_count > 0 ? Math.round((s.completed_event_count / s.event_count) * 100) : 0,
      navigateTo: `/series/${s.id}`,
    },
    live: children.some((c) => c.live),
    time: ownStart ? toTime(ownStart) : Math.min(Infinity, ...children.map((c) => c.time)),
    children,
  };
}

/** First of the event's series that is in the list, so an event shows under exactly one series. */
function pickSeries(refs: SeriesRefItem[] | undefined, seriesIds: Set<string>): string | null {
  return refs?.find((r) => seriesIds.has(r.id))?.id ?? null;
}

function flatten(nodes: Node[], depth: number, out: MissionControlRow[]): void {
  for (const n of nodes) {
    out.push({ ...n.row, depth });
    flatten(n.children, depth + 1, out);
  }
}

export function buildMissionControlRows(
  matches: MatchItem[],
  tournaments: TournamentItem[],
  series: SeriesItem[] = [],
): MissionControlRow[] {
  const seriesIds = new Set(series.map((s) => s.id));
  const tournamentIds = new Set(tournaments.map((t) => t.id));
  const tournamentIdByName = new Map(tournaments.map((t) => [t.name, t.id]));

  // Tournament matches, keyed by tournament id (name only as a fallback for rows without tournament_id).
  const matchesByTournament = new Map<string, MatchItem[]>();
  const looseMatches: MatchItem[] = [];
  for (const m of matches) {
    const tid = m.tournament_id ?? (m.tournament_name ? tournamentIdByName.get(m.tournament_name) : undefined);
    if (tid || m.tournament_name) {
      // A match of a tournament that is not in the list (already finished) is hidden, as before.
      if (tid && tournamentIds.has(tid)) {
        const list = matchesByTournament.get(tid) ?? [];
        list.push(m);
        matchesByTournament.set(tid, list);
      }
    } else {
      looseMatches.push(m);
    }
  }

  const seriesChildren = new Map<string, Node[]>(series.map((s) => [s.id, []]));
  const topLevel: Node[] = [];
  const place = (node: Node, refs: SeriesRefItem[] | undefined) => {
    const sid = pickSeries(refs, seriesIds);
    if (sid) seriesChildren.get(sid)!.push(node);
    else topLevel.push(node);
  };

  for (const t of tournaments) place(tournamentNode(t, matchesByTournament.get(t.id) ?? []), t.series);
  for (const m of looseMatches) place(matchNode(m), m.series);
  for (const s of series) topLevel.push(seriesNode(s, seriesChildren.get(s.id)!));

  topLevel.sort(compareNodes);
  const rows: MissionControlRow[] = [];
  flatten(topLevel, 0, rows);
  return rows;
}

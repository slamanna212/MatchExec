// Game-related types
export interface Game {
  id: string;
  name: string;
  genre: string;
  developer: string;
  release_date: string;
  version: string;
  description: string;
  min_players: number;
  max_players: number;
  icon_url: string;
  created_at: string;
  updated_at: string;
}

export interface GameMode {
  id: string;
  game_id: string;
  name: string;
  description: string;
  team_size: number;
  max_teams: number;
  scoring_type: 'Normal' | 'FFA' | 'Position';
  created_at: string;
  updated_at: string;
}

export interface GameMap {
  id: string;
  game_id: string;
  name: string;
  mode_id?: string;
  image_url?: string;
  created_at: string;
  updated_at: string;
}

// Match-related types
export interface Match {
  id: string;
  name: string;
  description?: string;
  game_id: string;
  guild_id: string;
  channel_id: string;
  max_participants: number;
  match_format: MatchFormat;
  status: 'created' | 'gather' | 'assign' | 'battle' | 'complete' | 'cancelled';
  start_date?: string;
  end_date?: string;
  tournament_id?: string;
  bracket_type?: 'winners' | 'losers' | 'final';
  bracket_round?: number;
  red_team_id?: string;
  blue_team_id?: string;
  created_at: string;
  updated_at: string;
}

// Tournament-related types
export interface Tournament {
  id: string;
  name: string;
  description?: string;
  format: 'single-elimination' | 'double-elimination' | 'cumulative-points';
  status: 'created' | 'gather' | 'assign' | 'battle' | 'complete' | 'cancelled';
  game_id: string;
  rounds_per_match: number;
  max_participants?: number;
  start_date?: string;
  start_time?: string;
  allow_player_team_selection?: boolean;
  allow_discord_team_creation?: boolean;
  allow_match_editing?: boolean;
  stats_enabled?: boolean;
  announcements?: Array<{ id: string; value: number; unit: 'minutes' | 'hours' | 'days' }> | null;
  player_notifications?: boolean;
  livestream_link?: string;
  /** Per-tournament override of the game's default points spread (an object; the API still accepts a JSON string on write). */
  position_scoring_override?: Record<string, number> | null;
  created_at: string;
  updated_at: string;
}

export interface TournamentTeam {
  id: string;
  tournament_id: string;
  team_name: string;
  /** Own upload, else the series entrant's logo. */
  logo_url?: string | null;
  created_at: string;
}

export interface TournamentTeamMember {
  id: string;
  team_id: string;
  user_id: string;
  username: string;
  discord_user_id?: string;
  avatar_url?: string;
  joined_at: string;
  is_captain?: boolean;
}

export interface DiscordChannel {
  id: string;
  discord_channel_id: string;
  channel_name?: string;
  channel_type: 'text' | 'voice';
  send_announcements: boolean;
  send_reminders: boolean;
  send_match_start: boolean;
  send_signup_updates: boolean;
  send_health_alerts: boolean;
  send_series_updates: boolean;
  last_name_refresh?: string;
  created_at: string;
  updated_at: string;
}

export interface DiscordSettings {
  bot_token: string;
  guild_id: string;
  announcement_role_id?: string;
  mention_everyone?: boolean;
  event_duration_minutes?: number;
  match_reminder_minutes?: number;
  player_reminder_minutes?: number;
  announcer_voice?: string;
  voice_announcements_enabled?: boolean;
  signup_dm_enabled?: boolean;
  commander_dm_enabled?: boolean;
}

// Match progress constants
export const MATCH_FLOW_STEPS = {
  created: { name: 'Creation', progress: 20 },
  gather: { name: 'Gather', progress: 40 },
  assign: { name: 'Assign', progress: 60 },
  battle: { name: 'Battle', progress: 80 },
  complete: { name: 'Complete', progress: 100 },
  cancelled: { name: 'Cancelled', progress: 0 }
} as const;

// Tournament progress constants
export const TOURNAMENT_FLOW_STEPS = {
  created: { name: 'Setup', progress: 20 },
  gather: { name: 'Signups', progress: 40 },
  assign: { name: 'Bracket', progress: 60 },
  battle: { name: 'Matches', progress: 80 },
  complete: { name: 'Complete', progress: 100 },
  cancelled: { name: 'Cancelled', progress: 0 }
} as const;

// Tournament format types
export type TournamentFormat = 'single-elimination' | 'double-elimination' | 'cumulative-points';

// Tournament status types  
export type TournamentStatus = 'created' | 'gather' | 'assign' | 'battle' | 'complete' | 'cancelled';

/** A match participant as returned by `GET /api/matches/:id/participants`. */
export interface MatchParticipant {
  id: string;
  match_id?: string;
  user_id: string;
  discord_user_id?: string | null;
  username: string;
  avatar_url?: string | null; // Discord avatar URL
  /** ISO-8601 timestamp. */
  joined_at: string;
  signup_data?: Record<string, unknown> | null;
  team_id?: string | null;
  receives_map_codes?: boolean;
  /** Derived from the participant's team: team_order 0 -> 'blue', 1 -> 'red', reserve team -> 'reserve', otherwise null. */
  team_assignment?: 'blue' | 'red' | 'reserve' | null;
}

/** One `match_games` row as returned by `GET /api/matches/:id/games` (map/mode fields and the result summary are joined in by the API). */
export interface MatchGame {
  id: string;
  match_id: string;
  round: number;
  map_id: string | null;
  status: 'pending' | 'ongoing' | 'completed';
  started_at: string | null;
  completed_at: string | null;
  notes: string;
  created_at: string;
  updated_at: string;
  discord_notified: boolean;
  map_name?: string;
  image_url?: string;
  mode_id?: string;
  mode_scoring_type?: 'Normal' | 'FFA' | 'Position';
  /** Result summary derived from `match_game_placements`: 'team1', 'team2' or 'draw' (Normal modes). */
  winner_id?: string;
  /** FFA modes: the winning `match_participants.id`. */
  participant_winner_id?: string;
  is_ffa_mode: boolean;
  /** Position modes: JSON string `{participantId: position}`. */
  position_results?: string;
  /** Position modes: JSON string `{participantId: points}`. */
  points_awarded?: string;
}

// Match game result (used in detail views)
export interface MatchGameResult {
  id: string;
  match_id: string;
  round: number;
  map_id: string;
  map_name: string;
  winner_id?: string;
  status: 'pending' | 'ongoing' | 'completed';
}

// Signup form field definition
export interface SignupField {
  id: string;
  label: string;
  type: string;
}

// Signup form configuration
export interface SignupConfig {
  fields: SignupField[];
}

// Match with joined game data (used in detail/info panel views)
export interface MatchWithGameDetails extends Omit<Match, 'created_at' | 'updated_at' | 'start_date' | 'end_date'> {
  game_name?: string;
  game_icon?: string;
  game_color?: string;
  map_codes_supported?: boolean;
  rules?: string;
  rounds?: number;
  maps?: string[];
  map_codes?: Record<string, string>;
  livestream_link?: string;
  event_image_url?: string;
  tournament_allow_match_editing?: boolean;
  stats_enabled?: boolean;
  player_notifications?: boolean;
  /** Derived from the match's game mode; drives setup, scoring and how participants are grouped. */
  scoring_type?: 'Normal' | 'FFA' | 'Position';
  created_at: string;
  updated_at: string;
  start_date?: string;
  end_date?: string;
}

/** A series a match / tournament belongs to (the "part of series" links on cards). */
export interface SeriesRef {
  id: string;
  name: string;
}

/** A row of `GET /api/matches` as the dashboards render it. */
export interface MatchListItem extends MatchWithGameDetails {
  tournament_name?: string;
  tournament_round?: number;
  tournament_bracket_type?: string;
  series?: SeriesRef[];
  participant_count?: number;
}

// Tournament with joined game data (used in detail/info panel views)
export interface TournamentWithGameDetails extends Omit<Tournament, 'created_at' | 'updated_at' | 'start_date' | 'start_time'> {
  game_name?: string;
  game_icon?: string;
  game_color?: string;
  participant_count?: number;
  event_image_url?: string;
  created_at: string;
  updated_at: string;
  start_time?: string;
  /** Present while the tournament is running: what the "next round" action would do right now. */
  progress_hint?: TournamentProgressHint | null;
}

/** A row of `GET /api/tournaments` as the dashboards render it. */
export interface TournamentListItem extends TournamentWithGameDetails {
  series?: SeriesRef[];
  has_bracket?: boolean;
}

/** A tournament team with its roster (`GET /api/tournaments/:id/teams`, the `teams` of the detail response). */
export interface TournamentTeamWithMembers extends TournamentTeam {
  members: TournamentTeamMember[];
}

/** A tournament match shaped for the bracket view (`GET /api/tournaments/:id/matches`). */
export interface BracketMatch {
  id: string;
  round: number;
  bracket_type: 'winners' | 'losers' | 'final';
  team1?: { id: string; name: string };
  team2?: { id: string; name: string };
  winner?: string;
  /** Maps won by each side so far (set once the match is in battle or complete). */
  team1_score?: number;
  team2_score?: number;
  status: 'pending' | 'ongoing' | 'complete';
  rawStatus: string;
  match_order: number;
}

/** A team placed into a first-round bracket slot. */
export interface BracketAssignment {
  position: number;
  teamId: string;
}

/** A row of the bracket standings (`GET /api/tournaments/:id/standings` for bracket formats). */
export interface TeamStanding {
  team_id: string;
  team_name: string;
  matches_played: number;
  wins: number;
  losses: number;
}

/** Mirrors `ProgressHint` from `src/lib/tournaments/progress.ts`. */
export interface TournamentProgressHint {
  canAdvance: boolean;
  /** Advancing finishes the tournament (final round / last matches of a cumulative tournament). */
  willComplete: boolean;
  /** Why it cannot advance yet. */
  reason: string | null;
}

// Data seeding types
export interface DataVersion {
  game_id: string;
  data_version: string;
  seeded_at: string;
}

// JSON file format types (for seeding)
export interface GameDataJson {
  id: string;
  name: string;
  genre: string;
  developer: string;
  releaseDate: string;
  version: string;
  dataVersion: string;
  description: string;
  minPlayers: number;
  maxPlayers: number;
  mapCodesSupported?: boolean;
  assets: {
    iconUrl: string;
  };
}

export interface ModeDataJson {
  id: string;
  name: string;
  description: string;
  teamSize?: number;
  maxTeams?: number;
  scoringType?: 'Normal' | 'FFA' | 'Position';
}

export interface MapDataJson {
  id: string;
  name: string;
  mode: string;
  imageUrl?: string;
}

// Simplified scoring system - only track match format and winner
export type MatchFormat = 'casual' | 'competitive';

// Simple match result
export interface MatchResult {
  matchId: string;
  gameId: string; // match_games.id
  /** 'team1'/'team2' for team_order 0/1; 'team' for a 3rd+ team (use winnerTeamId); 'tie' for a draw. */
  winner: 'team1' | 'team2' | 'team' | 'tie';
  winnerTeamId?: string; // match_teams.id — preferred, N-team-aware winner reference
  loserTeamId?: string; // match_teams.id — optional explicit non-winner reference (for scores)
  winnerScore?: number;
  loserScore?: number;
  participantWinnerId?: string; // For FFA modes
  isFfaMode?: boolean;
  positionResults?: Record<string, number>; // For Position modes: {participantId: position}
  isPositionMode?: boolean;
  /** Normal mode only: the map ended in a draw (no winner). */
  draw?: boolean;
  /** Explicitly re-score an already-scored game / complete match (no completion side effects). */
  rescore?: boolean;
  completedAt: Date;
}

// Map codes type
export interface MapCodes {
  [mapId: string]: string; // mapId -> code (up to 24 characters)
}

// Position-based scoring configuration
export interface PositionScoringConfig {
  type: 'Position';
  pointsPerPosition: Record<string, number>; // {"1": 25, "2": 18, ...}
}

// Position result for a single participant
export interface PositionResult {
  participantId: string;
  position: number;
  points: number;
}

// Signup field types
// Reminder types
export interface ReminderData {
  id: string;
  match_id: string;
  reminder_time: string;
  status: 'pending' | 'sent' | 'failed' | 'processed' | 'completed' | 'scheduled';
  error_message?: string;
  created_at: string;
  sent_at?: string;
  processed_at?: string;
  type: 'discord_general' | 'discord_match' | 'discord_player' | 'timed_announcement';
  description?: string;
}

// Scheduler settings types
export interface SchedulerSettings {
  id: number;
  match_check_cron: string;
  cleanup_check_cron: string;
  channel_refresh_cron: string;
  created_at: string;
  updated_at: string;
}

// === Scorecard Stats Types ===

export interface GameStatDefinition {
  id: string;
  game_id: string;
  name: string;
  display_name: string;
  stat_type: string;
  category?: string;
  sort_order: number;
  is_primary: boolean;
  format?: string;
  chart_type?: string;
}

export interface ScorecardSubmission {
  id: string;
  match_id: string;
  match_game_id: string;
  submitted_by_participant_id?: string;
  submitted_by_discord_user_id?: string;
  team_side: 'blue' | 'red';
  screenshot_url: string;
  discord_message_id?: string;
  ai_raw_response?: string;
  ai_extraction_status: 'pending' | 'processing' | 'completed' | 'failed' | 'retrying';
  ai_error_message?: string;
  ai_processing_log?: Array<{ message: string; ts: string }> | null;
  review_status: 'pending' | 'approved' | 'rejected' | 'auto_approved';
  reviewed_at?: string;
  created_at: string;
  updated_at: string;
}

export interface ScorecardPlayerStat {
  id: string;
  submission_id: string;
  match_id: string;
  match_game_id: string;
  participant_id?: string;
  extracted_player_name: string;
  team_side?: 'blue' | 'red';
  stats_json: Record<string, number>;
  assignment_status: 'unassigned' | 'assigned' | 'confirmed';
  confidence_score?: number;
  created_at: string;
  updated_at: string;
}

export interface MatchPlayerStats {
  id: string;
  match_id: string;
  participant_id: string;
  total_stats_json: Record<string, number>;
  maps_played: number;
  stat_image_url?: string;
  stat_image_sent: boolean;
  created_at: string;
  updated_at: string;
}

/** One participant's stats on one map (`GET /api/matches/:id/stats/per-map`). */
export interface PerMapStatRow {
  match_game_id: string;
  participant_id: string;
  stats_json: Record<string, number>;
}

export interface StatsSettings {
  enabled: boolean;
  ai_provider: string;
  ai_api_key?: string;
  ai_model: string;
  both_sides_required: boolean;
  auto_advance_on_match: boolean;
}

export interface ScorecardDmMessage {
  id: string;
  match_id: string;
  match_game_id: string;
  discord_user_id: string;
  discord_message_id: string;
  participant_id?: string;
  team_side?: 'blue' | 'red';
  created_at: string;
}

export interface AIExtractionResult {
  players: Array<{
    playerName: string;
    teamSide?: 'blue' | 'red' | 'unknown';
    position?: number;
    stats: Record<string, number>;
    confidence: number;
  }>;
  /** Populated by the extractor for FFA/Position modes; maps playerName → position */
  playerPositions?: Record<string, number>;
  mapName?: string;
  gameResult?: {
    team1Score?: number;
    team2Score?: number;
    winner?: 'team1' | 'team2';
  };
}

// Activity Feed types
export type FeedEventType =
  | 'match_created'
  | 'tournament_created'
  | 'match_phase_changed'
  | 'tournament_phase_changed'
  | 'match_started'
  | 'tournament_started'
  | 'match_scoring_required'
  | 'scorecard_player_matching_required'
  | 'map_scored'
  | 'match_completed'
  | 'tournament_completed'
  | 'match_cancelled'
  | 'tournament_cancelled'
  | 'series_created'
  | 'series_phase_changed'
  | 'series_started'
  | 'series_stage_completed'
  | 'series_completed'
  | 'series_cancelled'
  | 'ai_error'
  | 'health_alert'
  | 'update_available'
  | 'backup_failed';

export type FeedPriority = 1 | 2 | 3 | 4;

export interface FeedEvent {
  id: string;
  event_type: FeedEventType;
  priority: FeedPriority;
  title: string;
  description: string | null;
  match_id: string | null;
  tournament_id: string | null;
  series_id: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

export interface FeedResponse {
  events: FeedEvent[];
  total: number;
  limit: number;
  offset: number;
}
// @vitest-environment node
/** Conditional GETs on the polled detail endpoints (match, tournament and series pages): 304 until something they show changes. */
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { getPgTestDb, setupPgTestFile } from '../../utils/pg-test-db';
import { appRequest } from '../../utils/app-request';
import { createMatch, createMatchParticipant, createTournament, seedBasicTestData } from '../../utils/pg-fixtures';
import { insertSeries, linkEvent } from '../../utils/pg-series-fixtures';
import { matchGames, matchParticipants, matches, seriesEventBatches, tournamentTeams } from '../../../lib/db/schema';

setupPgTestFile();
const pg = () => getPgTestDb();

/** GET once, then revalidate: returns the first ETag and a function that re-requests with it. */
async function revalidator(path: string) {
  const first = await appRequest(path);
  expect(first.status).toBe(200);
  const etag = first.headers.get('etag');
  expect(etag).toMatch(/^"[\w-]+"$/);
  return {
    etag: etag!,
    again: (tag = etag!) => appRequest(path, { headers: { 'If-None-Match': tag } }),
  };
}

describe('match detail endpoints', () => {
  it('answer 304 while unchanged and a new ETag after a signup, a match edit or a game change', async () => {
    const { game, mode } = await seedBasicTestData();
    const match = await createMatch(game.id, mode.id, { id: 'm_etag', status: 'battle' });
    for (const path of [`/api/matches/${match.id}`, `/api/matches/${match.id}/participants`, `/api/matches/${match.id}/games`]) {
      const r = await revalidator(path);
      expect((await r.again()).status).toBe(304);
      expect((await r.again(`W/${r.etag}`)).status).toBe(304); // compression makes ETags weak
    }

    const detail = await revalidator(`/api/matches/${match.id}`);
    const participants = await revalidator(`/api/matches/${match.id}/participants`);
    const games = await revalidator(`/api/matches/${match.id}/games`);
    expect(new Set([detail.etag, participants.etag, games.etag]).size).toBe(3); // same fingerprint, distinct per path

    const p = await createMatchParticipant(match.id, 'd1', 'Alice');
    const changed = await participants.again();
    expect(changed.status).toBe(200);
    expect(changed.data.participants.map((x: { username: string }) => x.username)).toEqual(['Alice']);

    const afterSignup = await revalidator(`/api/matches/${match.id}/participants`);
    await pg().update(matchParticipants).set({ avatar_url: 'https://cdn/x.png' }).where(eq(matchParticipants.id, p.id));
    expect((await afterSignup.again()).status).toBe(200); // a column without updated_at still moves the fingerprint

    const d2 = await revalidator(`/api/matches/${match.id}`);
    await pg().update(matches).set({ name: 'Renamed' }).where(eq(matches.id, match.id));
    expect((await d2.again()).status).toBe(200);

    const g2 = await revalidator(`/api/matches/${match.id}/games`);
    await pg().insert(matchGames).values({ id: `${match.id}_game_1`, match_id: match.id, round: 1, status: 'ongoing' });
    const gamesChanged = await g2.again();
    expect(gamesChanged.status).toBe(200);
    expect(gamesChanged.data.games).toHaveLength(1);
  });

  it('an unknown match is a plain 404 without an ETag', async () => {
    const res = await appRequest('/api/matches/nope');
    expect(res.status).toBe(404);
    expect(res.headers.get('etag')).toBeNull();
  });
});

describe('tournament page endpoints', () => {
  it('answer 304 while unchanged and change with the tournament, its teams or its matches', async () => {
    const { game, mode } = await seedBasicTestData();
    const t = await createTournament(game.id, { id: 't_etag', game_mode_id: mode.id });
    for (const path of [`/api/tournaments/${t.id}`, `/api/tournaments/${t.id}/matches`, `/api/tournaments/${t.id}/standings`]) {
      const r = await revalidator(path);
      expect((await r.again()).status).toBe(304);
    }
    const detail = await revalidator(`/api/tournaments/${t.id}`);
    await pg().insert(tournamentTeams).values({ id: 'tt1', tournament_id: t.id, team_name: 'Alpha' });
    expect((await detail.again()).status).toBe(200);

    const bracket = await revalidator(`/api/tournaments/${t.id}/matches`);
    await createMatch(game.id, mode.id, { id: 'tm1', tournament_id: t.id, status: 'battle' });
    const res = await bracket.again();
    expect(res.status).toBe(200);
    expect(res.data.count).toBe(1);
  });
});

describe('series page endpoints', () => {
  it('answer 304 while unchanged and change with events, their matches and batches', async () => {
    const { game, mode } = await seedBasicTestData();
    const s = await insertSeries({ id: 's_etag' });
    const paths = [`/api/series/${s.id}`, `/api/series/${s.id}/events`, `/api/series/${s.id}/batches`];
    for (const path of paths) {
      const r = await revalidator(path);
      expect((await r.again()).status).toBe(304);
    }

    const events = await revalidator(paths[1]);
    const match = await createMatch(game.id, mode.id, { id: 'sm1' });
    await linkEvent(s.id, 'match', match.id);
    expect((await events.again()).status).toBe(200);

    const events2 = await revalidator(paths[1]);
    await pg().update(matches).set({ status: 'complete' }).where(eq(matches.id, match.id));
    expect((await events2.again()).status).toBe(200);

    const batches = await revalidator(paths[2]);
    await pg().insert(seriesEventBatches).values({ id: 'b1', series_id: s.id, kind: 'round_robin', config: {}, status: 'planned', position: 1 });
    expect((await batches.again()).status).toBe(200);
  });
});

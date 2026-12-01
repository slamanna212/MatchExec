/**
 * `/api/games/**`: game catalogue, modes, maps (+ tournament-enabled toggles) and stat definitions.
 * Thin handlers over `src/lib/games.ts`.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { db } from '../../../lib/db';
import { logger } from '@/lib/logger';
import type { ModeDataJson } from '@/shared/types';
import {
  getGame, getGameDto, listGamesWithCounts, listMapModeCombinations, listMapsDeduplicated, listMapsForMode,
  listMapsGroupedWithModes, listModesDto, listStatDefinitions, setMapsTournamentEnabled,
} from '@/lib/games';
import { HttpError, readJsonObject } from '../http';

function parseTournamentEnabled(value: unknown): boolean | null {
  if (value === 0 || value === false) return false;
  if (value === 1 || value === true) return true;
  return null;
}

export const games = new Hono()
  .get('/', async (c) => {
    const rows = await listGamesWithCounts(db);
    c.header('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
    return c.json(rows);
  })
  .get('/:gameId', async (c) => {
    const game = await getGameDto(db, c.req.param('gameId'));
    if (!game) throw HttpError.notFound('Game not found');
    return c.json(game);
  })
  .get('/:gameId/modes', async (c) => {
    return c.json(await listModesDto(db, c.req.param('gameId')));
  })
  // Mode definition straight from the seed data on disk (setup components, etc.), not from the database.
  .get('/:gameId/modes/:modeId', async (c) => {
    const gameId = c.req.param('gameId');
    const modeId = c.req.param('modeId');
    const modesPath = path.join(process.cwd(), 'data', 'games', gameId, 'modes.json');
    let modes: ModeDataJson[];
    try {
      modes = JSON.parse(await fs.readFile(modesPath, 'utf8')) as ModeDataJson[];
    } catch (fileError) {
      logger.error(`Error reading modes file for game ${gameId}:`, fileError);
      throw HttpError.notFound(`Game '${gameId}' not found or modes data unavailable`);
    }
    const mode = modes.find((m) => m.id === modeId);
    if (!mode) throw HttpError.notFound(`Mode '${modeId}' not found in game '${gameId}'`);
    return c.json(mode);
  })
  .get('/:gameId/modes/:modeId/maps', async (c) => {
    return c.json(await listMapsForMode(db, c.req.param('gameId'), c.req.param('modeId')));
  })
  .get('/:gameId/maps', async (c) => {
    const gameId = c.req.param('gameId');
    let maps;
    if (gameId === 'cs2') {
      maps = await listMapsGroupedWithModes(db, gameId);
    } else {
      const game = await getGame(db, gameId);
      maps = game?.supports_all_modes ? await listMapsDeduplicated(db, gameId) : await listMapModeCombinations(db, gameId);
    }
    c.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    return c.json(maps);
  })
  .patch('/:gameId/maps', async (c) => {
    const gameId = c.req.param('gameId');
    const body = await readJsonObject<{ updates: unknown }>(c);

    if (!body || !Array.isArray(body.updates) || body.updates.length === 0) {
      throw HttpError.badRequest('Missing or invalid updates array');
    }
    const updates: Array<{ name: string; tournament_enabled: boolean }> = [];
    for (const item of body.updates as Array<{ name?: unknown; tournament_enabled?: unknown }>) {
      const enabled = parseTournamentEnabled(item?.tournament_enabled);
      if (typeof item?.name !== 'string' || enabled === null) {
        throw HttpError.badRequest('Each update must have name (string) and tournament_enabled (0 or 1)');
      }
      updates.push({ name: item.name, tournament_enabled: enabled });
    }

    const updated = await db.transaction((tx) => setMapsTournamentEnabled(tx, gameId, updates));
    return c.json({ success: true, updated });
  })
  .get('/:gameId/stats', async (c) => {
    return c.json(await listStatDefinitions(db, c.req.param('gameId')));
  });

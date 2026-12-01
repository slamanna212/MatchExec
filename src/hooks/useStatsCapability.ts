import { useEffect, useState } from 'react';
import { apiGet } from '@/lib/api';

export interface StatsCapability {
  /** The game defines scorecard stats (so stats collection can be offered). */
  hasStatDefs: boolean;
  /** Stats processing is enabled with an AI provider (Settings > Stats). */
  aiProvidersConfigured: boolean;
}

const NONE: StatsCapability = { hasStatDefs: false, aiProvidersConfigured: false };

/**
 * Whether stats collection is available for a game: the game has stat definitions and an AI provider is configured.
 * Both are false until loaded, while `gameId` is empty, and when either request fails.
 */
export function useStatsCapability(gameId: string | null | undefined): StatsCapability {
  const [capability, setCapability] = useState<StatsCapability>(NONE);

  useEffect(() => {
    if (!gameId) {
      setCapability(NONE);
      return undefined;
    }
    let cancelled = false;
    Promise.all([
      apiGet<unknown[]>(`/api/games/${encodeURIComponent(gameId)}/stats`).catch(() => []),
      apiGet<{ enabled?: boolean }>('/api/settings/stats').catch(() => ({ enabled: false })),
    ]).then(([defs, settings]) => {
      if (cancelled) return;
      setCapability({ hasStatDefs: Array.isArray(defs) && defs.length > 0, aiProvidersConfigured: Boolean(settings?.enabled) });
    });
    return () => { cancelled = true; };
  }, [gameId]);

  return capability;
}

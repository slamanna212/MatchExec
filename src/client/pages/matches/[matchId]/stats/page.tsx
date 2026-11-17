import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Container, Button, Stack, Skeleton, SimpleGrid, Text } from '@mantine/core';
import { IconArrowLeft, IconChartBar } from '@tabler/icons-react';
import { PageHeader } from '@/components/PageHeader';
import { MapStatCard } from '@/components/stats/MapStatCard';
import { StatsVisualization } from '@/components/stats/StatsVisualization';
import type { ScorecardSubmission } from '@/shared/types';
import { apiGet } from '@/lib/api';

interface Match {
  id: string;
  name: string;
  game_id: string;
  game_name?: string;
}

interface MatchGame {
  id: string;
  map_name?: string;
  map_id: string;
  image_url?: string;
  status: 'pending' | 'ongoing' | 'completed';
  round: number;
}

export default function MatchStatsPage() {
  const { matchId } = useParams() as { matchId: string };
  const navigate = useNavigate();
  const [match, setMatch] = useState<Match | null>(null);
  const [matchGames, setMatchGames] = useState<MatchGame[]>([]);
  const [scorecardMap, setScorecardMap] = useState<Map<string, { blue: boolean; red: boolean }>>(new Map());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      apiGet<Match>(`/api/matches/${matchId}`),
      apiGet<{ games?: MatchGame[] }>(`/api/matches/${matchId}/games`).catch(() => ({ games: [] as MatchGame[] })),
      apiGet<ScorecardSubmission[]>(`/api/matches/${matchId}/scorecard`).catch(() => [] as ScorecardSubmission[]),
    ]).then(([matchData, gamesData, scorecardData]) => {
      setMatch(matchData);
      const games = gamesData.games ?? [];
      setMatchGames(games);

      const map = new Map<string, { blue: boolean; red: boolean }>();
      for (const sub of (scorecardData || [])) {
        const entry = map.get(sub.match_game_id) ?? { blue: false, red: false };
        if (sub.team_side === 'blue') entry.blue = true;
        if (sub.team_side === 'red') entry.red = true;
        map.set(sub.match_game_id, entry);
      }
      setScorecardMap(map);
    }).finally(() => setLoading(false));
  }, [matchId]);

  if (loading) {
    return (
      <Container size="xl" py="xl">
        <Stack gap="lg">
          <Skeleton height={40} />
          <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="md">
            <Skeleton height={110} />
            <Skeleton height={110} />
            <Skeleton height={110} />
          </SimpleGrid>
          <Skeleton height={300} />
        </Stack>
      </Container>
    );
  }

  return (
    <Container size="xl" py="xl">
      <Stack gap="lg">
        <PageHeader
          icon={IconChartBar}
          title={`${match?.name || 'Match'} — Stats`}
          subtitle={match?.game_name}
          breadcrumbs={[
            { title: 'Matches', href: '/matches' },
            { title: match?.name || 'Match', href: `/matches/${matchId}` },
          ]}
          action={
            <Button
              variant="subtle"
              leftSection={<IconArrowLeft size={16} />}
              onClick={() => navigate(`/matches/${matchId}`)}
            >
              Back
            </Button>
          }
        />

        {/* Map cards — horizontal grid across the top */}
        {matchGames.length === 0 ? (
          <Text size="sm" c="dimmed">No maps configured for this match.</Text>
        ) : (
          <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="md">
            {matchGames.map(game => (
              <MapStatCard
                key={game.id}
                round={game.round}
                mapName={game.map_name}
                mapImageUrl={game.image_url}
                status={game.status}
                blueSubmitted={scorecardMap.get(game.id)?.blue ?? false}
                redSubmitted={scorecardMap.get(game.id)?.red ?? false}
                onView={() => navigate(`/matches/${matchId}/stats/${game.id}`)}
              />
            ))}
          </SimpleGrid>
        )}

        {/* Full-width stats area */}
        {match && <StatsVisualization matchId={matchId} gameId={match.game_id} games={matchGames} />}
      </Stack>
    </Container>
  );
}

import React from 'react';
import { useParams } from 'react-router';
import { Loader, Container, Center } from '@mantine/core';
import { MatchPageLayout } from '@/components/match-page-layout';
import { useMatchGames } from '@/components/match-details/useMatchGames';
import { useMatchMapDetails } from '@/components/match-details/useMatchMapDetails';
import { useMatchPageData } from '@/components/match-details/useMatchPageData';
import { MatchNotFound } from '@/components/match-details/MatchNotFound';
import { formatMapName } from '@/lib/utils/map-utils';

export default function HistoryMatchPage(): React.JSX.Element {
  const { matchId } = useParams() as { matchId: string };
  const { match, participants, reminders, signupConfig, loading, error } = useMatchPageData(matchId);
  const { matchGames, gamesLoading } = useMatchGames(match, true);
  const { mapDetails, mapNotes } = useMatchMapDetails(match?.game_id, match?.id);

  if (loading) {
    return (
      <Container>
        <Center style={{ minHeight: '400px' }}>
          <Loader size="lg" />
        </Center>
      </Container>
    );
  }

  if (error || !match) return <MatchNotFound error={error} />;

  return (
    <MatchPageLayout
      match={match}
      participants={participants}
      reminders={reminders}
      matchGames={matchGames}
      gamesLoading={gamesLoading}
      mapDetails={mapDetails}
      mapNotes={mapNotes}
      signupConfig={signupConfig}
      formatMapName={formatMapName}
      showActions={true}
      isHistory={true}
      participantsLoading={false}
      remindersLoading={false}
    />
  );
}

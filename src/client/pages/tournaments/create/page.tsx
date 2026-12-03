import { Suspense } from 'react';
import { CreateTournamentPage } from '@/components/create-tournament-page';
import { Box } from '@mantine/core';

export default function TournamentCreatePage() {
  return (
    <Suspense fallback={<Box>Loading...</Box>}>
      <CreateTournamentPage />
    </Suspense>
  );
}
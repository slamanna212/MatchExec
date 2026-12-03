import { Suspense } from 'react';
import { CreateMatchPage } from '@/components/create-match-page';
import { Box } from '@mantine/core';

export default function MatchCreatePage() {
  return (
    <Suspense fallback={<Box>Loading...</Box>}>
      <CreateMatchPage />
    </Suspense>
  );
}
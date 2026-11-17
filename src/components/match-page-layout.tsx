import type { JSX } from 'react';
import { Grid, Breadcrumbs, Anchor, Text } from '@mantine/core';
import { Link } from 'react-router';
import { MatchInfoPanel } from './match-details/MatchInfoPanel';
import { MatchContentPanel } from './match-details/MatchContentPanel';
import type { MatchGameResult, MatchWithGameDetails, ReminderData, SignupConfig } from '@/shared/types';
import type { MatchParticipant } from './match-details/useMatchPageData';
import type { MapDetail } from './match-details/useMatchMapDetails';

interface MatchPageLayoutProps {
  match: MatchWithGameDetails;
  participants: MatchParticipant[];
  reminders: ReminderData[];
  matchGames?: MatchGameResult[];
  gamesLoading?: boolean;
  mapDetails: Record<string, MapDetail>;
  mapNotes: {[key: string]: string};
  signupConfig: SignupConfig | null;
  mapCodes?: Record<string, string>;
  onMapCodeChange?: (mapId: string, code: string) => void;
  onMapCodesSave?: () => void;
  mapCodesSaving?: boolean;
  onAssignPlayers?: () => void;
  onDelete?: () => void;
  onEdit?: () => void;
  onStatusTransition?: (newStatus: string) => void;
  formatMapName: (mapId: string) => string;
  showActions?: boolean;
  isHistory?: boolean;
  participantsLoading?: boolean;
  remindersLoading?: boolean;
  showBreadcrumbs?: boolean;
}

export function MatchPageLayout({
  match,
  participants,
  reminders,
  matchGames,
  gamesLoading,
  mapDetails,
  mapNotes,
  signupConfig,
  mapCodes,
  onMapCodeChange,
  onMapCodesSave,
  mapCodesSaving,
  onAssignPlayers,
  onDelete,
  onEdit,
  onStatusTransition,
  formatMapName,
  showActions = true,
  isHistory = false,
  participantsLoading = false,
  remindersLoading = false,
  showBreadcrumbs = false
}: MatchPageLayoutProps): JSX.Element {
  const parentSection = isHistory ? 'Match History' : 'Matches';
  const parentHref = isHistory ? '/matches/history' : '/matches';

  return (
    <div className="container mx-auto py-6 pl-2 pr-2">
      {showBreadcrumbs && (
        <>
          <Breadcrumbs mb="xs" visibleFrom="sm" style={{ marginLeft: '0.5rem' }}>
            <Anchor size="sm" c="dimmed" component={Link} to={parentHref}>{parentSection}</Anchor>
            <Text size="sm">{match.name}</Text>
          </Breadcrumbs>
          <Anchor
            component={Link}
            to={parentHref}
            size="sm"
            c="dimmed"
            hiddenFrom="sm"
            style={{ display: 'block', marginBottom: '0.5rem', marginLeft: '0.5rem' }}
          >
            ← {parentSection}
          </Anchor>
        </>
      )}
      <Grid gap="lg">
        {/* Left column - 33% width on desktop, full width on mobile */}
        <Grid.Col span={{ base: 12, sm: 12, md: 4, lg: 4 }} pl={{ base: 'md', md: 0 }}>
          <MatchInfoPanel
            match={match}
            mapDetails={mapDetails}
            mapNotes={mapNotes}
            matchGames={matchGames}
            gamesLoading={gamesLoading}
            formatMapName={formatMapName}
            showActions={showActions}
            isHistory={isHistory}
            onAssignPlayers={onAssignPlayers}
            onDelete={onDelete}
            onEdit={onEdit}
            onStatusTransition={onStatusTransition}
          />
        </Grid.Col>

        {/* Right column - 67% width on desktop, full width on mobile */}
        <Grid.Col span={{ base: 12, sm: 12, md: 8, lg: 8 }} pr={{ base: 'md', md: 0 }}>
          <MatchContentPanel
            match={match}
            participants={participants}
            reminders={reminders}
            mapDetails={mapDetails}
            mapNotes={mapNotes}
            signupConfig={signupConfig}
            formatMapName={formatMapName}
            matchGames={matchGames}
            gamesLoading={gamesLoading}
            mapCodes={mapCodes}
            onMapCodeChange={onMapCodeChange}
            onMapCodesSave={onMapCodesSave}
            mapCodesSaving={mapCodesSaving}
            participantsLoading={participantsLoading}
            remindersLoading={remindersLoading}
          />
        </Grid.Col>
      </Grid>
    </div>
  );
}

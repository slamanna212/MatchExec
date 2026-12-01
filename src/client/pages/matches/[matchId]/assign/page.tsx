import { logger } from '@/lib/logger/client';
import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  Container,
  Stack,
  Group,
  Text,
  Anchor,
  Loader,
  Center,
  Alert,
  Button,
  Card,
  Grid,
  Badge,
  Divider,
  ActionIcon,
} from '@mantine/core';
import { IconUsers, IconAlertCircle, IconMapRoute } from '@tabler/icons-react';
import { PageHeader } from '@/components/PageHeader';
import { TeamLogoControl } from '@/components/shared/team-logo';
import { showError } from '@/lib/notifications';
import { SetupPhase, type SetupData } from '@/components/setup/setup-phase';
import { AssignParticipantCard } from '@/components/assign/AssignParticipantCard';
import { ApiError, apiGet, apiPost, apiPut, errorMessage } from '@/lib/api';

interface SignupField {
  id: string;
  label: string;
  type: 'text' | 'select' | 'number';
  required?: boolean;
  options?: string[];
  placeholder?: string;
}

interface SignupConfig {
  id: string;
  name: string;
  fields: SignupField[];
  created_at: string;
  updated_at: string;
}

interface MatchParticipant {
  id: string;
  user_id: string;
  username: string;
  avatar_url?: string | null;
  joined_at: string;
  signup_data: Record<string, unknown>;
  team_id?: string | null;
  receives_map_codes?: boolean;
}

interface MatchTeam {
  id: string;
  team_name: string;
  team_color?: string;
  logo_url?: string | null;
  team_order: number;
  is_reserve: boolean;
}

interface MatchData {
  id: string;
  name: string;
  status: string;
  map_codes_supported?: boolean;
  scoring_type?: 'Normal' | 'FFA' | 'Position';
  setup_components?: string[] | null;
}

const TEAM_COLORS = ['blue', 'red', 'green', 'orange', 'grape', 'cyan', 'yellow', 'pink'];

export default function AssignPage() {
  const { matchId } = useParams() as { matchId: string };
  const navigate = useNavigate();

  const [match, setMatch] = useState<MatchData | null>(null);
  const [participants, setParticipants] = useState<MatchParticipant[]>([]);
  const [teams, setTeams] = useState<MatchTeam[]>([]);
  const [signupConfig, setSignupConfig] = useState<SignupConfig | null>(null);
  const [mapCodesSupported, setMapCodesSupported] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [setupData, setSetupData] = useState<SetupData>({});
  const [draggedParticipant, setDraggedParticipant] = useState<string | null>(null);
  const [isMobile, setIsMobile] = useState(false);

  const scoringType = match?.scoring_type ?? 'Normal';

  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 768);
    };

    checkMobile();
    window.addEventListener('resize', checkMobile);

    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);

        let matchData: MatchData;
        try {
          matchData = await apiGet<MatchData>(`/api/matches/${matchId}`, 'Failed to load match');
        } catch (err) {
          setError(err instanceof ApiError && err.status === 404 ? 'Match not found' : 'Failed to load match');
          return;
        }
        setMatch(matchData);
        setMapCodesSupported(matchData.map_codes_supported || false);

        // Normal mode needs participants + match_teams to render the
        // team-assignment board. FFA/Position render via SetupPhase, which
        // fetches its own participant list.
        if ((matchData.scoring_type ?? 'Normal') === 'Normal') {
          const [data, teamsData] = await Promise.all([
            apiGet<{ participants: MatchParticipant[]; signupConfig?: SignupConfig | null }>(`/api/matches/${matchId}/participants`).catch(() => null),
            apiGet<{ teams?: MatchTeam[] }>(`/api/matches/${matchId}/teams`).catch(() => null),
          ]);

          if (data) {
            setParticipants(data.participants.map((p) => ({
              ...p,
              receives_map_codes: p.receives_map_codes || false
            })));
            if (data.signupConfig) {
              setSignupConfig(data.signupConfig);
            }
          }

          if (teamsData) {
            setTeams(teamsData.teams ?? []);
          }
        }
      } catch (err) {
        logger.error('Error loading assign page:', err);
        setError('An error occurred while loading the assignment interface');
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [matchId]);

  const activeTeams = useMemo(() => teams.filter(t => !t.is_reserve).sort((a, b) => a.team_order - b.team_order), [teams]);
  const reserveTeam = useMemo(() => teams.find(t => t.is_reserve), [teams]);

  const handleTeamChange = useCallback((participantId: string, newTeamId: string) => {
    setParticipants(prev =>
      prev.map(p =>
        p.id === participantId
          ? { ...p, team_id: newTeamId }
          : p
      )
    );
  }, []);

  const handleMapCodesToggle = useCallback((participantId: string) => {
    setParticipants(prev =>
      prev.map(p =>
        p.id === participantId
          ? { ...p, receives_map_codes: !p.receives_map_codes }
          : p
      )
    );
  }, []);

  const handleDragStart = (e: React.DragEvent, participantId: string) => {
    e.dataTransfer.setData('text/plain', participantId);
    e.dataTransfer.effectAllowed = 'move';
    setDraggedParticipant(participantId);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDrop = (e: React.DragEvent, targetTeamId: string) => {
    e.preventDefault();
    const participantId = e.dataTransfer.getData('text/plain');
    if (participantId) {
      handleTeamChange(participantId, targetTeamId);
    }
    setDraggedParticipant(null);
  };

  const handleDragEnd = () => {
    setDraggedParticipant(null);
  };

  const handleSetupChange = useCallback((data: SetupData) => {
    setSetupData(prev => ({ ...prev, ...data }));
  }, []);

  const handleSetupContinue = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const payload: SetupData = scoringType === 'Position' ? setupData : {};
      if (Object.keys(payload).length > 0) {
        await apiPut(`/api/matches/${matchId}/setup`, payload, 'Failed to save setup');
      }
      navigate(`/matches/${matchId}`);
    } catch (err) {
      logger.error('Error saving setup:', err);
      setSaveError(errorMessage(err, 'An error occurred while saving the setup'));
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const teamAssignments = participants.map(p => ({
        participantId: p.id,
        teamId: p.team_id ?? reserveTeam?.id,
        receives_map_codes: p.receives_map_codes || false
      }));

      await apiPost(`/api/matches/${matchId}/assign-teams`, { teamAssignments }, 'Failed to save team assignments');
      navigate(`/matches/${matchId}`);
    } catch (err) {
      logger.error('Error saving team assignments:', err);
      setSaveError(errorMessage(err, 'An error occurred while saving team assignments'));
    } finally {
      setSaving(false);
    }
  };

  const getTeamParticipants = (teamId: string | undefined) => {
    return participants.filter(p => (p.team_id ?? reserveTeam?.id) === teamId);
  };

  const getTeamColor = (teamId: string | null | undefined) => {
    if (!teamId || teamId === reserveTeam?.id) return 'gray';
    const idx = activeTeams.findIndex(t => t.id === teamId);
    return idx >= 0 ? TEAM_COLORS[idx % TEAM_COLORS.length] : 'gray';
  };

  const renderParticipantCard = (participant: MatchParticipant, index: number) => {
    const isDragging = draggedParticipant === participant.id;
    const isDragDisabled = isMobile;
    const color = getTeamColor(participant.team_id);

    return (
      <AssignParticipantCard
        key={participant.id}
        mb="sm"
        username={participant.username}
        joinedAt={participant.joined_at}
        position={index + 1}
        avatarUrl={participant.avatar_url}
        color={color}
        cardStyle={isDragging
          ? { backgroundColor: 'var(--mantine-color-gray-2)', borderColor: 'var(--mantine-color-gray-4)', opacity: 0.6 }
          : { backgroundColor: `var(--mantine-color-${color}-2)`, borderColor: `var(--mantine-color-${color}-4)` }}
        draggable={!isDragDisabled}
        onDragStart={(e) => handleDragStart(e, participant.id)}
        onDragEnd={handleDragEnd}
        action={mapCodesSupported && (
          <ActionIcon
            size="xl"
            variant="subtle"
            onClick={() => handleMapCodesToggle(participant.id)}
            title={participant.receives_map_codes ? "Will receive map codes" : "Click to receive map codes"}
            style={{
              border: 'none',
              padding: 0,
              minWidth: 'unset',
              minHeight: 'unset',
              width: 'auto',
              height: 'auto',
              backgroundColor: 'transparent',
              color: participant.receives_map_codes
                ? `var(--mantine-color-${color}-6)`
                : 'var(--mantine-color-gray-5)'
            }}
          >
            <IconMapRoute size={30} />
          </ActionIcon>
        )}
        teamValue={participant.team_id ?? reserveTeam?.id}
        teamOptions={[
          ...(reserveTeam ? [{ value: reserveTeam.id, label: 'Reserve' }] : []),
          ...activeTeams.map(t => ({ value: t.id, label: t.team_name }))
        ]}
        onTeamChange={(value) => value && handleTeamChange(participant.id, value)}
        selectWidth={140}
        signupData={participant.signup_data}
        signupConfig={signupConfig}
      />
    );
  };

  const handleTeamLogoChange = async (teamId: string, logoUrl: string | null) => {
    await apiPut(`/api/matches/${matchId}/teams/${teamId}/logo`, { logo_url: logoUrl }, 'Failed to save logo');
    setTeams((prev) => prev.map((t) => (t.id === teamId ? { ...t, logo_url: logoUrl } : t)));
  };

  const renderTeamSection = (teamId: string | undefined, title: string, color: string) => {
    const teamParticipants = getTeamParticipants(teamId);

    return (
      <Card
        shadow="xs"
        padding="lg"
        radius="md"
        withBorder
        onDragOver={isMobile ? undefined : handleDragOver}
        onDrop={isMobile || !teamId ? undefined : (e) => handleDrop(e, teamId)}
        style={{ minHeight: '200px' }}
      >
        <Group justify="space-between" mb="md">
          <Text size="lg" fw={600} c={color}>{title}</Text>
          <Badge size="lg" color={color} variant="light">
            {teamParticipants.length}
          </Badge>
        </Group>

        {teamId && (
          <Group mb="md">
            <TeamLogoControl
              logoUrl={teams.find((t) => t.id === teamId)?.logo_url}
              onChange={(url) => handleTeamLogoChange(teamId, url)}
              onError={showError}
            />
          </Group>
        )}

        <Stack gap="sm">
          {teamParticipants.length === 0 ? (
            <Text size="sm" c="dimmed" ta="center" py="xl">
              No players assigned
            </Text>
          ) : (
            teamParticipants.map((participant, index) =>
              renderParticipantCard(participant, index)
            )
          )}
        </Stack>
      </Card>
    );
  };

  if (loading) {
    return (
      <Container>
        <Center style={{ minHeight: '400px' }}>
          <Stack align="center" gap="md">
            <Loader size="lg" />
            <Text c="dimmed">Loading assignment interface...</Text>
          </Stack>
        </Center>
      </Container>
    );
  }

  if (error || !match) {
    return (
      <Container size="md" py="xl">
        <Stack gap="md">
          <Alert color="red" icon={<IconAlertCircle size={16} />}>
            {error || 'Match not found'}
          </Alert>
          <Anchor onClick={() => navigate('/matches')} style={{ cursor: 'pointer' }}>
            ← Back to Matches
          </Anchor>
        </Stack>
      </Container>
    );
  }

  // FFA / Position: no team assignment needed — dispatch to the scoring_type-aware
  // setup components (confirm participants, grid order, qualifying, etc).
  if (scoringType !== 'Normal') {
    return (
      <Container size="lg" py="xl">
        <Stack gap="lg">
          <PageHeader
            icon={IconUsers}
            title={match.name}
            subtitle={scoringType === 'FFA' ? 'Confirm participants' : 'Race setup'}
            breadcrumbs={[{ title: 'Matches', href: '/matches' }, { title: match.name, href: `/matches/${matchId}` }]}
          />

          <SetupPhase matchId={matchId} setupComponents={match.setup_components ?? undefined} onSetupChange={handleSetupChange} />

          {saveError && (
            <Alert color="red" icon={<IconAlertCircle size={16} />}>{saveError}</Alert>
          )}

          <Divider />

          <Group justify="flex-end">
            <Button onClick={handleSetupContinue} loading={saving}>
              Continue
            </Button>
          </Group>
        </Stack>
      </Container>
    );
  }

  const columnSpan = activeTeams.length > 0 ? Math.max(3, Math.floor(12 / (activeTeams.length + 1))) : 4;

  return (
    <Container size="xl" py="xl">
      <Stack gap="lg">
        <PageHeader
          icon={IconUsers}
          title={match.name}
          subtitle="Assign players to teams"
          breadcrumbs={[{ title: 'Matches', href: '/matches' }, { title: match.name, href: `/matches/${matchId}` }]}
        />

        <Text size="sm" c="dimmed">
          Use the dropdown or drag players between columns to assign them to a team or Reserve.
        </Text>

        {/* Desktop Layout */}
        <div className="hidden md:block">
          <Grid>
            <Grid.Col span={columnSpan}>
              {renderTeamSection(reserveTeam?.id, 'Reserve', 'gray')}
            </Grid.Col>
            {activeTeams.map((team, idx) => (
              <Grid.Col span={columnSpan} key={team.id}>
                {renderTeamSection(team.id, team.team_name, TEAM_COLORS[idx % TEAM_COLORS.length])}
              </Grid.Col>
            ))}
          </Grid>
        </div>

        {/* Mobile Layout */}
        <div className="block md:hidden">
          <Stack gap="lg">
            {renderTeamSection(reserveTeam?.id, 'Reserve', 'gray')}
            {activeTeams.map((team, idx) => (
              <div key={team.id}>
                {renderTeamSection(team.id, team.team_name, TEAM_COLORS[idx % TEAM_COLORS.length])}
              </div>
            ))}
          </Stack>
        </div>

        {saveError && (
          <Alert color="red" icon={<IconAlertCircle size={16} />} withCloseButton onClose={() => setSaveError(null)}>
            {saveError}
          </Alert>
        )}

        <Divider />

        <Group justify="space-between">
          <Button
            variant="outline"
            onClick={() => navigate(`/matches/${matchId}`)}
            disabled={saving}
          >
            Back to Match
          </Button>
          <Button
            onClick={handleSave}
            loading={saving}
          >
            Save Team Assignments
          </Button>
        </Group>
      </Stack>
    </Container>
  );
}

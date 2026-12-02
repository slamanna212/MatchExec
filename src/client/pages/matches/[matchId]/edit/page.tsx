import { useState, useEffect, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  Container,
  Stack,
  TextInput,
  Textarea,
  Select,
  Button,
  Group,
  Text,
  Card,
  Loader,
  Center,
  Modal,
  Checkbox,
  Divider
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { logger } from '@/lib/logger/client';
import { showError, notificationHelper } from '@/lib/notifications';
import { IconPencil } from '@tabler/icons-react';
import { PageHeader } from '@/components/PageHeader';
import type { GameMode, GameMapWithMode, SelectedMapCard } from '@/components/create-match/useMatchForm';
import { lockedScoringType } from '@/components/create-match/mode-options';
import { MapSelector } from '@/components/create-match/MapSelector';
import { SelectedMapsList } from '@/components/create-match/SelectedMapsList';
import { cleanMapId, formatMapName, indexMapsWithModeVariants } from '@/lib/utils/map-utils';
import { useStatsCapability } from '@/hooks/useStatsCapability';
import { apiGet, apiPut, errorMessage } from '@/lib/api';
import { fromLocalDateTimeInputs, toLocalDateTimeInputs } from '@/lib/format-date';

interface MatchData {
  id: string;
  name: string;
  description?: string;
  game_id: string;
  game_name?: string;
  start_date?: string;
  rules?: string;
  rounds?: number;
  livestream_link?: string;
  maps?: string[];
  status: string;
  tournament_allow_match_editing?: boolean;
  stats_enabled?: boolean;
  player_notifications?: boolean;
}

interface MapDetail {
  id: string;
  name: string;
  imageUrl?: string;
  modeName?: string;
  /** GET /api/games/:id/maps sends modeId; mode-variant rows from indexMapsWithModeVariants carry mode_id. */
  modeId?: string | null;
  mode_id?: string;
}

function findMapDetail(
  mapId: string,
  mapsById: Record<string, MapDetail>,
  mapsByBaseId: Record<string, MapDetail[]>
): MapDetail | undefined {
  if (mapsById[mapId]) return mapsById[mapId];
  const baseId = cleanMapId(mapId);
  if (mapsById[baseId]) return mapsById[baseId];
  const parts = baseId.split('-');
  for (let i = parts.length - 1; i >= 1; i--) {
    const candidates = mapsByBaseId[parts.slice(0, i + 1).join('-')];
    if (candidates && candidates.length > 0) return candidates[0];
  }
  return undefined;
}

function resolveMapMode(
  mapId: string,
  mapDetail: MapDetail | undefined,
  modes: GameMode[]
): { modeId: string; modeName: string } {
  const modeName = mapDetail?.modeName || '';
  const modeId = mapDetail?.mode_id || mapDetail?.modeId || modes.find(m => m.name === modeName)?.id || '';
  if (modeName || modes.length === 0) return { modeId, modeName };
  const modeCandidate = modes.find(m => mapId.includes(m.id));
  if (modeCandidate) return { modeId: modeCandidate.id, modeName: modeCandidate.name };
  if (!mapId.match(/^[^-]+-[^-]+/)) {
    return { modeId: modes[0]?.id || '', modeName: modes[0]?.name || '' };
  }
  return { modeId: modes[0].id, modeName: modes[0].name };
}

export default function EditMatchPage() {
  const { matchId } = useParams() as { matchId: string };
  const navigate = useNavigate();

  const [match, setMatch] = useState<MatchData | null>(null);
  const [loading, setLoading] = useState(true);

  // Form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [rules, setRules] = useState<string>('casual');
  const [livestreamLink, setLivestreamLink] = useState('');
  const [statsEnabled, setStatsEnabled] = useState(false);
  const [playerNotifications, setPlayerNotifications] = useState(true);
  const { hasStatDefs, aiProvidersConfigured } = useStatsCapability(match?.game_id);
  const [saving, setSaving] = useState(false);

  // Map state
  const [selectedMaps, setSelectedMaps] = useState<SelectedMapCard[]>([]);
  const [showMapSelector, setShowMapSelector] = useState(false);
  const [mapModalOpen, { open: openMapModal, close: closeMapModal }] = useDisclosure(false);

  // Map selection data
  const [availableModes, setAvailableModes] = useState<GameMode[]>([]);
  const [currentGameSupportsAllModes, setCurrentGameSupportsAllModes] = useState(false);
  const [allMaps, setAllMaps] = useState<GameMapWithMode[]>([]);
  const [mapsForMode, setMapsForMode] = useState<GameMapWithMode[]>([]);
  const [selectedMode, setSelectedMode] = useState('');
  const [loadingMaps, setLoadingMaps] = useState(false);

  const loadGameData = useCallback(async (gameId: string) => {
    try {
      const [gameInfo, modes] = await Promise.all([
        apiGet<{ supportsAllModes?: boolean }>(`/api/games/${gameId}`).catch(() => null),
        apiGet<GameMode[]>(`/api/games/${gameId}/modes`),
      ]);
      const supportsAllModes = Boolean(gameInfo?.supportsAllModes);
      setCurrentGameSupportsAllModes(supportsAllModes);
      setAvailableModes(modes);
      if (supportsAllModes) setAllMaps(await apiGet<GameMapWithMode[]>(`/api/games/${gameId}/maps`));
    } catch (error) {
      logger.error('Error loading game data:', error);
    }
  }, []);

  const convertMapsToCards = useCallback(async (mapIds: string[], gameId: string, modes: GameMode[]): Promise<SelectedMapCard[]> => {
    try {
      const allMapsData = await apiGet<MapDetail[]>(`/api/games/${gameId}/maps`);

      // Includes the mode-specific ids the (name-deduplicated) maps endpoint does not list, e.g. `battleisland-standard`.
      const mapsById: Record<string, MapDetail> = indexMapsWithModeVariants(allMapsData, modes);

      // Also build a lookup by base ID (without mode suffix)
      const mapsByBaseId: Record<string, MapDetail[]> = {};
      allMapsData.forEach(m => {
        const baseId = m.id.replace(/-[^-]+$/, '');
        if (!mapsByBaseId[baseId]) mapsByBaseId[baseId] = [];
        mapsByBaseId[baseId].push(m);
      });

      return mapIds.map((mapId) => {
        const mapDetail = findMapDetail(mapId, mapsById, mapsByBaseId);
        const { modeId, modeName } = resolveMapMode(mapId, mapDetail, modes);
        return {
          id: mapId,
          name: mapDetail?.name || formatMapName(mapId),
          modeId,
          modeName,
          imageUrl: mapDetail?.imageUrl
        };
      });
    } catch (error) {
      logger.error('Error converting maps:', error);
      return [];
    }
  }, []);

  useEffect(() => {
    const fetchMatch = async () => {
      try {
        const data = await apiGet<MatchData>(`/api/matches/${matchId}`).catch(() => null);
        if (!data) {
          showError('Match not found');
          navigate('/matches');
          return;
        }

        if (['battle', 'complete', 'cancelled'].includes(data.status)) {
          showError('Match cannot be edited once it has started');
          navigate(`/matches/${matchId}`);
          return;
        }

        if (data.tournament_allow_match_editing === false) {
          showError('Match editing is disabled for this tournament');
          navigate(`/matches/${matchId}`);
          return;
        }

        setMatch(data);
        setName(data.name || '');
        setDescription(data.description || '');
        setRules(data.rules || 'casual');
        setLivestreamLink(data.livestream_link || '');
        setStatsEnabled(data.stats_enabled === true);
        setPlayerNotifications(data.player_notifications !== false);

        // Stored as a UTC instant; the inputs show the viewer's local wall-clock time.
        const inputs = toLocalDateTimeInputs(data.start_date);
        setDate(inputs.date);
        setTime(inputs.time);

        // Load game data and convert maps
        await loadGameData(data.game_id);

        if (data.maps && data.maps.length > 0) {
          const modes = await apiGet<GameMode[]>(`/api/games/${data.game_id}/modes`).catch(() => []);
          const cards = await convertMapsToCards(data.maps, data.game_id, modes);
          setSelectedMaps(cards);
        }
      } catch (error) {
        logger.error('Error fetching match:', error);
        showError('Failed to load match');
      } finally {
        setLoading(false);
      }
    };

    fetchMatch();
  }, [matchId, navigate, loadGameData, convertMapsToCards]);

  const handleModeSelect = async (modeId: string) => {
    if (!match) return;
    setSelectedMode(modeId);
    setLoadingMaps(true);
    try {
      setMapsForMode(await apiGet<GameMapWithMode[]>(`/api/games/${match.game_id}/modes/${modeId}/maps`));
    } catch (error) {
      logger.error('Error loading maps for mode:', error);
    } finally {
      setLoadingMaps(false);
    }
  };

  const handleMapSelect = (map: GameMapWithMode) => {
    const uniqueId = `${map.id}-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`; // NOSONAR: non-security internal ID generation
    setSelectedMaps(prev => [...prev, {
      id: uniqueId,
      name: map.name,
      modeId: map.mode_id || selectedMode,
      modeName: map.modeName || availableModes.find(m => m.id === selectedMode)?.name || '',
      imageUrl: map.imageUrl
    }]);
    setShowMapSelector(false);
  };

  const handleFlexibleMapSelect = (map: GameMapWithMode, modeId: string) => {
    const uniqueId = `${map.id}-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`; // NOSONAR: non-security internal ID generation
    const mode = availableModes.find(m => m.id === modeId);
    setSelectedMaps(prev => [...prev, {
      id: uniqueId,
      name: map.name,
      modeId,
      modeName: mode?.name || '',
      imageUrl: map.imageUrl
    }]);
    setShowMapSelector(false);
  };

  const handleRemoveMap = (mapId: string) => {
    setSelectedMaps(prev => prev.filter(m => m.id !== mapId));
  };

  const handleOpenNoteModal = (_map: SelectedMapCard) => {
    // Notes editing not supported in edit page for simplicity
  };

  const handleSave = async () => {
    if (!name.trim()) {
      showError('Match name is required');
      return;
    }

    setSaving(true);
    const notificationId = 'match-edit-save';
    notificationHelper.loading({ id: notificationId, message: 'Saving changes...' });

    try {
      const startDate = fromLocalDateTimeInputs(date, time);

      const mapIds = selectedMaps.map(m => {
        // Strip the unique timestamp suffix added during selection to get canonical map ID
        return cleanMapId(m.id);
      });

      await apiPut(`/api/matches/${matchId}`, {
        name: name.trim(),
        description: description || null,
        startDate,
        rules,
        rounds: selectedMaps.length || null,
        livestreamLink: livestreamLink || null,
        maps: mapIds,
        statsEnabled,
        playerNotifications
      }, 'Failed to save changes');
      notificationHelper.update(notificationId, { type: 'success', message: 'Match updated successfully!' });
      navigate(`/matches/${matchId}`);
    } catch (error) {
      logger.error('Error saving match:', error);
      notificationHelper.update(notificationId, { type: 'error', message: errorMessage(error, 'An error occurred while saving') });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <Container>
        <Center style={{ minHeight: '400px' }}>
          <Loader size="lg" />
        </Center>
      </Container>
    );
  }

  if (!match) return null;

  return (
    <Container size="md" py="xl">
      <Stack gap="lg">
        <PageHeader
          icon={IconPencil}
          title="Edit Match"
          subtitle={match.name}
          breadcrumbs={[{ title: 'Matches', href: '/matches' }, { title: match.name, href: `/matches/${matchId}` }]}
        />

        <Card withBorder padding="lg" shadow="sm">
          <Stack gap="md">
            <TextInput
              label="Event Name"
              placeholder="Enter match name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />

            <Textarea
              label="Description"
              placeholder="Enter match description (optional)"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
            />

            <Group grow>
              <TextInput
                label="Date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
              <TextInput
                label="Time"
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                step="60"
              />
            </Group>

            <Select
              label="Rules Type"
              value={rules}
              onChange={(value) => setRules(value || 'casual')}
              data={[
                { value: 'casual', label: 'Casual' },
                { value: 'competitive', label: 'Competitive' }
              ]}
            />

            <TextInput
              label="Livestream Link"
              placeholder="https://twitch.tv/... (optional)"
              value={livestreamLink}
              onChange={(e) => setLivestreamLink(e.target.value)}
            />

            <Divider
              label={
                <Text size="xs" fw={500} c="dimmed" tt="uppercase" style={{ letterSpacing: '0.06em' }}>
                  Options
                </Text>
              }
              labelPosition="left"
            />

            <Stack gap="sm">
              <Checkbox
                label="Player Notifications"
                description="Send Discord DMs to registered players before match starts"
                checked={playerNotifications}
                onChange={(e) => setPlayerNotifications(e.currentTarget.checked)}
              />

              {hasStatDefs && (
                <Checkbox
                  label="Enable Stats Collection"
                  description="Upload scorecards after each map to extract player stats with AI"
                  checked={statsEnabled}
                  onChange={(e) => setStatsEnabled(e.currentTarget.checked)}
                  disabled={!aiProvidersConfigured}
                />
              )}
            </Stack>
          </Stack>
        </Card>

        <Card withBorder padding="lg" shadow="sm">
          <Stack gap="md">
            <Group justify="space-between" align="center">
              <Text fw={500}>Maps</Text>
              <Button variant="light" color="blue" size="sm" onClick={openMapModal}>
                Change Maps
              </Button>
            </Group>

            {selectedMaps.length === 0 ? (
              <Text size="sm" c="dimmed">No maps selected</Text>
            ) : (
              <SelectedMapsList
                selectedMaps={selectedMaps}
                showMapSelector={false}
                supportsAllModes={currentGameSupportsAllModes}
                onRemoveMap={handleRemoveMap}
                onOpenNoteModal={handleOpenNoteModal}
                onAddMapClick={openMapModal}
              />
            )}
          </Stack>
        </Card>

        <Group justify="space-between">
          <Button variant="outline" onClick={() => navigate(`/matches/${matchId}`)}>
            Cancel
          </Button>
          <Button onClick={handleSave} loading={saving} disabled={!name.trim()}>
            Save Changes
          </Button>
        </Group>
      </Stack>

      {/* Map Selection Modal */}
      <Modal
        opened={mapModalOpen}
        onClose={() => { closeMapModal(); setShowMapSelector(false); }}
        title="Change Maps"
        size="xl"
      >
        <Stack gap="md">
          <SelectedMapsList
            selectedMaps={selectedMaps}
            showMapSelector={showMapSelector}
            supportsAllModes={currentGameSupportsAllModes}
            onRemoveMap={handleRemoveMap}
            onOpenNoteModal={handleOpenNoteModal}
            onAddMapClick={() => setShowMapSelector(true)}
          />

          {showMapSelector && (
            <MapSelector
              availableModes={availableModes}
              currentGameSupportsAllModes={currentGameSupportsAllModes}
              allMaps={allMaps}
              mapsForMode={mapsForMode}
              selectedMode={selectedMode}
              loadingMaps={loadingMaps}
              lockedScoringType={lockedScoringType(selectedMaps, availableModes)}
              onModeSelect={handleModeSelect}
              onMapSelect={handleMapSelect}
              onFlexibleMapSelect={handleFlexibleMapSelect}
              onCancel={() => setShowMapSelector(false)}
            />
          )}

          <Group justify="flex-end">
            <Button onClick={() => { closeMapModal(); setShowMapSelector(false); }}>
              Done
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Container>
  );
}

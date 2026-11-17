import { useState, useEffect } from 'react';
import type { JSX } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Container, Stack, ActionIcon, Stepper } from '@mantine/core';
import { IconArrowLeft, IconDeviceGamepad2, IconCalendar, IconBell, IconMap, IconSwords } from '@tabler/icons-react';
import { PageHeader } from './PageHeader';
import { showError, showSuccess } from '@/lib/notifications';
import { logger } from '@/lib/logger/client';
import { MapNoteModal } from './map-note-modal';

import { useMatchForm, type GameWithIcon, type GameMode, type GameMapWithMode, type SelectedMapCard } from './create-match/useMatchForm';
import { buildMatchPayload, saveMapNotes, startMatchSignups } from './create-match/match-helpers';
import { GameSelectionStep } from './create-match/GameSelectionStep';
import { EventInfoStep } from './create-match/EventInfoStep';
import { AnnouncementsStep } from './create-match/AnnouncementsStep';
import { MapConfigurationStep } from './create-match/MapConfigurationStep';
import { useStatsCapability } from '@/hooks/useStatsCapability';
import { useImageUpload } from '@/hooks/useImageUpload';
import { apiGet, apiPost, errorMessage } from '@/lib/api';

export function CreateMatchPage(): JSX.Element {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const currentStep = parseInt(searchParams.get('step') || '1');

  const {
    formData,
    selectedMaps,
    imagePreview,
    startSignups,
    updateFormData,
    clearFormData,
    addMap,
    removeMap,
    updateMapNote,
    setImagePreview,
    setStartSignups,
  } = useMatchForm();

  const [games, setGames] = useState<GameWithIcon[]>([]);
  const [loadingMaps, setLoadingMaps] = useState(false);
  const [availableModes, setAvailableModes] = useState<GameMode[]>([]);
  const [showMapSelector, setShowMapSelector] = useState(false);
  const [selectedMode, setSelectedMode] = useState<string>('');
  const [mapsForMode, setMapsForMode] = useState<GameMapWithMode[]>([]);
  const [currentGameSupportsAllModes, setCurrentGameSupportsAllModes] = useState(false);
  const [allMaps, setAllMaps] = useState<GameMapWithMode[]>([]);
  const [mapNoteModalOpen, setMapNoteModalOpen] = useState(false);
  const [selectedMapForNote, setSelectedMapForNote] = useState<SelectedMapCard | null>(null);
  const { hasStatDefs, aiProvidersConfigured } = useStatsCapability(formData.gameId);

  // Load games on mount
  useEffect(() => {
    const fetchGames = async () => {
      try {
        setGames(await apiGet<GameWithIcon[]>('/api/games'));
      } catch (error) {
        logger.error('Error fetching games:', error);
        showError('Failed to load games. Please refresh the page.');
      }
    };

    fetchGames();
  }, []);

  const navigateToStep = (step: number) => {
    const params = new URLSearchParams();
    params.set('step', step.toString());
    navigate(`/matches/create?${params.toString()}`);
  };

  const handleGameSelect = (gameId: string) => {
    updateFormData('gameId', gameId);
    navigateToStep(2);
  };

  const handleBack = () => {
    if (currentStep > 1) {
      navigateToStep(currentStep - 1);
    } else {
      clearFormData();
      navigate('/matches');
    }
  };

  const handleEventInfoNext = async () => {
    if (formData.name && formData.dateTime && formData.gameId) {
      navigateToStep(3);
    }
  };

  const handleAnnouncementsNext = async () => {
    setLoadingMaps(true);
    try {
      const selectedGame = games.find(game => game.id === formData.gameId);
      const supportsAllModes = selectedGame?.supportsAllModes || false;
      setCurrentGameSupportsAllModes(supportsAllModes);

      setAvailableModes(await apiGet<GameMode[]>(`/api/games/${formData.gameId}/modes`));

      if (supportsAllModes) {
        const maps = await apiGet<GameMapWithMode[]>(`/api/games/${formData.gameId}/maps`);
        const uniqueMaps: GameMapWithMode[] = [];
        const seenMapNames = new Set<string>();
        for (const map of maps) {
          if (!seenMapNames.has(map.name)) {
            uniqueMaps.push(map);
            seenMapNames.add(map.name);
          }
        }
        setAllMaps(uniqueMaps);
      }
    } catch (error) {
      logger.error('Error fetching game data:', error);
      showError('Failed to load game modes and maps.');
    } finally {
      setLoadingMaps(false);
    }
    navigateToStep(4);
  };

  const handleOpenNoteModal = (map: SelectedMapCard) => {
    setSelectedMapForNote(map);
    setMapNoteModalOpen(true);
  };

  const handleSaveNote = (note: string) => {
    if (selectedMapForNote) {
      updateMapNote(selectedMapForNote.id, note);
    }
  };

  const eventImage = useImageUpload(formData.eventImageUrl, (url) => {
    updateFormData('eventImageUrl', url ?? undefined);
    setImagePreview(url);
  });
  const uploadingImage = eventImage.uploading;
  const handleImageUpload = eventImage.upload;
  const handleRemoveImage = eventImage.remove;

  const handleModeSelect = async (modeId: string) => {
    setSelectedMode(modeId);
    setLoadingMaps(true);
    try {
      setMapsForMode(await apiGet<GameMapWithMode[]>(`/api/games/${formData.gameId}/modes/${modeId}/maps`));
    } catch (error) {
      logger.error('Error fetching maps for mode:', error);
    } finally {
      setLoadingMaps(false);
    }
  };

  const handleMapSelect = (map: GameMapWithMode) => {
    const mode = availableModes.find(m => m.id === selectedMode);
    if (!mode) return;

    const timestampedId = `${map.id}-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`; // NOSONAR: non-security internal ID generation
    const selectedMap: SelectedMapCard = {
      id: timestampedId,
      name: map.name,
      modeId: selectedMode,
      modeName: mode.name,
      imageUrl: map.imageUrl
    };

    addMap(selectedMap);
    resetMapSelector();
  };

  const handleFlexibleMapSelect = (map: GameMapWithMode, modeId: string) => {
    const mode = availableModes.find(m => m.id === modeId);
    if (!mode) return;

    if (!map.id) {
      logger.error('Map ID is undefined:', map);
      return;
    }

    const baseMapId = map.id.includes('-') ? map.id.replace(/-[^-]+$/, '') : map.id;
    const combinedId = `${baseMapId}-${modeId}-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`; // NOSONAR: non-security internal ID generation

    const selectedMap: SelectedMapCard = {
      id: combinedId,
      name: map.name,
      modeId: modeId,
      modeName: mode.name,
      imageUrl: map.imageUrl
    };

    addMap(selectedMap);
    resetMapSelector();
  };

  const handleAddMapClick = () => {
    setShowMapSelector(true);
    setSelectedMode('');
    setMapsForMode([]);
  };

  const resetMapSelector = () => {
    setShowMapSelector(false);
    setSelectedMode('');
    setMapsForMode([]);
  };

  const handleCreateMatch = async () => {
    try {
      const matchData = buildMatchPayload(formData);

      let newMatch: { id: string };
      try {
        newMatch = await apiPost<{ id: string }>('/api/matches', matchData, 'Failed to create match. Please try again.');
      } catch (error) {
        logger.error('Failed to create match:', error);
        showError(errorMessage(error, 'Failed to create match. Please try again.'));
        return;
      }

      try {
        await saveMapNotes(newMatch.id, selectedMaps);
      } catch {
        showError('Failed to save map notes.');
      }

      if (startSignups) {
        await startMatchSignups(newMatch.id);
      }

      clearFormData();
      showSuccess('Match created successfully!');
      navigate('/matches');

    } catch (error) {
      if (error instanceof Error && error.message === 'Missing required fields') {
        return;
      }
      logger.error('Error creating match:', error);
      showError('An error occurred while creating the match.');
    }
  };

  return (
    <Container size="md" py={{ base: "md", sm: "xl" }} px={{ base: "md", sm: "xl" }}>
      <Stack gap="md">
        {/* Header */}
        <PageHeader
          icon={IconSwords}
          title="Create Match"
          breadcrumbs={[{ title: 'Matches', href: '/matches' }]}
          docLink="https://docs.matchexec.com/docs/matches/creating-matches/"
          action={
            <ActionIcon variant="subtle" size="md" onClick={handleBack} aria-label="Go back">
              <IconArrowLeft />
            </ActionIcon>
          }
        />

        {/* Step Indicator */}
        <Stepper active={currentStep - 1} size="sm">
          <Stepper.Step icon={<IconDeviceGamepad2 size={18} />} />
          <Stepper.Step icon={<IconCalendar size={18} />} />
          <Stepper.Step icon={<IconBell size={18} />} />
          <Stepper.Step icon={<IconMap size={18} />} />
        </Stepper>

        {/* Step Content */}
        {currentStep === 1 && (
          <GameSelectionStep games={games} onGameSelect={handleGameSelect} />
        )}

        {currentStep === 2 && (
          <EventInfoStep
            formData={formData}
            imagePreview={imagePreview}
            updateFormData={updateFormData}
            onBack={handleBack}
            onNext={handleEventInfoNext}
            onImageUpload={handleImageUpload}
            onRemoveImage={handleRemoveImage}
            uploadingImage={uploadingImage}
            hasStatDefs={hasStatDefs}
            aiProvidersConfigured={aiProvidersConfigured}
          />
        )}

        {currentStep === 3 && (
          <AnnouncementsStep
            announcements={formData.announcements || []}
            updateFormData={updateFormData}
            onBack={handleBack}
            onNext={handleAnnouncementsNext}
          />
        )}

        {currentStep === 4 && (
          <MapConfigurationStep
            selectedMaps={selectedMaps}
            showMapSelector={showMapSelector}
            availableModes={availableModes}
            currentGameSupportsAllModes={currentGameSupportsAllModes}
            allMaps={allMaps}
            mapsForMode={mapsForMode}
            selectedMode={selectedMode}
            loadingMaps={loadingMaps}
            startSignups={startSignups}
            onAddMapClick={handleAddMapClick}
            onRemoveMap={removeMap}
            onOpenNoteModal={handleOpenNoteModal}
            onModeSelect={handleModeSelect}
            onMapSelect={handleMapSelect}
            onFlexibleMapSelect={handleFlexibleMapSelect}
            onCancelMapSelector={resetMapSelector}
            onBack={handleBack}
            onCreate={handleCreateMatch}
            setStartSignups={setStartSignups}
          />
        )}
      </Stack>

      <MapNoteModal
        opened={mapNoteModalOpen}
        onClose={() => setMapNoteModalOpen(false)}
        mapName={selectedMapForNote?.name || ''}
        initialNote={selectedMapForNote?.note || ''}
        onSave={handleSaveNote}
      />
    </Container>
  );
}

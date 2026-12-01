import { useState, useEffect } from 'react';
import type { JSX } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Container, Stack, Button, Stepper } from '@mantine/core';
import { PageHeader } from './PageHeader';
import { IconArrowLeft, IconDeviceGamepad2, IconCalendar, IconTrophy, IconUsers, IconListCheck } from '@tabler/icons-react';
import { showError, showWarning, showSuccess } from '@/lib/notifications';
import { logger } from '@/lib/logger/client';

import { useTournamentForm, type GameWithIcon } from './create-tournament/useTournamentForm';
import { buildTournamentPayload, createPreDefinedTeams, startTournamentSignups } from './create-tournament/tournament-helpers';
import { TournamentGameSelectionStep } from './create-tournament/TournamentGameSelectionStep';
import { TournamentEventInfoStep } from './create-tournament/TournamentEventInfoStep';
import { TournamentFormatStep } from './create-tournament/TournamentFormatStep';
import { TournamentTeamSettingsStep } from './create-tournament/TournamentTeamSettingsStep';
import { TournamentReviewStep } from './create-tournament/TournamentReviewStep';
import { AnnouncementsStep } from './create-match/AnnouncementsStep';
import { useStatsCapability } from '@/hooks/useStatsCapability';
import { useImageUpload } from '@/hooks/useImageUpload';
import { apiGet, apiPost, errorMessage } from '@/lib/api';

export function CreateTournamentPage(): JSX.Element {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const currentStep = parseInt(searchParams.get('step') || '1');

  const {
    formData,
    imagePreview,
    updateFormData,
    clearFormData,
    addTeam,
    removeTeam,
    setImagePreview,
  } = useTournamentForm();

  const [games, setGames] = useState<GameWithIcon[]>([]);
  const [newTeamName, setNewTeamName] = useState('');
  const { hasStatDefs, aiProvidersConfigured } = useStatsCapability(formData.gameId);

  // Load games on mount
  useEffect(() => {
    const fetchGames = async () => {
      try {
        setGames(await apiGet<GameWithIcon[]>('/api/games'));
      } catch (error) {
        logger.error('Error fetching games:', error);
      }
    };

    fetchGames();
  }, []);

  const navigateToStep = (step: number) => {
    const url = new URL(window.location.href);
    url.searchParams.set('step', step.toString());
    navigate(url.pathname + url.search);
  };

  const handleNext = () => {
    navigateToStep(currentStep + 1);
  };

  const handleBack = () => {
    if (currentStep === 1) {
      clearFormData();
      navigate('/tournaments');
    } else {
      navigateToStep(currentStep - 1);
    }
  };

  const handleGameSelect = (gameId: string) => {
    updateFormData('gameId', gameId);
  };

  /**
   * Check if team name already exists (case-insensitive)
   */
  const isDuplicateTeamName = (teamName: string, existingTeams: string[]): boolean => {
    const normalizedName = teamName.trim().toLowerCase();
    return existingTeams.some(team => team.toLowerCase() === normalizedName);
  };

  const handleAddTeam = (teamName: string) => {
    const currentTeams = formData.preCreatedTeams || [];

    if (isDuplicateTeamName(teamName, currentTeams)) {
      showWarning('A team with this name already exists');
      return;
    }

    addTeam(teamName.trim());
    setNewTeamName('');
  };

  const eventImage = useImageUpload(formData.eventImageUrl, (url) => {
    updateFormData('eventImageUrl', url ?? undefined);
    setImagePreview(url);
  });
  const uploadingImage = eventImage.uploading;
  const handleImageUpload = eventImage.upload;
  const handleRemoveImage = eventImage.remove;

  const handleCreateTournament = async (shouldStartSignups: boolean) => {
    try {
      const tournamentData = buildTournamentPayload(formData);

      const tournament = await apiPost<{ id: string }>('/api/tournaments', tournamentData, 'Failed to create tournament');

      await createPreDefinedTeams(tournament.id, formData.preCreatedTeams || []);

      if (shouldStartSignups) {
        await startTournamentSignups(tournament.id);
      }

      clearFormData();
      showSuccess('Tournament created successfully!');
      navigate('/tournaments');

    } catch (error) {
      logger.error('Error creating tournament:', error);
      showError(errorMessage(error, 'Failed to create tournament'));
    }
  };

  const canProceedFromStep = (step: number): boolean => {
    switch (step) {
      case 1:
        return !!formData.gameId;
      case 2:
        return !!(formData.name && formData.roundsPerMatch);
      case 3:
        return true; // Announcements step — always optional
      case 4:
        return !!(formData.format && formData.gameModeId);
      case 5:
        return true;
      case 6:
        return true;
      default:
        return true;
    }
  };

  return (
    <Container size="lg" py="md">
      <Stack gap="md">
        <PageHeader
          icon={IconTrophy}
          title="Create Tournament"
          breadcrumbs={[{ title: 'Tournaments', href: '/tournaments' }]}
          docLink="https://docs.matchexec.com/docs/tournaments/creating-tournaments/"
          action={
            <Button variant="outline" leftSection={<IconArrowLeft size="1rem" />} onClick={handleBack}>
              Back
            </Button>
          }
        />

        {/* Step Indicator */}
        <Stepper active={currentStep - 1} size="sm">
          <Stepper.Step icon={<IconDeviceGamepad2 size={18} />} />
          <Stepper.Step icon={<IconCalendar size={18} />} />
          <Stepper.Step icon={<IconCalendar size={18} />} />
          <Stepper.Step icon={<IconTrophy size={18} />} />
          <Stepper.Step icon={<IconUsers size={18} />} />
          <Stepper.Step icon={<IconListCheck size={18} />} />
        </Stepper>

        {/* Step Content */}
        {currentStep === 1 && (
          <TournamentGameSelectionStep
            games={games}
            onGameSelect={handleGameSelect}
            onNext={handleNext}
            canProceed={canProceedFromStep(1)}
          />
        )}

        {currentStep === 2 && (
          <TournamentEventInfoStep
            formData={formData}
            imagePreview={imagePreview}
            uploadingImage={uploadingImage}
            updateFormData={updateFormData}
            onImageUpload={handleImageUpload}
            onRemoveImage={handleRemoveImage}
            onBack={handleBack}
            onNext={handleNext}
            canProceed={canProceedFromStep(2)}
            hasStatDefs={hasStatDefs}
            aiProvidersConfigured={aiProvidersConfigured}
          />
        )}

        {currentStep === 3 && (
          <AnnouncementsStep
            announcements={formData.announcements || []}
            updateFormData={(field, value) => {
              if (field === 'announcements') updateFormData('announcements', value);
            }}
            onBack={handleBack}
            onNext={handleNext}
          />
        )}

        {currentStep === 4 && (
          <TournamentFormatStep
            formData={formData}
            updateFormData={updateFormData}
            onBack={handleBack}
            onNext={handleNext}
            canProceed={canProceedFromStep(4)}
          />
        )}

        {currentStep === 5 && (
          <TournamentTeamSettingsStep
            formData={formData}
            newTeamName={newTeamName}
            updateFormData={updateFormData}
            onAddTeam={handleAddTeam}
            onRemoveTeam={removeTeam}
            onBack={handleBack}
            onNext={handleNext}
            setNewTeamName={setNewTeamName}
          />
        )}

        {currentStep === 6 && (
          <TournamentReviewStep
            formData={formData}
            games={games}
            onBack={handleBack}
            onCreate={handleCreateTournament}
            canProceed={canProceedFromStep(6)}
          />
        )}
      </Stack>
    </Container>
  );
}

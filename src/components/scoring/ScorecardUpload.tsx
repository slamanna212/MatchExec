import { useState } from 'react';
import type { JSX } from 'react';
import { Button, Group, Text, Stack, SegmentedControl, Paper, Alert, Loader, Box, FileButton, Image } from '@mantine/core';
import { IconUpload, IconPhoto, IconCheck, IconX } from '@tabler/icons-react';
import { showSuccess, showError } from '@/lib/notifications';
import { apiFetch } from '@/lib/api';

interface ScorecardUploadProps {
  matchId: string;
  matchGameId: string;
  onUploadComplete: (submissionId: string) => void;
  onUploadSuccess?: () => void;
  onCancel?: () => void;
}

export function ScorecardUpload({ matchId, matchGameId, onUploadComplete, onUploadSuccess, onCancel }: ScorecardUploadProps): JSX.Element {
  const [teamSide, setTeamSide] = useState<'blue' | 'red'>('blue');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const handleFileSelect = (file: File) => {
    setSelectedFile(file);
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) {
      handleFileSelect(file);
    }
  };

  const handleUpload = async () => {
    if (!selectedFile) return;

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('screenshot', selectedFile);
      formData.append('matchGameId', matchGameId);
      formData.append('teamSide', teamSide);

      const data = await apiFetch<{ submissionId: string }>(`/api/matches/${matchId}/scorecard`, { method: 'POST', body: formData }, 'Upload failed');
      showSuccess('Scorecard uploaded! Processing stats...');
      onUploadComplete(data.submissionId);
      onUploadSuccess?.();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  return (
    <Stack gap="md">
      <Text fw={600}>Upload Scorecard</Text>

      <Box>
        <Text size="sm" mb={6}>Team Side</Text>
        <SegmentedControl
          value={teamSide}
          onChange={(v) => setTeamSide(v as 'blue' | 'red')}
          data={[
            { label: 'Blue Team', value: 'blue' },
            { label: 'Red Team', value: 'red' },
          ]}
          color={teamSide === 'blue' ? 'blue' : 'red'}
        />
      </Box>

      {/* Drop zone */}
      <FileButton onChange={(file) => { if (file) handleFileSelect(file); }} accept="image/*">
        {(fileButtonProps) => (
      <Paper
        {...fileButtonProps}
        withBorder
        p="xl"
        ta="center"
        style={{ cursor: 'pointer', borderStyle: 'dashed', borderColor: selectedFile ? 'var(--mantine-color-green-5)' : undefined }}
        onDrop={handleDrop}
        onDragOver={(e) => e.preventDefault()}
      >

        {selectedFile ? (
          <Stack align="center" gap="xs">
            <IconCheck size={32} color="var(--mantine-color-green-6)" />
            <Text size="sm" fw={500}>{selectedFile.name}</Text>
            {previewUrl && previewUrl.startsWith('blob:') && (
              <Image src={previewUrl} alt="Preview" maw="100%" mah={200} w="auto" radius="md" mt="xs" fit="contain" />
            )}
          </Stack>
        ) : (
          <Stack align="center" gap="xs">
            <IconPhoto size={32} color="var(--mantine-color-dimmed)" />
            <Text size="sm" c="dimmed">Drag & drop or click to select a scorecard screenshot</Text>
            <IconUpload size={16} color="var(--mantine-color-dimmed)" />
          </Stack>
        )}
      </Paper>
        )}
      </FileButton>

      {selectedFile && (
        <Alert color="blue" variant="light">
          Screenshot selected. Click Upload to submit for AI analysis.
        </Alert>
      )}

      <Group justify="flex-end">
        {onCancel && (
          <Button variant="subtle" onClick={onCancel} leftSection={<IconX size={14} />}>
            Cancel
          </Button>
        )}
        <Button
          onClick={handleUpload}
          disabled={!selectedFile || uploading}
          loading={uploading}
          leftSection={uploading ? <Loader size={14} /> : <IconCheck size={14} />}
        >
          Confirm
        </Button>
      </Group>
    </Stack>
  );
}

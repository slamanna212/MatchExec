import type { JSX } from 'react';
import { Box, Text, Card, Group, ActionIcon, Image, FileButton } from '@mantine/core';
import { AddCard } from '../shared/AddCard';
import { IconUpload, IconTrash } from '@tabler/icons-react';

interface EventImageUploadProps {
  imagePreview: string | null;
  uploadingImage: boolean;
  onImageUpload: (file: File | null) => Promise<void>;
  onRemoveImage: () => Promise<void>;
}

export function EventImageUpload({
  imagePreview,
  uploadingImage,
  onImageUpload,
  onRemoveImage
}: EventImageUploadProps): JSX.Element {
  return (
    <Box>
      <Text size="sm" fw={500} mb="xs">Event Image (Optional)</Text>
      {imagePreview ? (
        <Card withBorder padding="md">
          <Group justify="space-between" mb="md">
            <Text size="sm" c="dimmed">Current Image:</Text>
            <ActionIcon
              color="red"
              variant="light"
              onClick={onRemoveImage}
              disabled={uploadingImage}
            >
              <IconTrash size={16} />
            </ActionIcon>
          </Group>
          <Image
            src={imagePreview}
            alt="Event preview"
            height={200}
            radius="md"
            fit="cover"
          />
        </Card>
      ) : (
        <FileButton
          onChange={onImageUpload}
          accept="image/png,image/jpeg,image/webp,image/gif"
          disabled={uploadingImage}
        >
          {(props) => (
            <AddCard
              {...props}
              icon={<IconUpload />}
              label={uploadingImage ? 'Uploading...' : 'Click to upload event image'}
              hint="PNG, JPEG, WebP, GIF up to 5MB"
              disabled={uploadingImage}
            />
          )}
        </FileButton>
      )}
    </Box>
  );
}

import { useState } from 'react';
import { logger } from '@/lib/logger/client';
import { showError } from '@/lib/notifications';
import { apiDelete, apiFetch } from '@/lib/api';

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // matches EVENT_IMAGE_MAX_BYTES on the server

/**
 * Uploads an image (event covers, series covers, team / entrant logos) and returns its `/uploads/...` URL. Checks type
 * and size first so the user gets the message without a round trip; throws an Error with a message to show.
 */
export async function uploadImage(file: File): Promise<string> {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) throw new Error('Invalid file type. Only JPEG, PNG, WebP, and GIF are allowed.');
  if (file.size > MAX_IMAGE_BYTES) throw new Error('File too large. Maximum size is 5MB.');
  const body = new FormData();
  body.append('image', file);
  const result = await apiFetch<{ imageUrl?: string }>('/api/upload/event-image', { method: 'POST', body }, 'Failed to upload image');
  if (!result?.imageUrl) throw new Error('Failed to upload image');
  return result.imageUrl;
}

/** Deletes an uploaded image; failures are logged only (an orphaned file is harmless). */
export async function deleteUploadedImage(imageUrl: string): Promise<void> {
  try {
    await apiDelete(`/api/upload/event-image?imageUrl=${encodeURIComponent(imageUrl)}`);
  } catch (error) {
    logger.error('Error deleting uploaded image:', error);
  }
}

/**
 * Upload / remove handlers for an image field. Errors are shown as a toast.
 * `deleteOnRemove: false` (edit pages) only clears the field: the saved record still points at the file until Save.
 */
export function useImageUpload(
  imageUrl: string | null | undefined,
  onChange: (url: string | null) => void,
  deleteOnRemove = true,
): { uploading: boolean; upload: (file: File | null) => Promise<void>; remove: () => Promise<void> } {
  const [uploading, setUploading] = useState(false);

  const upload = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    try {
      onChange(await uploadImage(file));
    } catch (error) {
      logger.error('Error uploading image:', error);
      showError(error instanceof Error && error.message ? error.message : 'Failed to upload image');
    } finally {
      setUploading(false);
    }
  };

  const remove = async () => {
    if (imageUrl && deleteOnRemove) await deleteUploadedImage(imageUrl);
    onChange(null);
  };

  return { uploading, upload, remove };
}

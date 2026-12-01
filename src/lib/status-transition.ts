/**
 * Moves a match or tournament to another lifecycle status with the standard progress toast ("Opening signups..." ->
 * "Signups opened successfully!" or the server's error). Every screen that changes a status goes through this so the
 * request, messages and error handling are the same everywhere.
 */
import { logger } from '@/lib/logger/client';
import { notificationHelper } from '@/lib/notifications';
import { apiPost, errorMessage } from '@/lib/api';
import { transitionMessages, type EventKind } from '@/lib/status-meta';

/** Returns the updated entity from the API, or null when the transition failed (the toast already says why). */
export async function runStatusTransition<T>(kind: EventKind, id: string, target: string, extra?: Record<string, unknown>): Promise<T | null> {
  const notificationId = `${kind}-transition-${id}`;
  const messages = transitionMessages(kind, target);
  notificationHelper.loading({ id: notificationId, message: messages.loading });
  try {
    const path = kind === 'match' ? 'matches' : 'tournaments';
    const updated = await apiPost<T>(`/api/${path}/${encodeURIComponent(id)}/transition`, { newStatus: target, ...extra }, `Failed to update ${kind} status`);
    notificationHelper.update(notificationId, { type: 'success', message: messages.success });
    return updated;
  } catch (error) {
    logger.error(`Error transitioning ${kind} ${id} to ${target}:`, error);
    notificationHelper.update(notificationId, { type: 'error', message: errorMessage(error, `Failed to update ${kind} status`) });
    return null;
  }
}

/** Generates a tournament's bracket / matches with a progress toast. True on success. */
export async function generateTournamentBracket(tournamentId: string): Promise<boolean> {
  const notificationId = `bracket-generation-${tournamentId}`;
  notificationHelper.loading({ id: notificationId, message: 'Generating tournament bracket...' });
  try {
    const result = await apiPost<{ message?: string }>(`/api/tournaments/${encodeURIComponent(tournamentId)}/generate-matches`, undefined, 'Failed to generate bracket');
    notificationHelper.update(notificationId, { type: 'success', title: 'Bracket Generated', message: result?.message || 'Tournament bracket generated successfully' });
    return true;
  } catch (error) {
    logger.error('Error generating bracket:', error);
    notificationHelper.update(notificationId, { type: 'error', title: 'Bracket Generation Failed', message: errorMessage(error, 'Failed to generate bracket') });
    return false;
  }
}

/** Advances a running tournament to its next round (or finishes it) with a progress toast. True on success. */
export async function progressTournament(tournamentId: string): Promise<boolean> {
  const notificationId = `tournament-progress-${tournamentId}`;
  notificationHelper.loading({ id: notificationId, message: 'Advancing tournament...' });
  try {
    const result = await apiPost<{ message?: string }>(`/api/tournaments/${encodeURIComponent(tournamentId)}/progress`, undefined, 'Failed to progress tournament');
    notificationHelper.update(notificationId, { type: 'success', title: 'Round Advanced', message: result?.message || 'Tournament advanced' });
    return true;
  } catch (error) {
    logger.error('Error progressing tournament:', error);
    notificationHelper.update(notificationId, { type: 'error', title: 'Progress Failed', message: errorMessage(error, 'Failed to progress tournament') });
    return false;
  }
}

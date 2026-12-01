import { logger } from '@/lib/logger/client';
import { apiGet } from '@/lib/api';

export interface VersionInfo {
  version: string;
  branch: string;
  commitHash: string;
  isDev: boolean;
  updateAvailable: boolean;
  latestVersion: string;
  platform: string | null;
}

export async function getVersionInfo(): Promise<VersionInfo> {
  try {
    return await apiGet<VersionInfo>('/api/version', 'Failed to fetch version info');
  } catch (error) {
    logger.error('Error fetching version info:', error);
    return {
      version: 'unknown',
      branch: 'unknown',
      commitHash: 'unknown',
      isDev: false,
      updateAvailable: false,
      latestVersion: '',
      platform: null,
    };
  }
}
import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { DatabaseLoadingScreen, type DatabaseStatus } from './DatabaseLoadingScreen';
import { logger } from '@/lib/logger/client';
import { apiGet } from '@/lib/api';


interface DatabaseStatusWrapperProps {
  children: React.ReactNode;
}

export function DatabaseStatusWrapper({ children }: DatabaseStatusWrapperProps): JSX.Element {
  const [status, setStatus] = useState<DatabaseStatus | null>(null);
  const [isChecking, setIsChecking] = useState(true);

  useEffect(() => {
    const checkStatus = async () => {
      try {
        const data = await apiGet<DatabaseStatus>('/api/db-status');
        setStatus(data);
        if (data.ready) {
          setIsChecking(false);
        } else {
          // Keep checking if not ready
          setTimeout(checkStatus, 1500);
        }
      } catch (error) {
        logger.error('Failed to check database status:', error);
        // On error, assume ready and show the app
        setIsChecking(false);
      }
    };

    checkStatus();
  }, []);

  if (isChecking && status && !status.ready) {
    return <DatabaseLoadingScreen />;
  }

  return <>{children}</>;
}
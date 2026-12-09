import { useCallback, useEffect, useState } from 'react';
import { getStorageStatus, type StorageStatus } from '../lib/storage';

export function useStorageStatus(): { status: StorageStatus | null; refresh: () => void } {
  const [status, setStatus] = useState<StorageStatus | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let active = true;
    void getStorageStatus().then((next) => {
      if (active) setStatus(next);
    });
    return () => {
      active = false;
    };
  }, [nonce]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  return { status, refresh };
}

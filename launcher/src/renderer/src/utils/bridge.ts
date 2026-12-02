import type { LauncherApi } from '@shared/ipc';

export function getLauncherBridge(): LauncherApi | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const candidate = (window as Partial<Window>).launcher;
  if (!candidate || typeof candidate !== 'object') {
    return null;
  }
  return candidate;
}

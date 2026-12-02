import type { LauncherThemeId } from '@shared/types';

export interface LauncherThemeOption {
  id: LauncherThemeId;
  name: string;
  subtitle: string;
  swatches: [string, string];
}

export const LAUNCHER_THEMES: LauncherThemeOption[] = [
  {
    id: 'emerald',
    name: 'Изумрудно-зелёная',
    subtitle: 'Стандартная',
    swatches: ['#1bd96a', '#10b981']
  },
  {
    id: 'synthwave',
    name: 'Фиолетово-розовая',
    subtitle: 'Неон / синтвейв',
    swatches: ['#a855f7', '#ec4899']
  },
  {
    id: 'cyberpunk',
    name: 'Голубо-синяя',
    subtitle: 'Ледяной киберпанк',
    swatches: ['#38bdf8', '#2563eb']
  },
  {
    id: 'sunset',
    name: 'Янтарно-оранжевая',
    subtitle: 'Закат',
    swatches: ['#f59e0b', '#ea580c']
  },
  {
    id: 'ruby',
    name: 'Рубиново-красная',
    subtitle: 'Рубин',
    swatches: ['#f43f5e', '#be123c']
  }
];

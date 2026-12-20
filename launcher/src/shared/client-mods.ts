export interface ClientModDefinition {
  id: string;
  name: string;
  description: string;
  prefixes: readonly string[];
  requires?: string;
}

export const DISABLED_MOD_SUFFIX = '.disabled';

export const CLIENT_MODS: readonly ClientModDefinition[] = [
  {
    id: 'voxy',
    name: 'Voxy',
    description: 'Главная причина падения FPS и расхода памяти (дальняя прорисовка).',
    prefixes: ['voxy-', 'voxy_']
  },
  {
    id: 'voxy-world-gen-v2',
    name: 'Voxy World Gen V2',
    description: 'Генерация дальних чанков для Voxy.',
    prefixes: ['voxy world gen v2-', 'voxy world gen v2_', 'voxyworldgen'],
    requires: 'voxy'
  },
  {
    id: 'ecliptic-seasons-voxy-compat',
    name: 'Ecliptic Seasons : Voxy Compat',
    description: 'Патч совместимости сезонов с Voxy.',
    prefixes: ['eclipticseasons-voxycompact-', 'eclipticseasons-voxycompact_'],
    requires: 'voxy'
  },
  {
    id: 'iris',
    name: 'Iris',
    description: 'Поддержка шейдеров.',
    prefixes: ['iris-', 'iris_']
  },
  {
    id: 'colorwheel',
    name: 'Colorwheel',
    description: 'Совместимость шейдеров Iris с Flywheel.',
    prefixes: ['colorwheel-', 'colorwheel_'],
    requires: 'iris'
  },
  {
    id: 'particlerain',
    name: 'Particle Rain',
    description: 'Тяжёлые 3D-частицы дождя и снега.',
    prefixes: ['particlerain-', 'particlerain_']
  },
  {
    id: 'ambientfx',
    name: 'Ambient FX',
    description: 'Летающие частицы пыли, светлячков и листвы в воздухе.',
    prefixes: ['ambientfx-', 'ambientfx_']
  },
  {
    id: 'effectual',
    name: 'Effectual',
    description: 'Дополнительные визуальные эффекты (пар, брызги, следы).',
    prefixes: ['effectual-', 'effectual_']
  },
  {
    id: 'sound-physics-remastered',
    name: 'Sound Physics Remastered',
    description: 'Просчёт эха и отражения звуков в пещерах (сильно грузит процессор).',
    prefixes: ['sound-physics-remastered-', 'sound-physics-remastered_']
  },
  {
    id: 'healthbars',
    name: 'Health Bars',
    description: 'Полоски здоровья над головами мобов.',
    prefixes: ['healthbars-', 'healthbars_']
  },
  {
    id: 'weatherglass',
    name: 'Weather Glass',
    description: 'Визуальные эффекты погоды.',
    prefixes: ['weatherglass-', 'weatherglass_']
  },
  {
    id: 'ambientsounds',
    name: 'AmbientSounds',
    description: 'Фоновые звуки природы (птицы, ветер, сверчки).',
    prefixes: ['ambientsounds_', 'ambientsounds-']
  },
  {
    id: 'extrasounds',
    name: 'ExtraSounds Next',
    description: 'Звуки при кликах в инвентаре и меню.',
    prefixes: ['extrasounds-', 'extrasounds_']
  },
  {
    id: 'immersivethunder',
    name: 'Immersive Thunder',
    description: 'Переработка звуков и визуальных эффектов грома/молний.',
    prefixes: ['immersivethunder-', 'immersivethunder_']
  },
  {
    id: 'better-modlist',
    name: 'Better ModList',
    description: 'Улучшенное меню списка модов в главном меню.',
    prefixes: ['better_modlist-', 'better_modlist_', 'better-modlist-']
  },
  {
    id: 'justzoom',
    name: 'Just Zoom',
    description: 'Функция приближения камеры.',
    prefixes: ['justzoom_', 'justzoom-']
  }
];

const CLIENT_MOD_BY_ID = new Map<string, ClientModDefinition>(
  CLIENT_MODS.map((mod) => [mod.id, mod])
);

const CLIENT_MOD_MATCHERS: ReadonlyArray<{ mod: ClientModDefinition; prefix: string }> =
  CLIENT_MODS.flatMap((mod) =>
    mod.prefixes.map((prefix) => ({ mod, prefix: prefix.toLowerCase() }))
  ).sort((a, b) => b.prefix.length - a.prefix.length);

export function getClientModById(id: string): ClientModDefinition | undefined {
  return CLIENT_MOD_BY_ID.get(id);
}

export function getDependentClientModIds(parentModId: string): string[] {
  const result: string[] = [];
  const visited = new Set<string>([parentModId]);
  const queue: string[] = [parentModId];

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    for (const mod of CLIENT_MODS) {
      if (mod.requires === currentId && !visited.has(mod.id)) {
        visited.add(mod.id);
        result.push(mod.id);
        queue.push(mod.id);
      }
    }
  }

  return result;
}

export function stripDisabledModSuffix(fileName: string): {
  baseName: string;
  isDisabled: boolean;
} {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(`.jar${DISABLED_MOD_SUFFIX}`)) {
    return {
      baseName: fileName.slice(0, -DISABLED_MOD_SUFFIX.length),
      isDisabled: true
    };
  }
  return {
    baseName: fileName,
    isDisabled: false
  };
}

export function matchClientModByFileName(fileName: string): ClientModDefinition | null {
  const { baseName } = stripDisabledModSuffix(fileName);
  const lowerBase = baseName.toLowerCase();
  if (!lowerBase.endsWith('.jar')) {
    return null;
  }

  for (const matcher of CLIENT_MOD_MATCHERS) {
    if (lowerBase.startsWith(matcher.prefix)) {
      return matcher.mod;
    }
  }

  return null;
}

import { Home, Settings, Terminal } from 'lucide-react';
import { TARGET_MINECRAFT_VERSION, TARGET_NEOFORGE_VERSION } from '@shared/constants';
import type { PublicAccountProfile } from '@shared/types';

export type NavTab = 'home' | 'settings' | 'console';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  isGameRunning: boolean;
  errorCount: number;
  activeAccount: PublicAccountProfile | null;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  isGameRunning,
  errorCount,
  activeAccount
}: SidebarProps) {
  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: typeof Home;
  }> = [
    { id: 'home', label: 'Главная', icon: Home },
    { id: 'settings', label: 'Настройки', icon: Settings },
    { id: 'console', label: 'Консоль', icon: Terminal }
  ];

  return (
    <aside className="w-48 shrink-0 bg-[#13151a] border-r border-white/[0.06] flex flex-col justify-between p-3">
      <nav className="space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-all cursor-pointer ${
                isActive
                  ? 'bg-accent/15 text-accent-text border border-accent/25 shadow-[inset_0_0_16px_var(--theme-accent-tint)]'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05] border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </span>

              {item.id === 'console' && (
                <span className="flex items-center gap-1.5">
                  {isGameRunning && (
                    <span
                      className="w-2 h-2 rounded-full bg-accent animate-pulse"
                      style={{ boxShadow: '0 0 8px var(--theme-accent-glow)' }}
                      title="Игра запущена"
                    />
                  )}
                  {errorCount > 0 && (
                    <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30">
                      {errorCount > 99 ? '99+' : errorCount}
                    </span>
                  )}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="px-3 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.05] text-[11px] text-zinc-400 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span>Профиль</span>
          <span className="text-zinc-200 font-medium truncate">
            {activeAccount ? activeAccount.username : 'Не выбран'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span>Провайдер</span>
          <span
            className={`font-medium ${
              activeAccount
                ? activeAccount.provider === 'microsoft'
                  ? 'text-accent-text'
                  : 'text-sky-300'
                : 'text-zinc-500'
            }`}
          >
            {activeAccount
              ? activeAccount.provider === 'microsoft'
                ? 'Microsoft'
                : 'Ely.by'
              : '—'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span>Ядро</span>
          <span className="text-zinc-200 font-medium">
            {TARGET_MINECRAFT_VERSION} • {TARGET_NEOFORGE_VERSION}
          </span>
        </div>
      </div>
    </aside>
  );
}

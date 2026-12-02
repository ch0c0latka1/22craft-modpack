import { APP_NAME } from '@shared/constants';
import icon22Url from '../assets/icon22.png';

interface TitleBarProps {
  subtitle?: string;
  appVersion?: string;
}

export function TitleBar({ subtitle, appVersion }: TitleBarProps) {
  return (
    <header className="app-drag h-11 shrink-0 flex items-center justify-between pl-3.5 pr-36 bg-[#111317] border-b border-white/[0.06]">
      <div className="flex items-center gap-2.5 min-w-0">
        <img
          src={icon22Url}
          alt={APP_NAME}
          draggable={false}
          className="w-6 h-6 rounded-md object-cover border border-white/15 shrink-0"
        />
        <span className="text-xs font-semibold tracking-wide text-zinc-100 truncate">
          {APP_NAME}
        </span>
        {appVersion && (
          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded-md bg-white/[0.04] text-zinc-400 border border-white/[0.06] shrink-0">
            v{appVersion}
          </span>
        )}
        {subtitle && (
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-white/[0.05] text-zinc-400 border border-white/[0.06] truncate">
            {subtitle}
          </span>
        )}
      </div>
    </header>
  );
}

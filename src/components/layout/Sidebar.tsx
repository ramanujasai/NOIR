import {
  AudioLines,
  Compass,
  Heart,
  Home,
  Library,
  ListMusic,
  Settings,
} from 'lucide-react';
import type { AppView } from '../../types/library';

export interface SidebarProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
}

const NAV_ITEMS: Array<{ view: AppView; label: string; icon: typeof Home }> = [
  { view: 'home', label: 'Home', icon: Home },
  { view: 'discover', label: 'Discover', icon: Compass },
  { view: 'library', label: 'Your Library', icon: Library },
  { view: 'favorites', label: 'Favorites', icon: Heart },
  { view: 'playlists', label: 'Playlists', icon: ListMusic },
  { view: 'settings', label: 'Settings', icon: Settings },
];

export function Sidebar({ activeView, onSelectView }: SidebarProps) {
  return (
    <aside className="noir-sidebar" aria-label="Primary navigation">
      <div className="noir-brand">
        <AudioLines size={20} aria-hidden="true" />
        <span>NOIR</span>
      </div>

      <nav className="noir-nav">
        <div className="noir-nav__label">MENU</div>
        {NAV_ITEMS.map(({ view, label, icon: Icon }) => {
          const isActive = activeView === view;
          return (
            <button
              key={view}
              type="button"
              className={['noir-nav__item', isActive ? 'is-active' : ''].filter(Boolean).join(' ')}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelectView(view)}
            >
              <Icon size={17} aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      <div className="noir-sidebar__footer">NOIR · LOCAL-FIRST</div>
    </aside>
  );
}

export function MobileNav({ activeView, onSelectView }: SidebarProps) {
  const mobileItems = NAV_ITEMS.filter((item) => item.view !== 'settings');
  return (
    <nav className="noir-mobile-nav" aria-label="Mobile navigation">
      {mobileItems.map(({ view, label, icon: Icon }) => {
        const isActive = activeView === view;
        return (
          <button
            key={view}
            type="button"
            className={['noir-mobile-nav__item', isActive ? 'is-active' : ''].filter(Boolean).join(' ')}
            aria-current={isActive ? 'page' : undefined}
            aria-label={label}
            onClick={() => onSelectView(view)}
          >
            <Icon size={18} aria-hidden="true" />
            <span>{label.replace('Your ', '')}</span>
          </button>
        );
      })}
    </nav>
  );
}

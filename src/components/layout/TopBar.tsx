import type { ReactNode } from 'react';
import { Search } from 'lucide-react';
import type { AppView } from '../../types/library';
import { IconButton } from '../common/IconButton';

const VIEW_TITLES: Record<AppView, string> = {
  home: 'Home',
  discover: 'Discover',
  search: 'Search',
  library: 'Your Library',
  favorites: 'Favorites',
  playlists: 'Playlists',
  sources: 'Sources',
  settings: 'Settings',
};

export interface TopBarProps {
  activeView: AppView;
  onOpenSearch?: () => void;
  actions?: ReactNode;
}

export function TopBar({ activeView, onOpenSearch, actions }: TopBarProps) {
  return (
    <header className="noir-topbar">
      <p className="noir-topbar__title">
        NOIR / <strong>{VIEW_TITLES[activeView]}</strong>
      </p>
      <div className="noir-topbar__actions">
        {actions}
        {onOpenSearch && activeView !== 'discover' ? (
          <IconButton label="Search music" onClick={onOpenSearch}>
            <Search size={17} />
          </IconButton>
        ) : null}
      </div>
    </header>
  );
}

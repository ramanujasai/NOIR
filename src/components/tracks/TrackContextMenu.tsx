import {
  ExternalLink,
  Heart,
  ListEnd,
  ListPlus,
  MoreHorizontal,
  Play,
  Trash2,
  Download,
} from 'lucide-react';
import type { Playlist } from '../../types/library';
import type { Track } from '../../types/track';
import { Dropdown, type DropdownItem } from '../common/Dropdown';

export interface TrackContextMenuProps {
  track: Track;
  isFavorite: boolean;
  playlists?: Playlist[];
  onPlay: (track: Track) => void;
  onAddNext?: (track: Track) => void;
  onAddToQueue?: (track: Track) => void;
  onToggleFavorite: (trackId: string) => void;
  onAddToPlaylist?: (playlistId: string, track: Track) => void;
  onRemove?: (trackId: string) => void;
}

export function TrackContextMenu({
  track,
  isFavorite,
  playlists = [],
  onPlay,
  onAddNext,
  onAddToQueue,
  onToggleFavorite,
  onAddToPlaylist,
  onRemove,
}: TrackContextMenuProps) {
  const items: DropdownItem[] = [
    {
      id: 'play',
      label: 'Play',
      icon: <Play size={14} />,
      onSelect: () => onPlay(track),
    },
    ...(onAddNext
      ? [
          {
            id: 'play-next',
            label: 'Play next',
            icon: <ListPlus size={14} />,
            onSelect: () => onAddNext(track),
          },
        ]
      : []),
    ...(onAddToQueue
      ? [
          {
            id: 'add-queue',
            label: 'Add to queue',
            icon: <ListEnd size={14} />,
            onSelect: () => onAddToQueue(track),
          },
        ]
      : []),
    {
      id: 'favorite',
      label: isFavorite ? 'Remove favourite' : 'Add to favourites',
      icon: <Heart size={14} />,
      onSelect: () => onToggleFavorite(track.id),
    },
    ...(onAddToPlaylist
      ? playlists.slice(0, 5).map((playlist) => ({
          id: `pl-${playlist.id}`,
          label: `Add to ${playlist.name}`,
          icon: <ListPlus size={14} />,
          onSelect: () => onAddToPlaylist(playlist.id, track),
        }))
      : []),
    ...(track.sourceUrl
      ? [
          {
            id: 'source-link',
            label: 'Open source page',
            icon: <ExternalLink size={14} />,
            onSelect: () => window.open(track.sourceUrl, '_blank', 'noopener,noreferrer'),
          },
        ]
      : []),
    // Download option is strictly gated by both license permission and real downloadUrl.
    ...(track.license.allowDownload && track.downloadUrl
      ? [
          {
            id: 'download',
            label: 'Download (permitted)',
            icon: <Download size={14} />,
            onSelect: () => window.open(track.downloadUrl, '_blank', 'noopener,noreferrer'),
          },
        ]
      : []),
    ...(onRemove
      ? [
          {
            id: 'remove',
            label: 'Remove',
            icon: <Trash2 size={14} />,
            danger: true,
            onSelect: () => onRemove(track.id),
          },
        ]
      : []),
  ];

  return (
    <Dropdown
      label={`More actions for ${track.title}`}
      trigger={<MoreHorizontal size={16} />}
      items={items}
    />
  );
}

import type { Track } from '../../types/track';
import { TrackArtwork } from '../tracks/TrackArtwork';

export interface TrackInfoProps {
  track: Track | null;
}

export function TrackInfo({ track }: TrackInfoProps) {
  return (
    <div className="noir-player-track">
      <TrackArtwork src={track?.artworkUrl} size={44} />
      <div className="noir-player-track__meta">
        <span className="noir-player-track__title">
          {track ? track.title : 'Nothing playing'}
        </span>
        <span className="noir-player-track__artist">
          {track ? track.artist : 'Select a track to begin'}
        </span>
      </div>
    </div>
  );
}

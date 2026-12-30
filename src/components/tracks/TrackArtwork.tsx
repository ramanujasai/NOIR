import { useState } from 'react';
import { Disc3 } from 'lucide-react';

export interface TrackArtworkProps {
  src?: string;
  alt?: string;
  size?: number;
}

export function TrackArtwork({ src, alt = '', size = 40 }: TrackArtworkProps) {
  const [failed, setFailed] = useState(false);

  return (
    <div
      className="noir-artwork"
      style={{ width: size, height: size }}
      aria-hidden={!alt}
    >
      {src && !failed ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <Disc3 size={Math.max(16, Math.round(size * 0.45))} />
      )}
    </div>
  );
}

import { useState, type FormEvent } from 'react';
import { ListMusic, Plus, Trash2 } from 'lucide-react';
import type { NoirStore, NoirStoreState } from '../../state/useNoirStore';
import { Button } from '../common/Button';
import { EmptyState } from '../common/EmptyState';
import { IconButton } from '../common/IconButton';
import { Input } from '../common/Input';
import { Modal } from '../common/Modal';
import { TrackList } from '../tracks/TrackList';

export interface PlaylistsViewProps {
  state: NoirStoreState;
  store: NoirStore;
}

export function PlaylistsView({ state, store }: PlaylistsViewProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  const selected = state.playlists.find((p) => p.id === state.selectedPlaylistId) ?? null;
  const trackMap = new Map(state.libraryTracks.map((t) => [t.id, t]));
  const selectedTracks = selected
    ? selected.trackIds.map((id) => trackMap.get(id)).filter((t) => t !== undefined)
    : [];

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    await store.createPlaylist(name.trim(), description.trim() || undefined);
    setName('');
    setDescription('');
    setModalOpen(false);
  }

  return (
    <div className="noir-section">
      <div className="noir-section__header">
        <div>
          <h1 className="noir-view-title">Playlists</h1>
          <p className="noir-muted">
            {state.playlists.length} playlist{state.playlists.length === 1 ? '' : 's'}
          </p>
        </div>
        <Button variant="primary" onClick={() => setModalOpen(true)}>
          <Plus size={15} /> New playlist
        </Button>
      </div>

      {state.playlists.length === 0 ? (
        <EmptyState
          icon={<ListMusic size={20} />}
          title="No playlists created"
          description="Organize your favorite recordings into ordered playlists."
          action={
            <Button variant="primary" onClick={() => setModalOpen(true)}>
              <Plus size={15} /> Create playlist
            </Button>
          }
        />
      ) : (
        <div className="noir-playlist-grid">
          {state.playlists.map((playlist) => {
            const isSelected = playlist.id === state.selectedPlaylistId;
            return (
              <button
                key={playlist.id}
                type="button"
                className={['noir-playlist-card', isSelected ? 'is-active' : ''].filter(Boolean).join(' ')}
                onClick={() => store.setSelectedPlaylist(playlist.id)}
              >
                <span className="noir-section-title">{playlist.name}</span>
                <span className="noir-muted">
                  {playlist.trackIds.length} track{playlist.trackIds.length === 1 ? '' : 's'}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {selected ? (
        <section className="noir-section">
          <div className="noir-section__header">
            <div>
              <h2 className="noir-section-title">{selected.name}</h2>
              {selected.description ? <p className="noir-muted">{selected.description}</p> : null}
            </div>
            <IconButton
              label={`Delete playlist ${selected.name}`}
              onClick={() => void store.deletePlaylist(selected.id)}
            >
              <Trash2 size={16} />
            </IconButton>
          </div>

          {selectedTracks.length === 0 ? (
            <EmptyState
              title="This playlist is empty"
              description="Use a track menu to add songs to this playlist."
            />
          ) : (
            <TrackList
              tracks={selectedTracks}
              currentTrackId={state.playback.currentTrack?.id}
              playing={state.playback.status === 'playing'}
              favorites={state.favorites}
              playlists={state.playlists}
              onPlay={(track, queue) => void store.playTrack(track, queue)}
              onToggleFavorite={(id) => void store.toggleFavorite(id)}
              onAddNext={(track) => store.addNext(track)}
              onAddToQueue={(track) => store.addToQueue(track)}
              onRemove={(trackId) => void store.removeTrackFromPlaylist(selected.id, trackId)}
            />
          )}
        </section>
      ) : null}

      <Modal open={modalOpen} title="Create playlist" onClose={() => setModalOpen(false)}>
        <form onSubmit={(event) => void handleCreate(event)} className="noir-section" style={{ gap: 12 }}>
          <Input
            placeholder="Playlist name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-label="Playlist name"
            required
          />
          <Input
            placeholder="Description (optional)"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            aria-label="Playlist description"
          />
          <div className="noir-modal__actions">
            <Button variant="ghost" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!name.trim()}>
              Create
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

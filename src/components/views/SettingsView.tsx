import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { NoirStore, NoirStoreState } from '../../state/useNoirStore';
import type { SourceId } from '../../types/track';
import { handleStoreAction } from '../../utils/async';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';

const SOURCE_LABELS: Record<SourceId, string> = {
  local: 'Local Library',
  jamendo: 'Jamendo API v3.0',
  archive: 'Internet Archive',
};

export interface SettingsViewProps {
  state: NoirStoreState;
  store: NoirStore;
}

export function SettingsView({ state, store }: SettingsViewProps) {
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  return (
    <div className="noir-section">
      <div>
        <h1 className="noir-view-title">Settings</h1>
        <p className="noir-muted">Playback preferences, source status, and local data controls.</p>
      </div>

      <div className="noir-settings-grid">
        <section className="noir-setting-card">
          <h2 className="noir-section-title">Playback</h2>

          <div className="noir-setting-row">
            <label htmlFor="settings-volume">Default volume ({Math.round(state.playback.volume * 100)}%)</label>
            <input
              id="settings-volume"
              className="noir-range"
              style={{ maxWidth: 150 }}
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={state.playback.volume}
              onChange={(event) =>
                handleStoreAction(store.setVolume(Number(event.target.value)), store, 'Failed to update volume.')
              }
            />
          </div>

          <div className="noir-setting-row">
            <label htmlFor="settings-rate">Playback speed</label>
            <select
              id="settings-rate"
              className="noir-select"
              value={state.playback.playbackRate ?? 1}
              onChange={(event) =>
                handleStoreAction(
                  store.setPlaybackRate(Number(event.target.value)),
                  store,
                  'Failed to update playback speed.',
                )
              }
            >
              <option value={0.75}>0.75×</option>
              <option value={1}>1.0×</option>
              <option value={1.25}>1.25×</option>
              <option value={1.5}>1.5×</option>
              <option value={2}>2.0×</option>
            </select>
          </div>

          <div className="noir-setting-row">
            <span>Lossless-only discovery filter</span>
            <button
              type="button"
              className={['noir-chip', state.losslessOnly ? 'is-active' : ''].filter(Boolean).join(' ')}
              aria-pressed={state.losslessOnly}
              onClick={() =>
                handleStoreAction(
                  store.setLosslessOnly(!state.losslessOnly),
                  store,
                  'Failed to save lossless filter preference.',
                )
              }
            >
              {state.losslessOnly ? 'Enabled' : 'Disabled'}
            </button>
          </div>
        </section>

        <section className="noir-setting-card">
          <h2 className="noir-section-title">Sources</h2>
          {(['local', 'jamendo', 'archive'] as SourceId[]).map((sourceId) => {
            const status = state.sourceStatuses[sourceId] ?? 'unavailable';
            return (
              <div key={sourceId} className="noir-setting-row">
                <span>{SOURCE_LABELS[sourceId]}</span>
                <span className={['noir-badge', status === 'ready' ? 'noir-badge--lossless' : ''].filter(Boolean).join(' ')}>
                  {status}
                </span>
              </div>
            );
          })}
          <p className="noir-muted">
            Jamendo requires public <code>VITE_JAMENDO_CLIENT_ID</code> configuration in <code>.env</code>.
          </p>
        </section>

        <section className="noir-setting-card">
          <h2 className="noir-section-title">History</h2>
          <p className="noir-muted">
            {state.history.length} recent playback entr{state.history.length === 1 ? 'y' : 'ies'} stored locally.
          </p>
          <div>
            <Button
              variant="danger"
              disabled={state.history.length === 0}
              onClick={() => setConfirmClearOpen(true)}
            >
              <Trash2 size={14} /> Clear listening history
            </Button>
          </div>
        </section>
      </div>

      <Modal
        open={confirmClearOpen}
        title="Clear listening history?"
        onClose={() => setConfirmClearOpen(false)}
      >
        <p className="noir-muted">
          This permanently removes your locally stored playback history. Your library and playlists will not be affected.
        </p>
        <div className="noir-modal__actions">
          <Button variant="ghost" onClick={() => setConfirmClearOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              handleStoreAction(
                store.clearHistory().finally(() => setConfirmClearOpen(false)),
                store,
                'Failed to clear listening history.',
              );
            }}
          >
            Clear history
          </Button>
        </div>
      </Modal>
    </div>
  );
}

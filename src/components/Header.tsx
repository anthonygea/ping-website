import { useState } from 'react';
import type { ClientNetworkContext, ConnectionType } from '../types/telemetry';

export type ActiveTab = 'monitor' | 'compare' | 'history';

interface HeaderProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  context: ClientNetworkContext | null;
  latestConnectionType: ConnectionType | null;
  latestBaselineMs: number | null;
  onSaveLabel: (label: string) => Promise<void>;
}

export function Header({
  activeTab,
  onSelectTab,
  context,
  latestConnectionType,
  latestBaselineMs,
  onSaveLabel,
}: HeaderProps) {
  const [editingLabel, setEditingLabel] = useState(false);
  const [labelDraft, setLabelDraft] = useState('');
  const [savingLabel, setSavingLabel] = useState(false);

  const startEdit = () => {
    setLabelDraft(context?.locationLabel ?? '');
    setEditingLabel(true);
  };

  const commitLabel = async () => {
    setSavingLabel(true);
    try {
      await onSaveLabel(labelDraft);
      setEditingLabel(false);
    } finally {
      setSavingLabel(false);
    }
  };

  const locationDisplay = context
    ? [context.city, context.region, context.countryCode].filter(Boolean).join(', ')
    : 'Detecting...';

  return (
    <header className="top-header">
      <div className="header-inner">
        <div className="brand-group">
          <div className="brand-mark" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <circle cx="12" cy="12" r="9" />
              <path d="M3 12h4l2.5-5 4 10 2.5-5H21" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <div>
            <h1 className="brand-title">PeerScope</h1>
            <p className="brand-subtitle">Browser ISP Peering, Latency &amp; Speed Telemetry</p>
          </div>
        </div>

        <nav className="nav-tabs" aria-label="Primary views">
          <button
            id="tab-monitor"
            type="button"
            className={`nav-tab ${activeTab === 'monitor' ? 'active' : ''}`}
            onClick={() => onSelectTab('monitor')}
          >
            Live Probe &amp; Monitor
          </button>
          <button
            id="tab-compare"
            type="button"
            className={`nav-tab ${activeTab === 'compare' ? 'active' : ''}`}
            onClick={() => onSelectTab('compare')}
          >
            Location &amp; ISP Compare
          </button>
          <button
            id="tab-history"
            type="button"
            className={`nav-tab ${activeTab === 'history' ? 'active' : ''}`}
            onClick={() => onSelectTab('history')}
          >
            Run History
          </button>
        </nav>
      </div>

      <div className="identity-strip">
        <div className="identity-inner">
          <div className="identity-facts">
            <div className="fact-item">
              <span className="fact-label">ISP / ASN</span>
              <span className="fact-value">
                {context ? context.ispName : 'Resolving...'}
                {context?.asn ? <span className="badge badge-neutral mono">AS{context.asn}</span> : null}
              </span>
            </div>

            <div className="fact-divider" aria-hidden="true" />

            <div className="fact-item">
              <span className="fact-label">Coarse Location (IP)</span>
              <span className="fact-value">
                {locationDisplay}
                {context?.cfColo ? (
                  <span className="badge badge-neutral mono" title="Nearest Cloudflare Edge PoP">
                    {context.cfColo}
                  </span>
                ) : null}
              </span>
            </div>

            <div className="fact-divider" aria-hidden="true" />

            <div className="fact-item">
              <span className="fact-label">IP Source Fingerprint</span>
              <span className="fact-value mono">
                {context ? `${context.ipMasked} · ${context.ipHash}` : '--'}
              </span>
            </div>

            <div className="fact-divider" aria-hidden="true" />

            <div className="fact-item">
              <span className="fact-label">Location Tag</span>
              {editingLabel ? (
                <span className="label-editor">
                  <input
                    id="location-label-input"
                    className="label-input"
                    type="text"
                    maxLength={48}
                    placeholder="e.g. Home Fiber, Office"
                    value={labelDraft}
                    onChange={(e) => setLabelDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void commitLabel();
                      if (e.key === 'Escape') setEditingLabel(false);
                    }}
                    autoFocus
                  />
                  <button
                    id="save-location-label-btn"
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={savingLabel}
                    onClick={() => void commitLabel()}
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setEditingLabel(false)}
                  >
                    Cancel
                  </button>
                </span>
              ) : (
                <span className="fact-value">
                  {context?.locationLabel ? (
                    <span>{context.locationLabel}</span>
                  ) : (
                    <span style={{ color: 'var(--ink-muted)', fontWeight: 500 }}>Unlabeled</span>
                  )}
                  <button
                    id="edit-location-label-btn"
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={startEdit}
                  >
                    {context?.locationLabel ? 'Edit' : 'Tag Location'}
                  </button>
                </span>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {latestConnectionType ? (
              <span
                className={`badge ${latestConnectionType === 'wired' ? 'badge-wired' : 'badge-wireless'}`}
                title="Classified via local service baseline (< 5 ms = Wired)"
              >
                {latestConnectionType === 'wired' ? 'Wired (< 5 ms)' : 'Wireless / Non-Wired (≥ 5 ms)'}
                {latestBaselineMs !== null ? <span className="mono">· {latestBaselineMs} ms</span> : null}
              </span>
            ) : (
              <span className="badge badge-neutral">Link type: run probe (&lt; 5 ms check)</span>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}

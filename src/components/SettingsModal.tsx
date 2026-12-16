import React, { useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  ExternalLink,
  Minus,
  Monitor,
  MousePointerClick,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  WrapText,
  X,
} from 'lucide-react';
import { isTauriRuntime } from '../storage/workspaceFs';

export interface UpdateCheckStatus {
  available: boolean;
  latestVersion?: string;
  releaseUrl?: string;
  notes?: string;
  error?: string;
}

interface SettingsModalProps {
  open: boolean;
  fontSize: number;
  wordWrap: boolean;
  fxEnabled: boolean;
  predictionEnabled: boolean;
  followSystemTheme: boolean;
  androidUpdateCheckEnabled: boolean;
  onChangeFontSize: (size: number) => void;
  onToggleWordWrap: (wrap: boolean) => void;
  onToggleFx: (enabled: boolean) => void;
  onTogglePrediction: (enabled: boolean) => void;
  onToggleFollowSystemTheme: (follow: boolean) => void;
  onToggleAndroidUpdateCheck: (enabled: boolean) => void;
  onCheckUpdates?: () => Promise<UpdateCheckStatus>;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  fontSize,
  wordWrap,
  fxEnabled,
  predictionEnabled,
  followSystemTheme,
  androidUpdateCheckEnabled,
  onChangeFontSize,
  onToggleWordWrap,
  onToggleFx,
  onTogglePrediction,
  onToggleFollowSystemTheme,
  onToggleAndroidUpdateCheck,
  onCheckUpdates,
  onClose,
}) => {
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckStatus | null>(null);

  if (!open) return null;

  const handleRunUpdateCheck = async () => {
    if (!onCheckUpdates || checkingUpdate) return;
    setCheckingUpdate(true);
    setUpdateResult(null);
    try {
      const res = await onCheckUpdates();
      setUpdateResult(res);
    } catch (err) {
      setUpdateResult({
        available: false,
        error: err instanceof Error ? err.message : 'Update check failed.',
      });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleOpenReleaseUrl = async (url: string) => {
    if (isTauriRuntime()) {
      try {
        const { openUrl } = await import('@tauri-apps/plugin-opener');
        await openUrl(url);
        return;
      } catch {
        // fallback below
      }
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card settings-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Velora Settings"
      >
        <div className="modal-header">
          <div className="modal-title-group">
            <Settings size={17} />
            <div>
              <h3>Velora Settings</h3>
              <p>Editor preferences, Touch EFX, OS theme sync &amp; offline status</p>
            </div>
          </div>
          <button className="icon-btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <div className="settings-body">
          {/* Offline Engine Status Card */}
          <div className="settings-status-banner">
            <div className="settings-status-left">
              <ShieldCheck size={18} />
              <div>
                <div className="settings-status-title">100% Offline Engine Active</div>
                <div className="settings-status-sub">
                  Zero telemetry, zero cloud AI calls, bundled fonts, grammars &amp; WASM runtimes
                </div>
              </div>
            </div>
            <span className="runtime-pill ok">v1.0.0</span>
          </div>

          {/* Editor Section */}
          <div className="settings-section">
            <div className="settings-section-title">Editor &amp; Workspace</div>

            <div className="settings-row">
              <div className="settings-row-info">
                <Cpu size={15} />
                <div>
                  <div className="settings-row-label">Editor Font Size</div>
                  <div className="settings-row-sub">CodeMirror 6 monospace font size (11–22px)</div>
                </div>
              </div>
              <div className="settings-stepper">
                <button
                  className="icon-btn-sm"
                  onClick={() => onChangeFontSize(Math.max(11, fontSize - 1))}
                  aria-label="Decrease font size"
                >
                  <Minus size={13} />
                </button>
                <span className="settings-stepper-val">{fontSize}px</span>
                <button
                  className="icon-btn-sm"
                  onClick={() => onChangeFontSize(Math.min(22, fontSize + 1))}
                  aria-label="Increase font size"
                >
                  <Plus size={13} />
                </button>
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-info">
                <WrapText size={15} />
                <div>
                  <div className="settings-row-label">Word Wrap</div>
                  <div className="settings-row-sub">Wrap long lines cleanly inside the editor viewport</div>
                </div>
              </div>
              <label className="velora-toggle-switch">
                <input
                  type="checkbox"
                  checked={wordWrap}
                  onChange={(e) => onToggleWordWrap(e.target.checked)}
                  aria-label="Toggle word wrap"
                />
                <span className="velora-toggle-track" />
              </label>
            </div>

            <div className="settings-row">
              <div className="settings-row-info">
                <Sparkles size={15} />
                <div>
                  <div className="settings-row-label">Smart Syntax Prediction</div>
                  <div className="settings-row-sub">Inline ghost completions &amp; snippet suggestions</div>
                </div>
              </div>
              <label className="velora-toggle-switch">
                <input
                  type="checkbox"
                  checked={predictionEnabled}
                  onChange={(e) => onTogglePrediction(e.target.checked)}
                  aria-label="Toggle smart syntax prediction"
                />
                <span className="velora-toggle-track" />
              </label>
            </div>
          </div>

          {/* Appearance & EFX Section */}
          <div className="settings-section">
            <div className="settings-section-title">Appearance &amp; Touch EFX</div>

            <div className="settings-row">
              <div className="settings-row-info">
                <Monitor size={15} />
                <div>
                  <div className="settings-row-label">Follow OS Light / Dark Theme</div>
                  <div className="settings-row-sub">Sync automatically with system dark/light preference</div>
                </div>
              </div>
              <label className="velora-toggle-switch">
                <input
                  type="checkbox"
                  checked={followSystemTheme}
                  onChange={(e) => onToggleFollowSystemTheme(e.target.checked)}
                  aria-label="Follow OS Light/Dark theme"
                />
                <span className="velora-toggle-track" />
              </label>
            </div>

            <div className="settings-row">
              <div className="settings-row-info">
                <MousePointerClick size={15} />
                <div>
                  <div className="settings-row-label">Theme Cursor &amp; Touch EFX</div>
                  <div className="settings-row-sub">Animated cursor halo on desktop &amp; touch bursts on mobile</div>
                </div>
              </div>
              <label className="velora-toggle-switch">
                <input
                  type="checkbox"
                  checked={fxEnabled}
                  onChange={(e) => onToggleFx(e.target.checked)}
                  aria-label="Toggle Touch EFX"
                />
                <span className="velora-toggle-track" />
              </label>
            </div>
          </div>

          {/* Updates Section */}
          <div className="settings-section">
            <div className="settings-section-title">Updates (Opt-In Only)</div>

            <div className="settings-row">
              <div className="settings-row-info">
                <RefreshCw size={15} />
                <div>
                  <div className="settings-row-label">Allow Android Release Checks</div>
                  <div className="settings-row-sub">
                    Off by default to keep Velora 100% offline. Queries GitHub Releases only when enabled.
                  </div>
                </div>
              </div>
              <label className="velora-toggle-switch">
                <input
                  type="checkbox"
                  checked={androidUpdateCheckEnabled}
                  onChange={(e) => onToggleAndroidUpdateCheck(e.target.checked)}
                  aria-label="Allow Android release checks"
                />
                <span className="velora-toggle-track" />
              </label>
            </div>

            {onCheckUpdates && (
              <div className="settings-update-actions">
                <button
                  type="button"
                  className="settings-check-btn"
                  disabled={checkingUpdate}
                  onClick={handleRunUpdateCheck}
                >
                  <RefreshCw size={13} className={checkingUpdate ? 'spin' : ''} />
                  <span>{checkingUpdate ? 'Checking for updates...' : 'Check for New Version'}</span>
                </button>

                {updateResult && (
                  <div className={`settings-update-result ${updateResult.error ? 'is-error' : updateResult.available ? 'is-available' : 'is-latest'}`}>
                    {updateResult.error ? (
                      <span>{updateResult.error}</span>
                    ) : updateResult.available ? (
                      <div className="update-avail-row">
                        <span>New version v{updateResult.latestVersion} is available!</span>
                        {updateResult.releaseUrl && (
                          <button
                            type="button"
                            className="text-chip-btn"
                            onClick={() => handleOpenReleaseUrl(updateResult.releaseUrl!)}
                          >
                            <span>View Release</span>
                            <ExternalLink size={11} />
                          </button>
                        )}
                      </div>
                    ) : (
                      <span className="update-ok-row">
                        <CheckCircle2 size={13} />
                        <span>You are running the latest version (v1.0.0).</span>
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

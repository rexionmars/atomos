import React from 'react';
import { useUIStore, type ActivePage } from '../../stores/ui.store';
import { useCameraStore } from '../../stores/camera.store';

// ── SVG icon primitives ────────────────────────────────────────────────────
const IconCamera = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
    <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>
    <circle cx="12" cy="13" r="4"/>
  </svg>
);
const IconLayers = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
    <polygon points="12 2 2 7 12 12 22 7 12 2"/>
    <polyline points="2 17 12 22 22 17"/>
    <polyline points="2 12 12 17 22 12"/>
  </svg>
);
const IconSettings = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
    <circle cx="12" cy="12" r="3"/>
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
  </svg>
);
const IconRobot = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
    <rect x="8" y="18" width="8" height="3" rx="1"/>
    <line x1="12" y1="18" x2="12" y2="14"/>
    <circle cx="12" cy="13" r="1.5"/>
    <line x1="12" y1="11.5" x2="7" y2="8"/>
    <circle cx="6.5" cy="7.5" r="1.5"/>
    <line x1="12" y1="11.5" x2="17" y2="8"/>
    <circle cx="17.5" cy="7.5" r="1.5"/>
    <line x1="6.5" y1="6" x2="6.5" y2="4"/>
    <line x1="17.5" y1="6" x2="17.5" y2="4"/>
  </svg>
);
const IconFlask = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
    <path d="M9 3h6M9 3v6l-5 9a1 1 0 0 0 .9 1.5h10.2A1 1 0 0 0 21 18l-5-9V3"/>
    <line x1="6.5" y1="15" x2="17.5" y2="15"/>
  </svg>
);
const IconSpectral = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
    <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
    <circle cx="5" cy="19" r="1.5" fill="currentColor" stroke="none"/>
    <circle cx="9" cy="5" r="1.5" fill="currentColor" stroke="none"/>
    <circle cx="15" cy="19" r="1.5" fill="currentColor" stroke="none"/>
    <circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/>
  </svg>
);
const IconApplied = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
    <circle cx="12" cy="12" r="3"/>
    <path d="M12 2v3M12 19v3M4.22 4.22l2.12 2.12M17.66 17.66l2.12 2.12M2 12h3M19 12h3M4.22 19.78l2.12-2.12M17.66 6.34l2.12-2.12"/>
  </svg>
);
const IconSoil = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
    <path d="M2 20h20"/>
    <path d="M4 20c0-4 2-7 8-7s8 3 8 7"/>
    <path d="M8 13c0-2 1-4 4-4s4 2 4 4"/>
    <circle cx="12" cy="7" r="2"/>
    <path d="M12 5V3"/>
  </svg>
);
const IconMeat = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
    <path d="M19 5c-1.5 0-2.8.5-3.8 1.3L7 14l-2 2a3 3 0 0 0 4.2 4.2l2-2 7.7-8.2C19.5 8.8 20 7.5 20 6a1 1 0 0 0-1-1z"/>
    <path d="M10.5 8.5a2.5 2.5 0 1 0-3.5 3.5"/>
  </svg>
);

interface NavItem { page: ActivePage; icon: React.FC; label: string; }

const navItems: NavItem[] = [
  { page: 'capture',  icon: IconCamera,   label: 'Capture' },
  { page: 'spectral', icon: IconSpectral, label: 'Spectral' },
  { page: 'applied',  icon: IconApplied,  label: 'Applied' },
  { page: 'soil',     icon: IconSoil,     label: 'Soil' },
  { page: 'meat',     icon: IconMeat,     label: 'Meat' },
  { page: 'chemical', icon: IconFlask,    label: 'Chemical' },
  { page: 'robot',    icon: IconRobot,    label: 'Robot' },
];

// ── TopBar metric pill ─────────────────────────────────────────────────────
interface MetricProps {
  icon: React.ReactNode;
  value: string;
  unit?: string;
}
const Metric: React.FC<MetricProps> = ({ icon, value, unit }) => (
  <div className="flex items-center gap-1.5 px-3 h-full border-l border-msi-border">
    <span className="text-msi-muted">{icon}</span>
    <span className="text-msi-text text-xs font-mono font-semibold">{value}</span>
    {unit && <span className="text-msi-muted text-[10px]">{unit}</span>}
  </div>
);

// ── Main layout ────────────────────────────────────────────────────────────
interface MainLayoutProps { children: React.ReactNode; }

const MainLayout: React.FC<MainLayoutProps> = ({ children }) => {
  const { activePage, setActivePage } = useUIStore();
  const { stream, isStreaming } = useCameraStore();

  // Derive live stream metrics
  const streamTrack  = stream?.getVideoTracks()[0];
  const streamSettings = streamTrack?.getSettings();
  const resStr = streamSettings?.width
    ? `${streamSettings.width}x${streamSettings.height}`
    : '--';
  const fpsStr = streamSettings?.frameRate
    ? `${Math.round(streamSettings.frameRate)}`
    : '--';

  const now = new Date();
  const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="flex flex-col h-screen w-screen bg-msi-bg text-msi-text overflow-hidden">

      {/* ── Top bar ────────────────────────────────────────────────── */}
      <header
        className="h-11 bg-msi-surface border-b border-msi-border flex items-center shrink-0 px-3 gap-3"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        {/* Logo */}
        <div
          className="flex items-center gap-2.5 mr-2"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <div className="w-7 h-7 bg-msi-accent flex items-center justify-center rounded-sm">
            <span className="text-white font-bold text-[10px] tracking-widest">AT</span>
          </div>
          <span className="text-msi-text text-sm font-semibold tracking-wide uppercase">Atomos</span>
        </div>

        {/* Search — decorative */}
        <div
          className="flex items-center gap-2 px-3 h-7 bg-msi-panel border border-msi-border rounded text-msi-muted text-xs w-40"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
          search
        </div>

        {/* Right metrics */}
        <div
          className="ml-auto flex items-center h-full"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <Metric
            icon={
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="2" y="2" width="20" height="20" rx="2"/>
                <line x1="12" y1="6" x2="12" y2="12"/><line x1="12" y1="16" x2="12" y2="18"/>
              </svg>
            }
            value={resStr}
          />
          <Metric
            icon={
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
              </svg>
            }
            value={fpsStr}
            unit="fps"
          />
          <Metric
            icon={
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="12" cy="19" r="1"/>
              </svg>
            }
            value={isStreaming ? 'LIVE' : 'IDLE'}
          />
          <div className="flex items-center gap-1.5 px-3 h-full border-l border-msi-border">
            <span className="text-msi-text text-xs font-mono font-semibold">{timeStr}</span>
          </div>
        </div>
      </header>

      {/* ── Body: sidebar + content ───────────────────────────────── */}
      <div className="flex flex-1 overflow-hidden">

        {/* Sidebar */}
        <nav className="w-12 bg-msi-surface border-r border-msi-border flex flex-col items-center pt-3 pb-4 gap-1 shrink-0">
          {navItems.map(({ page, icon: Icon, label }) => (
            <button
              key={page}
              onClick={() => setActivePage(page)}
              title={label}
              className={`w-9 h-9 rounded flex items-center justify-center transition-colors ${
                activePage === page
                  ? 'bg-msi-accent/15 text-msi-accent'
                  : 'text-msi-muted hover:text-msi-text hover:bg-msi-card'
              }`}
            >
              <Icon />
            </button>
          ))}

          <div className="flex-1" />

          <button
            className="w-9 h-9 rounded flex items-center justify-center text-msi-muted hover:text-msi-text hover:bg-msi-card transition-colors"
            title="Settings"
          >
            <IconSettings />
          </button>
        </nav>

        {/* Page content */}
        <div className="flex-1 overflow-hidden">
          {children}
        </div>
      </div>
    </div>
  );
};

export default MainLayout;

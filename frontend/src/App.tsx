import {
  type CSSProperties,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppConfig, CurrentState, getJson } from './api';
import { Overview } from './components/Overview';
import { translate } from './i18n';
import { TemperatureIcon } from './components/icons';

type View = 'overview' | 'temperatures' | 'history' | 'settings';
const HistoryView = lazy(() =>
  import('./components/HistoryView').then((module) => ({ default: module.HistoryView })),
);
const TemperatureView = lazy(() =>
  import('./components/TemperatureView').then((module) => ({
    default: module.TemperatureView,
  })),
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((module) => ({ default: module.SettingsView })),
);

function MenuIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

function StatusIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 13h3l2-7 4 14 2-7h5" />
    </svg>
  );
}

function HistoryIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 19V5M4 19h16M7 15l4-4 3 2 5-6" />
    </svg>
  );
}

export function App() {
  const queryClient = useQueryClient();
  const fetchingQueries = useIsFetching();
  const [view, setView] = useState<View>('overview');
  const [settingsSection, setSettingsSection] = useState('app');
  const [menuOpen, setMenuOpen] = useState(false);
  const [manualRefresh, setManualRefresh] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const refreshing = manualRefresh;
  const refreshInProgress = useRef(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const pullDistanceRef = useRef(0);
  const config = useQuery({
    queryKey: ['config'],
    queryFn: () => getJson<AppConfig>('/api/config'),
  });
  const language = config.data?.language ?? 'es';
  const t = (key: string) => translate(language, key);
  const state = useQuery({
    queryKey: ['state'],
    queryFn: () => getJson<CurrentState>('/api/state'),
    refetchInterval: 60_000,
  });
  const initialLoading = !manualRefresh && fetchingQueries > 0 && !state.data;
  const warning = state.data?.alarm.active || state.data?.emergency;
  const statusText = state.data
    ? state.data.alarm.active
      ? t('alarm')
      : state.data.emergency
        ? t('emergency')
        : state.data.powered
          ? t('operational')
          : t('stopped')
    : '';

  const refresh = useCallback(async () => {
    if (refreshInProgress.current) return;
    refreshInProgress.current = true;
    setManualRefresh(true);
    try {
      await queryClient.refetchQueries({ type: 'active' });
      await new Promise((resolve) => window.setTimeout(resolve, 350));
    } finally {
      setManualRefresh(false);
      refreshInProgress.current = false;
    }
  }, [queryClient]);

  useEffect(() => {
    const resetPull = () => {
      pullDistanceRef.current = 0;
      setPullDistance(0);
      touchStart.current = null;
    };
    const onTouchStart = (event: TouchEvent) => {
      if (
        menuOpen ||
        refreshInProgress.current ||
        window.scrollY > 0 ||
        event.touches.length !== 1 ||
        document.querySelector('[aria-modal="true"]')
      ) {
        touchStart.current = null;
        return;
      }
      touchStart.current = {
        x: event.touches[0].clientX,
        y: event.touches[0].clientY,
      };
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!touchStart.current || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const vertical = touch.clientY - touchStart.current.y;
      const horizontal = Math.abs(touch.clientX - touchStart.current.x);
      if (vertical <= 0 || horizontal > vertical) {
        resetPull();
        return;
      }
      if (event.cancelable) event.preventDefault();
      const distance = Math.min(96, vertical * 0.45);
      pullDistanceRef.current = distance;
      setPullDistance(distance);
    };
    const onTouchEnd = () => {
      const shouldRefresh = pullDistanceRef.current >= 64;
      resetPull();
      if (shouldRefresh) void refresh();
    };
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', resetPull, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', resetPull);
    };
  }, [menuOpen, refresh]);

  useEffect(() => {
    if (!menuOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', close);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', close);
    };
  }, [menuOpen]);

  const navigate = (next: View, section = 'app') => {
    window.dispatchEvent(new Event('easynet:hide-chart-tooltip'));
    setView(next);
    setSettingsSection(section);
    setMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="app">
      <header className="app-bar">
        <button
          className="brand"
          onClick={() => {
            if (view === 'overview') void refresh();
            else navigate('overview');
          }}
          aria-label={t('overview')}
          aria-busy={refreshing}
          title={view === 'overview' ? t('refresh') : t('overview')}
        >
          <div className="brand-mark">E</div>
          <h1>Easynet</h1>
        </button>
        <div className="app-bar-actions">
          {state.data && (
            <div
              className={warning ? 'status alarm' : 'status'}
              title={statusText}
              aria-label={statusText}
            >
              <span className="status-indicator" aria-hidden="true">
                {warning ? (
                  <svg viewBox="0 0 24 24">
                    <path d="M12 8v5m0 3h.01M12 3 2 21h20L12 3Z" />
                  </svg>
                ) : state.data.powered ? (
                  <svg viewBox="0 0 24 24">
                    <path d="M12 3v9m-4.5-6.5a8 8 0 1 0 9 0" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24">
                    <path d="M6 12h12" />
                  </svg>
                )}
              </span>
              <span className="status-label">{statusText}</span>
            </div>
          )}
          <button
            className="icon-button"
            onClick={() => setMenuOpen((open) => !open)}
            disabled={!config.data}
            aria-label={t('menu')}
            aria-expanded={menuOpen}
            title={t('menu')}
          >
            <MenuIcon />
          </button>
        </div>
      </header>
      {(pullDistance > 0 || refreshing || initialLoading) && (
        <div
          className="refresh-indicator visible"
          style={{ '--pull-distance': `${pullDistance}px` } as CSSProperties}
          role="status"
          aria-live="polite"
        >
          <span
            className={refreshing ? 'refresh-spinner spinning' : 'refresh-spinner'}
            aria-hidden="true"
          />
          <span>
            {initialLoading
              ? t('loadingData')
              : refreshing
                ? t('refreshing')
              : pullDistance >= 64
                ? t('releaseToRefresh')
                : t('pullToRefresh')}
          </span>
        </div>
      )}

      <main>
        <div className="content">
          {view === 'settings' && config.data ? (
            <Suspense fallback={<div className="loading compact">{t('loadingSettings')}</div>}>
              <SettingsView
                appConfig={config.data}
                language={language}
                initialSection={settingsSection}
                onAppConfigSaved={async () => {
                  await config.refetch();
                }}
              />
            </Suspense>
          ) : view === 'history' ? (
            <Suspense fallback={<div className="loading compact">{t('loadingHistory')}</div>}>
              <HistoryView language={language} />
            </Suspense>
          ) : view === 'temperatures' ? (
            <Suspense fallback={<div className="loading compact">{t('loadingTemperatures')}</div>}>
              <TemperatureView
                language={language}
                temperatureUnit={config.data?.temperature_unit ?? 'c'}
                state={state.data}
              />
            </Suspense>
          ) : state.isPending ? (
            <div className="loading compact">{t('connecting')}</div>
          ) : !state.data ? (
            <section className="chart-card error">
              <h2>{t('unavailable')}</h2>
              <p>{t('unavailableBody')}</p>
              <button onClick={() => state.refetch()}>{t('retry')}</button>
            </section>
          ) : (
            <Overview
              data={state.isError ? { ...state.data, freshness: 'stale' } : state.data}
              temperatureUnit={config.data?.temperature_unit ?? 'c'}
              language={language}
            />
          )}
        </div>
      </main>
      {menuOpen && (
        <div className="app-menu-backdrop" onMouseDown={() => setMenuOpen(false)}>
          <nav
            className="app-menu"
            aria-label={t('sections')}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="app-menu-header">
              <strong>{t('menu')}</strong>
              <button className="icon-button" onClick={() => setMenuOpen(false)} aria-label={t('close')}>×</button>
            </div>
            <button className={view === 'overview' ? 'selected' : ''} onClick={() => navigate('overview')}><StatusIcon />{t('overview')}</button>
            <button className={view === 'temperatures' ? 'selected' : ''} onClick={() => navigate('temperatures')}><TemperatureIcon />{t('temperatures')}</button>
            <button className={view === 'history' ? 'selected' : ''} onClick={() => navigate('history')}><HistoryIcon />{t('history')}</button>
            <div className="app-menu-divider" />
            <button className={view === 'settings' && settingsSection === 'app' ? 'selected' : ''} onClick={() => navigate('settings', 'app')}>{t('application')}</button>
            <button className={view === 'settings' && settingsSection === 'system' ? 'selected' : ''} onClick={() => navigate('settings', 'system')}>{t('system')}</button>
            <button className={view === 'settings' && settingsSection === 'heating' ? 'selected' : ''} onClick={() => navigate('settings', 'heating')}>{t('heating')}</button>
            <button className={view === 'settings' && settingsSection === 'dhw' ? 'selected' : ''} onClick={() => navigate('settings', 'dhw')}>{t('dhw')}</button>
            <button className={view === 'settings' && settingsSection === 'cooling' ? 'selected' : ''} onClick={() => navigate('settings', 'cooling')}>{t('cooling')}</button>
            <button className={view === 'settings' && settingsSection === 'pool' ? 'selected' : ''} onClick={() => navigate('settings', 'pool')}>{t('pool')}</button>
            <button className={view === 'settings' && settingsSection === 'scheduling' ? 'selected' : ''} onClick={() => navigate('settings', 'scheduling')}>{t('scheduling')}</button>
            <button className={view === 'settings' && settingsSection === 'alarms' ? 'selected' : ''} onClick={() => navigate('settings', 'alarms')}>{t('alarms')}</button>
          </nav>
        </div>
      )}
    </div>
  );
}


import { useCallback, useEffect, useRef, useState } from 'react';
import { CompareView } from './components/CompareView';
import { Header, type ActiveTab } from './components/Header';
import { HistoryView } from './components/HistoryView';
import { LiveMonitorView } from './components/LiveMonitorView';
import { TARGET_PRESETS } from './config/targets';
import { runFullMeasurement, type CompletedMeasurement } from './engine/probeEngine';
import {
  MAX_AUTO_RUNS_PER_24H,
  computeNextRunTime,
  getClientRunTimestamps24h,
  loadSchedulerConfig,
  recordClientRunTimestamp,
  saveSchedulerConfig,
} from './engine/scheduler';
import {
  fetchComparison,
  fetchNetworkContext,
  fetchTestRuns,
  saveTestRun,
  updateLocationLabel,
} from './services/api';
import type {
  ClientNetworkContext,
  ComparePayload,
  ConnectionType,
  LiveRunProgress,
  RunMode,
  SchedulerConfig,
  TestRunSummary,
} from './types/telemetry';

const DEFAULT_SELECTED_TARGETS = TARGET_PRESETS.all;

const INITIAL_PROGRESS: LiveRunProgress = {
  phase: 'idle',
  currentLabel: '',
  completedSteps: 0,
  totalSteps: 0,
  localBaselineMs: null,
  closestTargetName: null,
  l4MinRttMs: null,
  edgeColo: null,
  connectionType: null,
  probes: [],
  downloadMbps: null,
  uploadMbps: null,
  speedProvider: null,
  rpm: null,
  rpmRating: null,
  loadedRttMedianMs: null,
  loadedRttP95Ms: null,
  appleRttMs: null,
};

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('monitor');
  const [context, setContext] = useState<ClientNetworkContext | null>(null);

  // Live run state
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<LiveRunProgress>(INITIAL_PROGRESS);
  const [latestResult, setLatestResult] = useState<CompletedMeasurement | null>(null);
  const [lastSavedStatus, setLastSavedStatus] = useState<{
    savedTo: 'd1' | 'local';
    warning?: string;
  } | null>(null);
  const [selectedTargetIds, setSelectedTargetIds] = useState<string[]>(DEFAULT_SELECTED_TARGETS);
  const [includeSpeedManual, setIncludeSpeedManual] = useState(true);

  // Scheduler state
  const [schedulerConfig, setSchedulerConfig] = useState<SchedulerConfig>(() => loadSchedulerConfig());
  const [nextScheduledAt, setNextScheduledAt] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [autoRunsToday, setAutoRunsToday] = useState(() => getClientRunTimestamps24h().length);
  const [wakeLockActive, setWakeLockActive] = useState(false);

  // Comparison & History state
  const [compareConnType, setCompareConnType] = useState<ConnectionType>('wired');
  const [compareDays, setCompareDays] = useState(30);
  const [compareData, setCompareData] = useState<ComparePayload | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);

  const [historyFilter, setHistoryFilter] = useState<ConnectionType | 'all'>('all');
  const [historyRuns, setHistoryRuns] = useState<TestRunSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const isRunningRef = useRef(false);
  const contextRef = useRef<ClientNetworkContext | null>(null);

  useEffect(() => {
    contextRef.current = context;
  }, [context]);

  // Initial load of client IP / ISP / coarse location context
  const loadContext = useCallback(async () => {
    const ctx = await fetchNetworkContext();
    setContext(ctx);
  }, []);

  const loadComparison = useCallback(
    async (connType: ConnectionType = compareConnType, days: number = compareDays) => {
      setCompareLoading(true);
      try {
        const res = await fetchComparison(connType, days);
        setCompareData(res);
      } finally {
        setCompareLoading(false);
      }
    },
    [compareConnType, compareDays]
  );

  const loadHistory = useCallback(
    async (filter: ConnectionType | 'all' = historyFilter) => {
      setHistoryLoading(true);
      try {
        const res = await fetchTestRuns({ connectionType: filter, limit: 80 });
        setHistoryRuns(res.runs);
      } finally {
        setHistoryLoading(false);
      }
    },
    [historyFilter]
  );

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  useEffect(() => {
    if (activeTab === 'compare') {
      void loadComparison(compareConnType, compareDays);
    } else if (activeTab === 'history') {
      void loadHistory(historyFilter);
    }
  }, [activeTab, compareConnType, compareDays, historyFilter, loadComparison, loadHistory]);

  // Execute a full browser measurement and persist to Cloudflare D1 (or local fallback)
  const executeRun = useCallback(
    async (runMode: RunMode, includeSpeed: boolean) => {
      if (isRunningRef.current) return;

      if (runMode === 'scheduled') {
        const recent = getClientRunTimestamps24h();
        setAutoRunsToday(recent.length);
        if (recent.length >= MAX_AUTO_RUNS_PER_24H) {
          return;
        }
      }

      isRunningRef.current = true;
      setIsRunning(true);
      setLastSavedStatus(null);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const currentCtx = contextRef.current ?? (await fetchNetworkContext());
        setContext(currentCtx);

        const measurement = await runFullMeasurement({
          targetIds: selectedTargetIds,
          runMode,
          includeSpeedTest: includeSpeed,
          clientCountryCode: currentCtx.countryCode,
          signal: controller.signal,
          onProgress: (p) => setProgress(p),
        });

        setLatestResult(measurement);
        // Align Compare default split with the user's detected connection type
        setCompareConnType(measurement.connectionType);

        if (runMode === 'scheduled') {
          const updatedTimestamps = recordClientRunTimestamp();
          setAutoRunsToday(updatedTimestamps.length);
        }

        setProgress((prev) => ({
          ...prev,
          phase: 'saving',
          currentLabel: 'Recording results to Cloudflare D1...',
        }));

        const saved = await saveTestRun(measurement, runMode, currentCtx);
        setLastSavedStatus({ savedTo: saved.savedTo, warning: saved.warning });
        setProgress((prev) => ({
          ...prev,
          phase: 'complete',
          currentLabel: 'Completed and recorded.',
        }));

        // Refresh context counters & comparisons in background
        void loadContext();
        void loadComparison(measurement.connectionType, compareDays);
        void loadHistory(historyFilter);
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') {
          setProgress({
            ...INITIAL_PROGRESS,
            phase: 'idle',
            currentLabel: 'Test cancelled.',
          });
        } else {
          setProgress((prev) => ({
            ...prev,
            phase: 'error',
            errorMessage: err instanceof Error ? err.message : 'Measurement failed.',
          }));
        }
      } finally {
        isRunningRef.current = false;
        setIsRunning(false);
        abortRef.current = null;
      }
    },
    [selectedTargetIds, loadContext, loadComparison, loadHistory, compareDays, historyFilter]
  );

  // Scheduler lifecycle with randomized anti-burst jitter & visibility wake recovery
  useEffect(() => {
    saveSchedulerConfig(schedulerConfig);

    if (!schedulerConfig.enabled) {
      setNextScheduledAt(null);
      return;
    }

    const scheduledTarget = computeNextRunTime(schedulerConfig.intervalHours);
    setNextScheduledAt(scheduledTarget);

    let nextAt = scheduledTarget;

    const tick = () => {
      const now = Date.now();
      setNowMs(now);
      if (now >= nextAt) {
        // Always advance schedule before running so sleep/wake never triggers bursts
        nextAt = computeNextRunTime(schedulerConfig.intervalHours, now);
        setNextScheduledAt(nextAt);
        void executeRun('scheduled', schedulerConfig.includeSpeedTest);
      }
    };

    const intervalId = window.setInterval(tick, 1000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [schedulerConfig, executeRun]);

  // Optional Screen Wake Lock while Auto-Monitor is active
  useEffect(() => {
    let sentinel: { release: () => Promise<void> } | null = null;
    let cancelled = false;

    const requestLock = async () => {
      if (!schedulerConfig.enabled || !schedulerConfig.keepAwake) {
        setWakeLockActive(false);
        return;
      }
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      if (!nav.wakeLock) return;
      try {
        sentinel = await nav.wakeLock.request('screen');
        if (!cancelled) setWakeLockActive(true);
      } catch {
        setWakeLockActive(false);
      }
    };

    void requestLock();

    return () => {
      cancelled = true;
      setWakeLockActive(false);
      void sentinel?.release().catch(() => {});
    };
  }, [schedulerConfig.enabled, schedulerConfig.keepAwake]);

  const handleToggleTarget = (id: string) => {
    setSelectedTargetIds((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev; // Keep at least 1 peering target
        return prev.filter((t) => t !== id);
      }
      return [...prev, id];
    });
  };

  const handleSaveLabel = async (label: string) => {
    const res = await updateLocationLabel(label);
    setContext((prev) => (prev ? { ...prev, locationLabel: res.label } : prev));
    if (activeTab === 'compare') {
      void loadComparison(compareConnType, compareDays);
    }
  };

  const handleCancelRun = () => {
    abortRef.current?.abort();
  };

  return (
    <div className="app-shell">
      <Header
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        context={context}
        latestConnectionType={latestResult?.connectionType ?? progress.connectionType}
        latestBaselineMs={latestResult?.localBaselineMs ?? progress.localBaselineMs}
        onSaveLabel={handleSaveLabel}
      />

      <main className="main-content">
        {activeTab === 'monitor' ? (
          <LiveMonitorView
            context={context}
            isRunning={isRunning}
            progress={progress}
            latestResult={latestResult}
            lastSavedStatus={lastSavedStatus}
            selectedTargetIds={selectedTargetIds}
            onToggleTarget={handleToggleTarget}
            onApplyPreset={(ids) => setSelectedTargetIds(ids)}
            includeSpeedManual={includeSpeedManual}
            onToggleIncludeSpeedManual={setIncludeSpeedManual}
            onRunNow={() => void executeRun('manual', includeSpeedManual)}
            onCancelRun={handleCancelRun}
            schedulerConfig={schedulerConfig}
            onUpdateScheduler={setSchedulerConfig}
            nextScheduledAt={nextScheduledAt}
            nowMs={nowMs}
            autoRunsToday={autoRunsToday}
            wakeLockActive={wakeLockActive}
          />
        ) : null}

        {activeTab === 'compare' ? (
          <CompareView
            connectionType={compareConnType}
            onChangeConnectionType={setCompareConnType}
            days={compareDays}
            onChangeDays={setCompareDays}
            data={compareData}
            loading={compareLoading}
            currentIpHash={context?.ipHash ?? null}
            onRefresh={() => void loadComparison(compareConnType, compareDays)}
          />
        ) : null}

        {activeTab === 'history' ? (
          <HistoryView
            runs={historyRuns}
            loading={historyLoading}
            filterConnection={historyFilter}
            onChangeFilterConnection={setHistoryFilter}
            onRefresh={() => void loadHistory(historyFilter)}
          />
        ) : null}
      </main>

      <footer className="app-footer">
        <span>
          PeerScope · Hosted on Cloudflare Pages + D1 · All peering probes run directly from your local browser.
        </span>
        <span className="mono">
          Wired rule: min(1.1.1.1, 8.8.8.8) &lt; 5.0 ms · IP stored as salted SHA-256 source hash
        </span>
      </footer>
    </div>
  );
}

export default App;

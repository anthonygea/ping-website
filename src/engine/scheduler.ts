import type { SchedulerConfig } from '../types/telemetry';

const STORAGE_KEY = 'peerscope_scheduler_v1';
const RUN_TIMESTAMPS_KEY = 'peerscope_run_timestamps_v1';

// Hard client-side anti-ban guardrails
export const MAX_AUTO_RUNS_PER_24H = 12;
export const MIN_AUTO_INTERVAL_MINUTES = 60;

export const DEFAULT_SCHEDULER_CONFIG: SchedulerConfig = {
  enabled: false,
  intervalHours: 3, // ~8 runs/day — balanced peak & off-peak coverage without triggering bans
  includeSpeedTest: true,
  keepAwake: false,
};

export function loadSchedulerConfig(): SchedulerConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SCHEDULER_CONFIG;
    const parsed = JSON.parse(raw) as Partial<SchedulerConfig>;
    const validHours = parsed.intervalHours === 2 || parsed.intervalHours === 3 || parsed.intervalHours === 4 || parsed.intervalHours === 6
      ? parsed.intervalHours
      : 3;
    return {
      enabled: Boolean(parsed.enabled),
      intervalHours: validHours,
      includeSpeedTest: parsed.includeSpeedTest !== false,
      keepAwake: Boolean(parsed.keepAwake),
    };
  } catch {
    return DEFAULT_SCHEDULER_CONFIG;
  }
}

export function saveSchedulerConfig(config: SchedulerConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

export function recordClientRunTimestamp(ts = Date.now()): number[] {
  const cutoff = ts - 24 * 60 * 60 * 1000;
  const recent = getClientRunTimestamps24h(ts).filter((t) => t >= cutoff);
  recent.push(ts);
  try {
    localStorage.setItem(RUN_TIMESTAMPS_KEY, JSON.stringify(recent));
  } catch {
    // Ignore storage quota errors
  }
  return recent;
}

export function getClientRunTimestamps24h(now = Date.now()): number[] {
  try {
    const raw = localStorage.getItem(RUN_TIMESTAMPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const cutoff = now - 24 * 60 * 60 * 1000;
    return parsed.filter((t): t is number => typeof t === 'number' && t >= cutoff);
  } catch {
    return [];
  }
}

/**
 * Computes next scheduled timestamp with polite +/- 8% randomized jitter
 * so multiple browser tabs/users never synchronize on top-of-the-hour bursts.
 */
export function computeNextRunTime(intervalHours: number, fromMs = Date.now()): number {
  const safeHours = Math.max(MIN_AUTO_INTERVAL_MINUTES / 60, intervalHours);
  const baseMs = safeHours * 60 * 60 * 1000;
  const jitterFraction = (Math.random() * 0.16) - 0.08; // -8% to +8%
  const delayMs = Math.max(MIN_AUTO_INTERVAL_MINUTES * 60 * 1000, Math.round(baseMs * (1 + jitterFraction)));
  return fromMs + delayMs;
}

export function formatCountdown(targetMs: number | null, now = Date.now()): string {
  if (!targetMs) return '--';
  const remainingSec = Math.max(0, Math.floor((targetMs - now) / 1000));
  const hours = Math.floor(remainingSec / 3600);
  const minutes = Math.floor((remainingSec % 3600) / 60);
  const seconds = remainingSec % 60;
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  }
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

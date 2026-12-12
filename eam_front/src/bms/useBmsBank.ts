import { useEffect, useState } from 'react';
import axios from '../lib/apiClient';
import type { BmsBank } from './types';
import { BMS_STALE_AFTER_MS } from './useBmsLatest';

const DEFAULT_POLL_MS = 5_000;

/**
 * The inverter's battery bank (the packs used for the energy flow), polled;
 * null while unknown or when `enabled` is off. The bank figures are dropped
 * once the server has not answered for BMS_STALE_AFTER_MS, so they never
 * linger as current.
 */
export function useBmsBank(
  profileId: number,
  options: { enabled: boolean; pollMs?: number },
): BmsBank | null {
  const { enabled } = options;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const [data, setData] = useState<{ bank: BmsBank; at: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = async () => {
      try {
        const { data: bank } = await axios.get<BmsBank>(`/api/inverter/profiles/${profileId}/bms/bank`);
        if (!cancelled) setData({ bank, at: Date.now() });
      } catch {
        // Keep the last answer; the clock below drops its figures.
      } finally {
        if (!cancelled) setNow(Date.now());
      }
    };
    void load();
    const timer = pollMs > 0 ? setInterval(() => void load(), pollMs) : undefined;
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [profileId, enabled, pollMs]);

  if (!enabled || !data) return null;
  if (now - data.at > BMS_STALE_AFTER_MS) return { packs: data.bank.packs, bank: null };
  return data.bank;
}

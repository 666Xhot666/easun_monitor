import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeServer } from '../test/fakeServer';
import { useBmsBank } from './useBmsBank';

const T0 = Date.parse('2026-12-12T12:00:00Z');
const answer = {
  status: 200,
  data: {
    packs: [{ deviceId: 3, name: 'A', status: 'live', ageSeconds: 2 }],
    bank: { stateOfChargePct: 82, currentA: 45, partial: false },
  },
};

describe('useBmsBank', () => {
  let restore = () => {};
  afterEach(() => {
    restore();
    vi.useRealTimers();
  });

  it("fetches the inverter's battery bank", async () => {
    const server = fakeServer(() => answer);
    restore = server.restore;

    const { result } = renderHook(() => useBmsBank(7, { enabled: true, pollMs: 0 }));

    await waitFor(() => expect(result.current?.bank?.stateOfChargePct).toBe(82));
    expect(server.sent[0].url).toBe('/api/inverter/profiles/7/bms/bank');
  });

  it('asks nothing and is null when no pack is used for the energy flow', async () => {
    const server = fakeServer(() => answer);
    restore = server.restore;

    const { result } = renderHook(() => useBmsBank(7, { enabled: false, pollMs: 0 }));
    await new Promise((r) => setTimeout(r, 10));

    expect(result.current).toBeNull();
    expect(server.sent).toHaveLength(0);
  });

  it('drops the bank figures once the server has not answered for 30 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(T0);
    let up = true;
    restore = fakeServer(() => (up ? answer : { status: 500 })).restore;

    const { result } = renderHook(() => useBmsBank(7, { enabled: true, pollMs: 5_000 }));
    await waitFor(() => expect(result.current?.bank).not.toBeNull());

    up = false;
    await act(async () => {
      vi.advanceTimersByTime(40_000);
    });

    expect(result.current?.bank).toBeNull();
    expect(result.current?.packs).toHaveLength(1);
  });
});

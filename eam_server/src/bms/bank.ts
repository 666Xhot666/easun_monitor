import { STALE_AFTER_MS } from './constants';
import type { BmsReading } from './reading';

/** One pack of the bank: a BMS device and its newest reading, if any. */
export interface BankPackInput {
  deviceId: number;
  name: string;
  reading: BmsReading | null;
}

export interface BankPackStatus {
  deviceId: number;
  name: string;
  /** live: newer than STALE_AFTER_MS; stale: older; none: never read. */
  status: 'live' | 'stale' | 'none';
  ageSeconds: number | null;
  /** What the pack gives (−) or takes (+) now; null unless live. */
  powerW: number | null;
  currentA: number | null;
}

/** The battery bank: packs in parallel, combined from their live readings. */
export interface BankReading {
  /** Some pack is not live: the figures cover only the live ones. */
  partial: boolean;
  /** Packs in parallel share one voltage: the average of their readings. */
  packVoltageV: number | null;
  currentA: number | null;
  powerW: number | null;
  remainingCapacityAh: number | null;
  nominalCapacityAh: number | null;
  /** Remaining over full capacity; the packs' average when a capacity is unknown. */
  stateOfChargePct: number | null;
  lowestPackSocPct: number | null;
  lowestCell: { pack: string; volts: number } | null;
  highestCell: { pack: string; volts: number } | null;
  warmest: { pack: string; sensor: string; celsius: number } | null;
  alarms: { pack: string; alarm: string }[];
}

const round = (value: number, digits: number) =>
  Math.round(value * 10 ** digits) / 10 ** digits;

/** The sum, or null when any value is unknown. */
function sum(values: (number | null)[]): number | null {
  if (values.some((v) => v === null)) return null;
  return (values as number[]).reduce((a, b) => a + b, 0);
}

function average(values: (number | null)[]): number | null {
  const total = sum(values);
  return total === null ? null : total / values.length;
}

export function packStatus(input: BankPackInput, now: number): BankPackStatus {
  const { deviceId, name, reading } = input;
  if (!reading)
    return {
      deviceId,
      name,
      status: 'none',
      ageSeconds: null,
      powerW: null,
      currentA: null,
    };
  const ageMs = Math.max(0, now - Date.parse(reading.timestamp));
  const live = ageMs <= STALE_AFTER_MS;
  return {
    deviceId,
    name,
    status: live ? 'live' : 'stale',
    ageSeconds: Math.round(ageMs / 1000),
    powerW: live ? reading.powerW : null,
    currentA: live ? reading.currentA : null,
  };
}

/** Each pack's status and the bank combined from the live ones (null when none is). */
export function combineBank(
  packs: BankPackInput[],
  now: number,
): { packs: BankPackStatus[]; bank: BankReading | null } {
  const statuses = packs.map((p) => packStatus(p, now));
  const live = packs
    .filter((_, i) => statuses[i].status === 'live')
    .map((p) => ({ name: p.name, r: p.reading as BmsReading }));
  if (live.length === 0) return { packs: statuses, bank: null };

  const voltage = average(live.map((p) => p.r.packVoltageV));
  const current = sum(live.map((p) => p.r.currentA));
  const power = sum(live.map((p) => p.r.powerW));
  const remaining = sum(live.map((p) => p.r.remainingCapacityAh));
  const nominal = sum(live.map((p) => p.r.nominalCapacityAh));
  const socs = live.map((p) => p.r.stateOfChargePct);
  const soc =
    remaining !== null && nominal !== null && nominal > 0
      ? (remaining / nominal) * 100
      : average(socs);
  const knownSocs = socs.filter((s): s is number => s !== null);

  let lowestCell: BankReading['lowestCell'] = null;
  let highestCell: BankReading['highestCell'] = null;
  let warmest: BankReading['warmest'] = null;
  for (const { name, r } of live) {
    if (r.cellMinV !== null && (!lowestCell || r.cellMinV < lowestCell.volts))
      lowestCell = { pack: name, volts: r.cellMinV };
    if (r.cellMaxV !== null && (!highestCell || r.cellMaxV > highestCell.volts))
      highestCell = { pack: name, volts: r.cellMaxV };
    for (const t of r.temperaturesC)
      if (!warmest || t.celsius > warmest.celsius)
        warmest = { pack: name, sensor: t.name, celsius: t.celsius };
  }

  const bank: BankReading = {
    partial: live.length < packs.length,
    packVoltageV: voltage === null ? null : round(voltage, 3),
    currentA: current === null ? null : round(current, 3),
    powerW: power === null ? null : round(power, 1),
    remainingCapacityAh: remaining === null ? null : round(remaining, 3),
    nominalCapacityAh: nominal === null ? null : round(nominal, 3),
    stateOfChargePct: soc === null ? null : Math.round(soc),
    lowestPackSocPct: knownSocs.length ? Math.min(...knownSocs) : null,
    lowestCell,
    highestCell,
    warmest,
    alarms: live.flatMap(({ name, r }) =>
      r.alarms.map((alarm) => ({ pack: name, alarm })),
    ),
  };
  return { packs: statuses, bank };
}

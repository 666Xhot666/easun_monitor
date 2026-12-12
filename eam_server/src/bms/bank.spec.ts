import { combineBank, type BankPackInput } from './bank';
import type { BmsReading } from './reading';

const NOW = Date.parse('2026-12-12T12:00:00Z');

function reading(over: Partial<BmsReading>): BmsReading {
  return {
    timestamp: new Date(NOW - 5_000).toISOString(),
    source: 'mac-ble',
    protocol: 'JK02_32S',
    decoderVersion: 'jk-ble/2',
    packVoltageV: 26.6,
    currentA: 10,
    powerW: 266,
    stateOfChargePct: 90,
    stateOfHealthPct: 98,
    remainingCapacityAh: 90,
    nominalCapacityAh: 100,
    cycleCount: 10,
    totalCycleCapacityAh: null,
    runTimeSeconds: null,
    cellVoltagesV: [],
    cellWireResistancesOhm: [],
    cellMinV: 3.32,
    cellMaxV: 3.33,
    cellAverageV: 3.325,
    cellDeltaV: 0.01,
    cellMinIndex: 1,
    cellMaxIndex: 2,
    temperaturesC: [{ name: 'T1', celsius: 10 }],
    temperatureSensorMask: null,
    balancing: false,
    balanceCurrentA: 0,
    chargeMosfetOn: true,
    dischargeMosfetOn: true,
    alarmMask: 0,
    alarms: [],
    ...over,
  };
}

const pack = (
  id: number,
  name: string,
  r: Partial<BmsReading> | null,
): BankPackInput => ({
  deviceId: id,
  name,
  reading: r ? reading(r) : null,
});

describe('combineBank', () => {
  it('adds currents, power and capacities; charge is remaining over full', () => {
    const { bank } = combineBank(
      [
        pack(1, 'A', {
          packVoltageV: 26.6,
          currentA: 20,
          powerW: 532,
          remainingCapacityAh: 92,
          nominalCapacityAh: 100,
          stateOfChargePct: 92,
        }),
        pack(2, 'B', {
          packVoltageV: 26.8,
          currentA: 25,
          powerW: 670,
          remainingCapacityAh: 72,
          nominalCapacityAh: 100,
          stateOfChargePct: 72,
        }),
      ],
      NOW,
    );
    expect(bank).toMatchObject({
      packVoltageV: 26.7,
      currentA: 45,
      powerW: 1202,
      remainingCapacityAh: 164,
      nominalCapacityAh: 200,
      stateOfChargePct: 82,
      lowestPackSocPct: 72,
      partial: false,
    });
  });

  it('weights the charge by capacity when packs differ in size', () => {
    const { bank } = combineBank(
      [
        pack(1, 'A', { remainingCapacityAh: 100, nominalCapacityAh: 100 }),
        pack(2, 'B', { remainingCapacityAh: 0, nominalCapacityAh: 300 }),
      ],
      NOW,
    );
    expect(bank?.stateOfChargePct).toBe(25);
  });

  it('averages the reported charge when a capacity is unknown', () => {
    const { bank } = combineBank(
      [
        pack(1, 'A', { stateOfChargePct: 90, nominalCapacityAh: null }),
        pack(2, 'B', { stateOfChargePct: 70 }),
      ],
      NOW,
    );
    expect(bank?.stateOfChargePct).toBe(80);
    expect(bank?.nominalCapacityAh).toBeNull();
  });

  it('names the pack holding the lowest and highest cell and the warmest sensor', () => {
    const { bank } = combineBank(
      [
        pack(1, 'A', {
          cellMinV: 3.3,
          cellMaxV: 3.34,
          temperaturesC: [{ name: 'MOS', celsius: 12 }],
        }),
        pack(2, 'B', {
          cellMinV: 3.31,
          cellMaxV: 3.36,
          temperaturesC: [{ name: 'T1', celsius: 9 }],
        }),
      ],
      NOW,
    );
    expect(bank).toMatchObject({
      lowestCell: { pack: 'A', volts: 3.3 },
      highestCell: { pack: 'B', volts: 3.36 },
      warmest: { pack: 'A', sensor: 'MOS', celsius: 12 },
    });
  });

  it('lists every alarm with its pack', () => {
    const { bank } = combineBank(
      [
        pack(1, 'A', { alarms: ['cellUndervoltage'] }),
        pack(2, 'B', { alarms: [] }),
      ],
      NOW,
    );
    expect(bank?.alarms).toEqual([{ pack: 'A', alarm: 'cellUndervoltage' }]);
  });

  it('combines only live packs and says the bank is partial when one is stale or silent', () => {
    const { bank, packs } = combineBank(
      [
        pack(1, 'A', { currentA: 20 }),
        pack(2, 'B', {
          currentA: 25,
          timestamp: new Date(NOW - 60_000).toISOString(),
        }),
        pack(3, 'C', null),
      ],
      NOW,
    );
    expect(bank).toMatchObject({ currentA: 20, partial: true });
    // Power and current only from a live reading: an old one is not what is drawn now.
    expect(packs).toEqual([
      {
        deviceId: 1,
        name: 'A',
        status: 'live',
        ageSeconds: 5,
        powerW: 266,
        currentA: 20,
      },
      {
        deviceId: 2,
        name: 'B',
        status: 'stale',
        ageSeconds: 60,
        powerW: null,
        currentA: null,
      },
      {
        deviceId: 3,
        name: 'C',
        status: 'none',
        ageSeconds: null,
        powerW: null,
        currentA: null,
      },
    ]);
  });

  it('leaves a sum unknown when a live pack does not report it', () => {
    const { bank } = combineBank(
      [pack(1, 'A', { currentA: 20 }), pack(2, 'B', { currentA: null })],
      NOW,
    );
    expect(bank?.currentA).toBeNull();
  });

  it('has no bank figures with no live pack, but still lists the packs', () => {
    expect(combineBank([], NOW)).toEqual({ packs: [], bank: null });
    const { bank, packs } = combineBank(
      [pack(1, 'A', { timestamp: new Date(NOW - 60_000).toISOString() })],
      NOW,
    );
    expect(bank).toBeNull();
    expect(packs[0].status).toBe('stale');
  });
});

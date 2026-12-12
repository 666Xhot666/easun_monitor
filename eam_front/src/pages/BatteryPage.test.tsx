import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeServer, type Reply } from '../test/fakeServer';
import type { InverterProfile } from '@eam/shared/auth';
import { LiveDataProvider } from '../shell/LiveData';
import BatteryPage from './BatteryPage';

const profile = { id: 7, name: 'House', role: 'ADMIN' } as InverterProfile;

const device = { id: 3, name: 'House battery', sourceType: 'mac-ble', bluetoothId: null, lastSeenAt: null, createdAt: '', inverterProfileId: 7 };

function renderPage(route: (url: string) => Reply) {
  const server = fakeServer((config) => route(config.url ?? ''));
  render(
    <MemoryRouter initialEntries={['/dashboard/7/battery']}>
      <Routes>
        <Route
          path="/dashboard/:profileId/battery"
          element={
            <LiveDataProvider profile={profile}>
              <BatteryPage />
            </LiveDataProvider>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
  return server;
}

describe('BatteryPage', () => {
  let restore = () => {};
  afterEach(() => restore());

  it("shows the BMS's live values, its history and its settings, read-only", async () => {
    restore = renderPage((url) =>
      url === '/api/inverter/profiles/7/bms'
        ? { status: 200, data: [device] }
        : url === '/api/inverter/profiles/7/bms/3/latest'
          ? {
              status: 200,
              data: {
                status: 'live',
                ageSeconds: 1,
                reading: {
                  timestamp: new Date().toISOString(),
                  stateOfChargePct: 88,
                  packVoltageV: 26.5,
                  currentA: -3,
                  powerW: -79.5,
                  cellVoltagesV: [3.31, 3.32],
                  cellMinIndex: 1,
                  cellMaxIndex: 2,
                  cellDeltaV: 0.01,
                  temperaturesC: [],
                  alarms: [],
                  balancing: false,
                  chargeMosfetOn: true,
                  dischargeMosfetOn: true,
                },
              },
            }
          : url === '/api/inverter/profiles/7/bms/3/settings'
            ? {
                status: 200,
                data: {
                  protocol: 'JK02_32S',
                  decoderVersion: 'jk-ble/2',
                  receivedAt: new Date().toISOString(),
                  settings: { maxChargeCurrentA: 48 },
                },
              }
            : url === '/api/inverter/profiles/7/bms/3/wiring'
              ? {
                  status: 200,
                  data: { overall: { resistanceOhm: 0.0125, offsetV: -0.23, samples: 1040, minCurrentA: -78, maxCurrentA: 43 }, weeks: [] },
                }
              : url === '/api/inverter/7/settings'
                ? { status: 200, data: { values: { BatteryLowVoltageProtectionOffGrid: 23.5 }, readAt: new Date().toISOString() } }
                : { status: 200, data: { source: 'raw', bucketSeconds: 300, points: [] } },
    ).restore;

    expect(await screen.findByText('House battery · as its BMS reports it')).toBeInTheDocument();
    expect(await screen.findByText('48 A')).toBeInTheDocument();
    expect(await screen.findByText('Cut-off 23.5 V on the inverter = battery at')).toBeInTheDocument();
    expect(screen.getByTestId('wiring-resistance')).toHaveTextContent('12.5 mΩ');
    expect(screen.getByRole('heading', { name: 'BMS settings' })).toBeInTheDocument();
    expect(await screen.findByTestId('bms-soc')).toHaveTextContent('88%');
    expect(await screen.findByText('No stored BMS readings in this range.')).toBeInTheDocument();
  });

  it('with several packs, shows the bank and each pack on its own', async () => {
    const second = { ...device, id: 4, name: 'New pack' };
    const latestOf = (soc: number) => ({
      status: 200,
      data: {
        status: 'live',
        ageSeconds: 1,
        reading: {
          timestamp: new Date().toISOString(),
          stateOfChargePct: soc,
          packVoltageV: 26.4,
          currentA: -4,
          powerW: -105,
          cellVoltagesV: [3.3],
          cellMinIndex: 1,
          cellMaxIndex: 1,
          cellDeltaV: 0,
          temperaturesC: [],
          alarms: [],
          balancing: false,
          chargeMosfetOn: true,
          dischargeMosfetOn: true,
        },
      },
    });
    const server = renderPage((url) =>
      url === '/api/inverter/profiles/7/bms'
        ? { status: 200, data: [device, second] }
        : url === '/api/inverter/profiles/7/bms/bank'
          ? {
              status: 200,
              data: {
                packs: [
                  { deviceId: 3, name: 'House battery', status: 'live', ageSeconds: 2, powerW: -131.4, currentA: -4.99 },
                  { deviceId: 4, name: 'New pack', status: 'stale', ageSeconds: 75, powerW: null, currentA: null },
                ],
                bank: {
                  partial: true,
                  packVoltageV: 26.4,
                  currentA: -4,
                  powerW: -105,
                  remainingCapacityAh: 90,
                  nominalCapacityAh: 100,
                  stateOfChargePct: 90,
                  lowestPackSocPct: 90,
                  lowestCell: { pack: 'House battery', volts: 3.297 },
                  highestCell: { pack: 'House battery', volts: 3.3 },
                  warmest: null,
                  alarms: [],
                },
              },
            }
          : url === '/api/inverter/profiles/7/bms/3/latest'
            ? latestOf(90)
            : url === '/api/inverter/profiles/7/bms/4/latest'
              ? latestOf(72)
              : url.endsWith('/settings') || url.endsWith('/wiring')
                ? { status: 404 }
                : { status: 200, data: { source: 'raw', bucketSeconds: 300, points: [] } },
    );
    restore = server.restore;

    const bank = await screen.findByRole('region', { name: 'Battery bank · 2 packs' });
    expect(bank).toHaveTextContent('90%');
    expect(bank).toHaveTextContent('90 of 100 Ah');
    expect(bank).toHaveTextContent('3.297 V');
    expect(bank).toHaveTextContent('Last reading 1m ago');
    expect(within(bank).getByTestId('bank-pack-3')).toHaveTextContent('-131 W · -5.0 A');
    expect(within(bank).getByTestId('bank-pack-4')).not.toHaveTextContent(' W');
    expect(bank).toHaveTextContent('Not every pack is live: these figures cover 1 of 2.');

    const picker = screen.getByRole('radiogroup', { name: 'Pack' });
    expect(screen.getByRole('radio', { name: 'House battery' })).toBeChecked();
    expect(await screen.findByTestId('bms-soc')).toHaveTextContent('90%');

    await userEvent.click(screen.getByRole('radio', { name: 'New pack' }));
    await waitFor(() => expect(screen.getByTestId('bms-soc')).toHaveTextContent('72%'));
    expect(picker).toBeInTheDocument();
    expect(screen.getByText('New pack · as its BMS reports it')).toBeInTheDocument();
  });

  it('with one pack, shows no bank or picker', async () => {
    restore = renderPage((url) =>
      url === '/api/inverter/profiles/7/bms' ? { status: 200, data: [device] } : { status: 404 },
    ).restore;

    expect(await screen.findByText('House battery · as its BMS reports it')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Pack' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /Battery bank/ })).not.toBeInTheDocument();
  });

  it('points to the setup when no BMS is configured', async () => {
    restore = renderPage(() => ({ status: 200, data: [] })).restore;

    expect(await screen.findByRole('heading', { name: 'No battery monitor yet' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Set up a battery monitor' })).toHaveAttribute('href', '/dashboard/7/settings/battery-monitor');
  });
});

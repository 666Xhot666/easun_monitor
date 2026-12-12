import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaService } from '../src/prisma/prisma.service';
import { TelegramAlerts } from '../src/telegram/telegram-alerts';
import { TelegramSummary } from '../src/telegram/telegram-summary';
import { TELEGRAM_CLIENT } from '../src/telegram/telegram-client';
import { FakeTelegram } from './support/fake-telegram';
import {
  createTestApp,
  registerUser,
  resetDatabase,
  sampleProfile,
} from './helpers';

const MINUTE = 60_000;

describe('Telegram alerts (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let telegram: FakeTelegram;
  let alerts: TelegramAlerts;
  let profile: { id: number; name: string; householdId: number };
  let ownerToken: string;

  beforeAll(async () => {
    telegram = new FakeTelegram();
    app = await createTestApp((builder) =>
      builder.overrideProvider(TELEGRAM_CLIENT).useValue(telegram),
    );
    prisma = app.get(PrismaService);
    alerts = app.get(TelegramAlerts);
    await resetDatabase(app);
    const token = await registerUser(app, 'owner@example.com');
    ownerToken = token;
    profile = (
      await request(app.getHttpServer())
        .post('/api/inverter/setup')
        .set('Authorization', `Bearer ${token}`)
        .send(sampleProfile)
        .expect(201)
    ).body;

    // Chats: the owner, a reader of the same household, and a stranger.
    const owner = await prisma.user.findUniqueOrThrow({
      where: { email: 'owner@example.com' },
    });
    const reader = await prisma.user.create({
      data: {
        email: 'reader@example.com',
        passwordHash: 'x',
        memberships: {
          create: { role: 'READER', householdId: profile.householdId },
        },
      },
    });
    const stranger = await prisma.user.create({
      data: {
        email: 'stranger@example.com',
        passwordHash: 'x',
        memberships: {
          create: { role: 'ADMIN', household: { create: { name: 'Other' } } },
        },
      },
    });
    await prisma.telegramLink.createMany({
      data: [
        { chatId: '1', userId: owner.id },
        { chatId: '2', userId: reader.id },
        { chatId: '3', userId: stranger.id },
      ],
    });
  });

  afterAll(() => app.close());
  beforeEach(() => (telegram.sent = []));

  it("sends reading changes to every linked member of the inverter's household", async () => {
    await alerts.onReading(profile.id, { MainsVoltage: 230 });
    await alerts.onReading(profile.id, { MainsVoltage: 0 });

    expect(telegram.sent).toEqual([
      { chatId: '1', text: `${profile.name}: Grid lost` },
      { chatId: '2', text: `${profile.name}: Grid lost` },
    ]);
  });

  it("words each member's alert in that member's language", async () => {
    await prisma.user.update({
      where: { email: 'reader@example.com' },
      data: { language: 'uk' },
    });
    try {
      await alerts.onReading(profile.id, { MainsVoltage: 230, FaultCode: 0 });
      telegram.sent = [];
      await alerts.onReading(profile.id, {
        MainsVoltage: 0,
        FaultCode: 1 << 3,
      });

      expect(telegram.sent).toEqual([
        { chatId: '1', text: `${profile.name}: Fault: Battery over voltage` },
        {
          chatId: '2',
          text: `${profile.name}: Несправність: Перенапруга акумулятора`,
        },
        { chatId: '1', text: `${profile.name}: Grid lost` },
        { chatId: '2', text: `${profile.name}: Мережа зникла` },
      ]);
    } finally {
      await prisma.user.update({
        where: { email: 'reader@example.com' },
        data: { language: null },
      });
    }
  });

  it('says a logger is offline after 5 minutes down, and when it is back', async () => {
    const t0 = new Date('2026-10-07T00:00:00Z');
    await alerts.onLogger(profile.id, false, t0);
    await alerts.checkOffline(new Date(t0.getTime() + 4 * MINUTE));
    expect(telegram.sent).toEqual([]);

    await alerts.checkOffline(new Date(t0.getTime() + 5 * MINUTE));
    await alerts.checkOffline(new Date(t0.getTime() + 6 * MINUTE));
    await alerts.onLogger(
      profile.id,
      true,
      new Date(t0.getTime() + 7 * MINUTE),
    );

    expect(
      telegram.sent.filter((m) => m.chatId === '1').map((m) => m.text),
    ).toEqual([
      // Times are in TIME_ZONE (unset in tests: UTC).
      `${profile.name}: Logger not answering since 00:00`,
      `${profile.name}: Logger back online after 7 min`,
    ]);
  });

  it('says nothing for a logger that recovers within 5 minutes', async () => {
    const t0 = new Date('2026-10-07T01:00:00Z');
    await alerts.onLogger(profile.id, false, t0);
    await alerts.onLogger(
      profile.id,
      true,
      new Date(t0.getTime() + 2 * MINUTE),
    );
    await alerts.checkOffline(new Date(t0.getTime() + 6 * MINUTE));

    expect(telegram.sent).toEqual([]);
  });

  it('reports BMS alarms and a silent BMS reader', async () => {
    const now = new Date('2026-10-07T03:00:00Z');
    const device = await prisma.bmsDevice.create({
      data: {
        name: 'Pack',
        sourceType: 'mac-ble',
        tokenHash: 'h',
        inverterProfileId: profile.id,
        lastSeenAt: now,
      },
    });
    await alerts.onBmsReading(device.id, { alarms: [] });
    await alerts.onBmsReading(device.id, { alarms: ['Cell overvoltage'] });
    await alerts.checkOffline(new Date(now.getTime() + 5 * MINUTE));
    await prisma.bmsDevice.update({
      where: { id: device.id },
      data: { lastSeenAt: new Date(now.getTime() + 70 * MINUTE) },
    });
    await alerts.checkOffline(new Date(now.getTime() + 70 * MINUTE));

    expect(
      telegram.sent.filter((m) => m.chatId === '1').map((m) => m.text),
    ).toEqual([
      `${profile.name} (Pack): BMS alarm: Cell overvoltage`,
      `${profile.name} (Pack): BMS reader silent since 03:00`,
      `${profile.name} (Pack): BMS reader back online after 1 h 10 min`,
    ]);
  });

  it("judges a low battery by the BMS's charge, not the inverter's voltage guess", async () => {
    const device = await prisma.bmsDevice.create({
      data: {
        name: 'Pack',
        sourceType: 'mac-ble',
        tokenHash: 'soc',
        inverterProfileId: profile.id,
      },
    });
    await alerts.onReading(profile.id, { BatterySoc: 80, MainsVoltage: 0 });
    telegram.sent = [];
    await alerts.onBmsReading(device.id, { alarms: [], stateOfChargePct: 48 });
    // A heavy load: the inverter guesses 15 %, the BMS knows 48 %.
    await alerts.onReading(profile.id, { BatterySoc: 15 });
    expect(telegram.sent).toEqual([]);

    await alerts.onBmsReading(device.id, { alarms: [], stateOfChargePct: 19 });
    await alerts.onReading(profile.id, { BatterySoc: 60 });
    expect(
      telegram.sent.filter((m) => m.chatId === '1').map((m) => m.text),
    ).toEqual([`${profile.name} (Pack): Battery low: 19 %`]);
  });

  it('judges a low battery by the lowest of several packs, whichever reported last', async () => {
    await prisma.bmsDevice.deleteMany();
    const [a, b] = await Promise.all(
      ['Pack A', 'Pack B'].map((name) =>
        prisma.bmsDevice.create({
          data: {
            name,
            sourceType: 'mac-ble',
            tokenHash: `two-${name}`,
            inverterProfileId: profile.id,
          },
        }),
      ),
    );
    await alerts.onBmsReading(a.id, { alarms: [], stateOfChargePct: 80 });
    await alerts.onBmsReading(b.id, { alarms: [], stateOfChargePct: 80 });
    await alerts.onReading(profile.id, { BatterySoc: 80, MainsVoltage: 0 });
    telegram.sent = [];

    await alerts.onBmsReading(b.id, { alarms: [], stateOfChargePct: 19 });
    await alerts.onBmsReading(a.id, { alarms: [], stateOfChargePct: 50 });
    await alerts.onReading(profile.id, { BatterySoc: 60 });
    expect(
      telegram.sent.filter((m) => m.chatId === '1').map((m) => m.text),
    ).toEqual([`${profile.name} (Pack B): Battery low: 19 %`]);
  });

  it('reports a cell sagging under the limit while off-grid', async () => {
    const device = await prisma.bmsDevice.create({
      data: {
        name: 'Pack',
        sourceType: 'mac-ble',
        tokenHash: 'cell',
        settings: {
          protocol: 'JK02_32S',
          decoderVersion: 'jk-ble/2',
          settings: { cellUndervoltageRecoveryV: 2.9 },
        },
        inverterProfileId: profile.id,
      },
    });
    await alerts.onReading(profile.id, { MainsVoltage: 0, BatterySoc: 60 });
    telegram.sent = [];
    const sag = {
      alarms: [],
      cellMinV: 2.98,
      cellMinIndex: 4,
      packVoltageV: 24.1,
      currentA: -75.4,
      stateOfChargePct: 31,
    };
    const t0 = new Date('2026-11-07T17:00:00Z');
    await alerts.onBmsReading(device.id, sag, t0);
    await alerts.onBmsReading(device.id, sag, new Date(t0.getTime() + 5_000));
    expect(telegram.sent).toEqual([]);
    await alerts.onBmsReading(device.id, sag, new Date(t0.getTime() + 11_000));

    expect(
      telegram.sent.filter((m) => m.chatId === '1').map((m) => m.text),
    ).toEqual([
      `${profile.name} (Pack): Lowest cell C4 at 2980 mV off-grid: pack 24.1 V, 75.4 A out, charge 31 %`,
    ]);
  });

  it("alerts a low cell only once the BMS has told its limits, or at the device's own limit", async () => {
    const device = await prisma.bmsDevice.create({
      data: {
        name: 'Pack',
        sourceType: 'mac-ble',
        tokenHash: 'limit',
        inverterProfileId: profile.id,
      },
    });
    await alerts.onReading(profile.id, { MainsVoltage: 0, BatterySoc: 60 });
    telegram.sent = [];
    const sag = {
      alarms: [],
      cellMinV: 3.05,
      cellMinIndex: 2,
      packVoltageV: 24.5,
      currentA: -60,
      stateOfChargePct: 35,
    };
    const t0 = new Date('2026-11-07T18:00:00Z');
    await alerts.onBmsReading(device.id, sag, t0);
    await alerts.onBmsReading(device.id, sag, new Date(t0.getTime() + 11_000));
    expect(telegram.sent).toEqual([]);

    await request(app.getHttpServer())
      .patch(`/api/inverter/profiles/${profile.id}/bms/${device.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ cellLowAlertV: 3.1 })
      .expect(200);
    const t1 = new Date(t0.getTime() + 60_000);
    await alerts.onBmsReading(device.id, sag, t1);
    await alerts.onBmsReading(device.id, sag, new Date(t1.getTime() + 11_000));
    expect(
      telegram.sent.filter((m) => m.chatId === '1').map((m) => m.text),
    ).toEqual([
      `${profile.name} (Pack): Lowest cell C2 at 3050 mV off-grid: pack 24.5 V, 60 A out, charge 35 %`,
    ]);
  });

  it("alerts a low battery at the inverter's own level", async () => {
    await prisma.bmsDevice.deleteMany();
    const device = await prisma.bmsDevice.create({
      data: {
        name: 'Pack',
        sourceType: 'mac-ble',
        tokenHash: 'level',
        inverterProfileId: profile.id,
      },
    });
    const patch = (lowSocAlertPct: number) =>
      request(app.getHttpServer())
        .patch(`/api/inverter/profiles/${profile.id}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ lowSocAlertPct })
        .expect(200);
    await patch(30);
    await alerts.onBmsReading(device.id, { alarms: [], stateOfChargePct: 80 });
    await alerts.onReading(profile.id, { BatterySoc: 80 });
    telegram.sent = [];
    await alerts.onBmsReading(device.id, { alarms: [], stateOfChargePct: 29 });
    await alerts.onReading(profile.id, { BatterySoc: 60 });
    expect(
      telegram.sent.filter((m) => m.chatId === '1').map((m) => m.text),
    ).toEqual([`${profile.name} (Pack): Battery low: 29 %`]);
    await patch(20);
  });

  it('checks the alert levels it is given', async () => {
    const device = await prisma.bmsDevice.create({
      data: {
        name: 'Pack',
        sourceType: 'mac-ble',
        tokenHash: 'check',
        inverterProfileId: profile.id,
      },
    });
    const patch = (path: string, body: object) =>
      request(app.getHttpServer())
        .patch(path)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send(body);
    for (const lowSocAlertPct of [0, 100, 12.5, null])
      await patch(`/api/inverter/profiles/${profile.id}`, {
        lowSocAlertPct,
      }).expect(400);
    const bms = `/api/inverter/profiles/${profile.id}/bms/${device.id}`;
    for (const cellLowAlertV of [1.5, 5, 'x'])
      await patch(bms, { cellLowAlertV }).expect(400);
    const { body } = await patch(bms, { cellLowAlertV: null }).expect(200);
    expect(body.cellLowAlertV).toBeNull();
  });

  it("sends each linked chat an evening summary of its households' inverters, once a day", async () => {
    const summary = app.get(TelegramSummary);
    // Default time 21:00, in TIME_ZONE (unset in tests: UTC).
    await summary.sendIfDue(new Date('2026-10-07T20:59:00Z'));
    expect(telegram.sent).toEqual([]);

    await summary.sendIfDue(new Date('2026-10-07T21:00:00Z'));
    await summary.sendIfDue(new Date('2026-10-07T21:01:00Z'));

    // The stranger's household has no inverters: no summary for chat 3.
    expect(telegram.sent.map((m) => m.chatId)).toEqual(['1', '2']);
    expect(telegram.sent[0].text).toMatch(
      new RegExp(`^Evening summary\\n${profile.name} today: PV `),
    );

    await summary.sendIfDue(new Date('2026-10-08T21:00:30Z'));
    expect(telegram.sent).toHaveLength(4);
  });
});

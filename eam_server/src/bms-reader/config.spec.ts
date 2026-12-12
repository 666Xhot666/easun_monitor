import { readerConfig } from './config';

describe('readerConfig', () => {
  it('has defaults for everything but delivery', () => {
    expect(readerConfig({})).toEqual({
      packs: [
        {
          name: 'JK-',
          id: null,
          ingest: null,
          captureDir: '.dev-captures/bms',
        },
      ],
      protocol: 'JK02_32S',
      sendIntervalMs: 5000,
    });
  });

  it('reads the BMS, protocol and delivery settings', () => {
    expect(
      readerConfig({
        BMS_NAME: 'JK_B2A8S',
        BMS_ID: 'a1b2c3',
        BMS_PROTOCOL: 'jk02_24s',
        BMS_INGEST_URL: 'http://192.168.1.10:3000/api/bms/ingest',
        BMS_INGEST_TOKEN: 'tok',
        BMS_SEND_INTERVAL_MS: '10000',
        DEV_CAPTURE_DIR: '/tmp/captures',
      }),
    ).toEqual({
      packs: [
        {
          name: 'JK_B2A8S',
          id: 'a1b2c3',
          ingest: {
            url: 'http://192.168.1.10:3000/api/bms/ingest',
            token: 'tok',
          },
          captureDir: '/tmp/captures/bms',
        },
      ],
      protocol: 'JK02_24S',
      sendIntervalMs: 10000,
    });
  });

  it('needs the token whenever the ingest URL is set', () => {
    expect(() =>
      readerConfig({ BMS_INGEST_URL: 'http://x/api/bms/ingest' }),
    ).toThrow(/BMS_INGEST_TOKEN/);
  });

  it('refuses an unknown protocol', () => {
    expect(() => readerConfig({ BMS_PROTOCOL: 'JK05' })).toThrow(
      /BMS_PROTOCOL/,
    );
  });

  describe('BMS_PACKS', () => {
    const url = 'http://localhost:5173/api/bms/ingest';

    it('reads one pack per id:token pair, each with its own capture folder', () => {
      expect(
        readerConfig({
          BMS_PACKS: 'a4c13806c0e6:tok1, a4c1380e425f:tok2',
          BMS_INGEST_URL: url,
        }).packs,
      ).toEqual([
        {
          name: 'JK-',
          id: 'a4c13806c0e6',
          ingest: { url, token: 'tok1' },
          captureDir: '.dev-captures/bms/a4c13806c0e6',
        },
        {
          name: 'JK-',
          id: 'a4c1380e425f',
          ingest: { url, token: 'tok2' },
          captureDir: '.dev-captures/bms/a4c1380e425f',
        },
      ]);
    });

    it('reads ids alone when nothing is delivered', () => {
      expect(
        readerConfig({ BMS_PACKS: 'a4c13806c0e6,a4c1380e425f' }).packs.map(
          (p) => [p.id, p.ingest],
        ),
      ).toEqual([
        ['a4c13806c0e6', null],
        ['a4c1380e425f', null],
      ]);
    });

    it('ignores empty entries', () => {
      expect(
        readerConfig({ BMS_PACKS: ' a1:t1 ,, ', BMS_INGEST_URL: url }).packs,
      ).toHaveLength(1);
    });

    it('needs a token for every pack when the ingest URL is set', () => {
      expect(() =>
        readerConfig({ BMS_PACKS: 'a1:t1,a2', BMS_INGEST_URL: url }),
      ).toThrow(/a2.*token/);
    });

    it('refuses the same pack twice', () => {
      expect(() => readerConfig({ BMS_PACKS: 'a1:t1,a1:t2' })).toThrow(
        /a1.*twice/,
      );
    });

    it('refuses BMS_PACKS together with BMS_ID or BMS_INGEST_TOKEN', () => {
      expect(() => readerConfig({ BMS_PACKS: 'a1:t1', BMS_ID: 'a1' })).toThrow(
        /BMS_PACKS/,
      );
      expect(() =>
        readerConfig({ BMS_PACKS: 'a1:t1', BMS_INGEST_TOKEN: 't1' }),
      ).toThrow(/BMS_PACKS/);
    });
  });
});

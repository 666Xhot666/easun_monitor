import { join } from 'node:path';
import { parseBmsProtocol, type BmsProtocol } from '../bms/jk/variants';

/** One BMS (one battery pack) the reader watches. */
export interface PackConfig {
  /** Advertised-name prefix of the BMS (BMS_NAME), used when there is no id. */
  name: string;
  /** Bluetooth peripheral id (on Linux the MAC without colons), when known. */
  id: string | null;
  /** Where its readings go; null runs it capture-only (first run, Part E). */
  ingest: { url: string; token: string } | null;
  /** Capture files (dev tooling): DEV_CAPTURE_DIR/bms, per pack with several. */
  captureDir: string;
}

export interface ReaderConfig {
  packs: PackConfig[];
  protocol: BmsProtocol;
  /** At most one reading per this interval is sent to the server, per pack. */
  sendIntervalMs: number;
}

const positiveInt = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

/**
 * The reader's settings. One pack from BMS_NAME / BMS_ID / BMS_INGEST_TOKEN,
 * or several from BMS_PACKS: comma-separated `id:token` pairs (ids alone
 * when nothing is delivered).
 */
export function readerConfig(
  env: Record<string, string | undefined>,
): ReaderConfig {
  const url = env.BMS_INGEST_URL?.trim() || null;
  const token = env.BMS_INGEST_TOKEN?.trim();
  const name = env.BMS_NAME?.trim() || 'JK-';
  const captureDir = join(env.DEV_CAPTURE_DIR || '.dev-captures', 'bms');
  const packsSetting = env.BMS_PACKS?.trim();

  let packs: PackConfig[];
  if (packsSetting) {
    if (env.BMS_ID?.trim() || token) {
      throw new Error(
        'Set either BMS_PACKS or BMS_ID / BMS_INGEST_TOKEN, not both',
      );
    }
    packs = parsePacks(packsSetting, url, name, captureDir);
  } else {
    if (url && !token) {
      throw new Error(
        'BMS_INGEST_TOKEN is required with BMS_INGEST_URL: create the BMS in the app to get one',
      );
    }
    packs = [
      {
        name,
        id: env.BMS_ID?.trim() || null,
        ingest: url && token ? { url, token } : null,
        captureDir,
      },
    ];
  }

  return {
    packs,
    protocol: parseBmsProtocol(env.BMS_PROTOCOL),
    sendIntervalMs: positiveInt(env.BMS_SEND_INTERVAL_MS, 5_000),
  };
}

function parsePacks(
  setting: string,
  url: string | null,
  name: string,
  captureDir: string,
): PackConfig[] {
  const packs: PackConfig[] = [];
  for (const entry of setting.split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(':');
    const id = (colon < 0 ? trimmed : trimmed.slice(0, colon)).trim();
    const token = colon < 0 ? '' : trimmed.slice(colon + 1).trim();
    if (packs.some((p) => p.id === id)) {
      throw new Error(`BMS_PACKS lists ${id} twice`);
    }
    if (url && !token) {
      throw new Error(
        `BMS_PACKS: ${id} has no token; with BMS_INGEST_URL every pack needs id:token (create the BMS in the app to get one)`,
      );
    }
    packs.push({
      name,
      id,
      ingest: url ? { url, token } : null,
      captureDir: join(captureDir, id),
    });
  }
  return packs;
}

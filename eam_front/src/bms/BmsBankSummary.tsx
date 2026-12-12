import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { formatAge } from '../energy/freshness';
import { num, withUnit } from '../i18n/format';
import { Dot, Stat } from '../ui';
import type { BmsBank, BmsBankPack } from './types';

const card = 'rounded-xl border border-line bg-surface p-4 sm:p-[18px]';

function PackStatus({ pack }: { pack: BmsBankPack }) {
  const { t } = useTranslation();
  const text =
    pack.status === 'none'
      ? t('battery.bankPackNone')
      : t(pack.status === 'live' ? 'battery.live' : 'battery.bankPackStale', { age: formatAge((pack.ageSeconds ?? 0) * 1000) });
  // What each pack gives (−) or takes (+) right now, so the split between packs is visible at a glance.
  const draw = [
    pack.powerW === null ? null : withUnit(pack.powerW, 'W', 0),
    pack.currentA === null ? null : withUnit(pack.currentA, 'A', 1),
  ].filter((part) => part !== null);
  return (
    <li data-testid={`bank-pack-${pack.deviceId}`} className="flex items-center gap-2 text-sm">
      <Dot tone={pack.status === 'live' ? 'good' : pack.status === 'stale' ? 'warn' : 'idle'} />
      <span className="font-medium">{pack.name}</span>
      <span className="text-muted">{text}</span>
      {draw.length > 0 && <span className="ml-auto font-semibold tabular-nums">{draw.join(' · ')}</span>}
    </li>
  );
}

/** The packs in parallel as one battery: combined figures and each pack's status. */
export default function BmsBankSummary({ bank }: { bank: BmsBank }) {
  const { t } = useTranslation();
  const titleId = useId();
  const figures = bank.bank;
  const live = bank.packs.filter((p) => p.status === 'live').length;

  return (
    <section aria-labelledby={titleId} className={card}>
      <h2 id={titleId} className="text-[15px] font-semibold">
        {t('battery.bankTitle', { count: bank.packs.length })}
      </h2>
      {figures && (
        <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat
            label={t('battery.bankCharge')}
            value={figures.stateOfChargePct === null ? '--' : `${figures.stateOfChargePct}%`}
            sub={figures.lowestPackSocPct === null ? undefined : t('battery.bankLowestPack', { pct: figures.lowestPackSocPct })}
          />
          <Stat
            label={t('battery.power')}
            value={figures.powerW === null ? '--' : withUnit(figures.powerW, 'W', 0)}
            sub={figures.currentA === null ? undefined : withUnit(figures.currentA, 'A', 1)}
          />
          <Stat
            label={t('battery.remaining')}
            value={
              figures.remainingCapacityAh === null || figures.nominalCapacityAh === null
                ? '--'
                : t('battery.bankRemainingValue', {
                    remaining: num(figures.remainingCapacityAh, 0),
                    full: withUnit(figures.nominalCapacityAh, 'Ah', 0),
                  })
            }
          />
          <Stat
            label={t('battery.bankLowestCell')}
            value={figures.lowestCell ? withUnit(figures.lowestCell.volts, 'V', 3) : '--'}
            sub={figures.lowestCell?.pack}
          />
        </div>
      )}
      <ul className="mt-3 space-y-1.5 border-t border-line pt-3">
        {bank.packs.map((pack) => (
          <PackStatus key={pack.deviceId} pack={pack} />
        ))}
      </ul>
      {live < bank.packs.length && (
        <p role="status" className="mt-3 text-sm text-warn-ink">
          {t('battery.bankPartial', { live, total: bank.packs.length })}
        </p>
      )}
    </section>
  );
}

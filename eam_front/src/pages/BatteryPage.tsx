import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BatteryMedium } from 'lucide-react';
import BmsBankSummary from '../bms/BmsBankSummary';
import BmsHistoryCharts from '../bms/BmsHistoryCharts';
import BmsLivePanel from '../bms/BmsLivePanel';
import BmsSettingsPanel from '../bms/BmsSettingsPanel';
import BmsWiringPanel from '../bms/BmsWiringPanel';
import { useBmsBank } from '../bms/useBmsBank';
import { useBmsDevices } from '../bms/useBmsDevices';
import { useBmsLatest } from '../bms/useBmsLatest';
import { useBmsSettings } from '../bms/useBmsSettings';
import { useBmsWiring, useInverterCutoff } from '../bms/useBmsWiring';
import { useLiveData } from '../shell/LiveData';
import { EmptyState, PageHeader, Segmented } from '../ui';

/**
 * The battery as its BMS reports it: live values, cells, status, history, how
 * the inverter reads it, and the BMS's own settings (read-only). With several
 * packs: the bank they make together, and each pack on its own, picked above.
 */
export default function BatteryPage() {
  const { t } = useTranslation();
  const { profile, isAdmin } = useLiveData();
  const { devices } = useBmsDevices(profile.id);
  const [pickedId, setPickedId] = useState<number | null>(null);
  const device = devices?.find((d) => d.id === pickedId) ?? devices?.[0] ?? null;
  const several = (devices?.length ?? 0) > 1;
  const bank = useBmsBank(profile.id, { enabled: several });
  const settingsHref = `/dashboard/${profile.id}/settings/battery-monitor`;

  return (
    <>
      <PageHeader title={t('battery.title')} subtitle={device ? t('battery.subtitleDevice', { name: device.name }) : t('battery.subtitle')} />
      {devices === null ? (
        <div className="h-64 animate-pulse rounded-xl border border-line bg-surface-2" aria-busy="true" />
      ) : !device ? (
        <EmptyState
          icon={<BatteryMedium className="h-7 w-7" />}
          title={t('battery.noMonitor')}
          action={
            isAdmin && (
              <Link to={settingsHref} className="inline-flex h-10 items-center rounded-lg bg-ink px-4 text-sm font-semibold text-page">
                {t('battery.setUp')}
              </Link>
            )
          }
        >
          {t('battery.noMonitorBody')}
          {!isAdmin && ` ${t('battery.askAdmin')}`}
        </EmptyState>
      ) : (
        <div className="space-y-4">
          {several && bank && <BmsBankSummary bank={bank} />}
          {several && (
            <Segmented
              ariaLabel={t('battery.pack')}
              options={(devices ?? []).map((d) => ({ value: String(d.id), label: d.name }))}
              value={String(device.id)}
              onChange={(id) => setPickedId(Number(id))}
            />
          )}
          {/* Keyed: a newly picked pack starts empty, never showing the last one's values. */}
          <PackPanels key={device.id} profileId={profile.id} bmsId={device.id} settingsHref={isAdmin ? settingsHref : undefined} />
        </div>
      )}
    </>
  );
}

/** One pack: its live values, history, how the inverter reads it, and its settings. */
function PackPanels({ profileId, bmsId, settingsHref }: { profileId: number; bmsId: number; settingsHref?: string }) {
  const latest = useBmsLatest(profileId, bmsId);
  const bmsSettings = useBmsSettings(profileId, bmsId);
  const wiring = useBmsWiring(profileId, bmsId);
  const cutoffV = useInverterCutoff(profileId);
  return (
    <>
      <BmsLivePanel latest={latest} settingsHref={settingsHref} />
      <BmsHistoryCharts profileId={profileId} bmsId={bmsId} />
      {wiring && <BmsWiringPanel wiring={wiring} cutoffV={cutoffV} />}
      <BmsSettingsPanel report={bmsSettings} />
    </>
  );
}

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import QRCode from 'qrcode';
import { localized } from '../i18n';
import { stationUrl } from '../lib/qr';

interface Item {
  poiId: string;
  name: { en: string; [k: string]: string };
  /** Missing when the station's QR code is switched off. */
  token?: string;
  /** Printed under the QR, for typing when a phone can't scan codes. */
  shortCode?: string;
}

/**
 * Printable QR codes for refill stations. Each encodes a URL, so any phone camera opens the app at
 * the refill route. A short code is printed underneath for typing into the refill page instead.
 */
export function StationCodes({ items }: { items: Item[] }) {
  const { t, i18n } = useTranslation();
  const [svgs, setSvgs] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    void Promise.all(items.filter((it) => it.token).map(async (it) => [it.poiId, await QRCode.toString(stationUrl(it.token!), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })] as const)).then(
      (pairs) => {
        if (!cancelled) setSvgs(Object.fromEntries(pairs));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [items]);

  if (items.length === 0) return <p className="muted">{t('staff.noStations')}</p>;

  return (
    <>
      <button className="btn small no-print" onClick={() => window.print()}>
        {t('staff.print')}
      </button>
      <ul className="qr-grid">
        {items.map((it) => (
          <li key={it.poiId}>
            {/* QR SVG generated locally from our own URL; contains no user input. */}
            <div className="qr" dangerouslySetInnerHTML={{ __html: svgs[it.poiId] ?? '' }} />
            <strong>{localized(it.name, i18n.language)}</strong>
            {it.shortCode && (
              <>
                <span className="short-code-label">{t('staff.typeCode')}</span>
                <code className="short-code" dir="ltr">
                  {it.shortCode}
                </code>
              </>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

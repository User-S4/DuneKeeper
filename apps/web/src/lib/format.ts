export function formatDistance(meters: number, lang: string): string {
  const nf = new Intl.NumberFormat(lang, { maximumFractionDigits: meters < 10_000 ? 1 : 0 });
  if (meters < 1000) return `${new Intl.NumberFormat(lang, { maximumFractionDigits: 0 }).format(meters)} ${lang === 'ar' ? 'م' : 'm'}`;
  return `${nf.format(meters / 1000)} ${lang === 'ar' ? 'كم' : 'km'}`;
}

export function formatRelativeTime(iso: string, lang: string): string {
  const diffSec = (new Date(iso).getTime() - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  const abs = Math.abs(diffSec);
  if (abs < 60) return rtf.format(Math.round(diffSec), 'second');
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), 'hour');
  return rtf.format(Math.round(diffSec / 86400), 'day');
}

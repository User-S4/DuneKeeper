import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

/** Page title with an optional round back button, like a native app's navigation bar. */
export function PageHeader({ title, back, children }: { title: string; back?: string; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <header className="page-head">
      {back && (
        <Link to={back} className="icon-btn back-btn" aria-label={t('common.back')}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Link>
      )}
      <h1>{title}</h1>
      {children}
    </header>
  );
}

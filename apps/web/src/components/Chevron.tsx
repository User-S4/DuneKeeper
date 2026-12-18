/**
 * The "opens another screen" arrow at the end of a row. Drawn rather than typed: the › character
 * turns round by itself in Arabic, which made it easy to flip twice. The stylesheet points it left
 * in Arabic (`.chevron`).
 */
export function Chevron() {
  return (
    <svg className="chevron" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

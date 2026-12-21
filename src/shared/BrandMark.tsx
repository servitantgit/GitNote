/** GitNotes brand mark: notebook lines with a git-branch accent on dark.
 * Same design as the generated PWA icons (scripts/generate-pwa-icons.mjs). */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 100 100" role="img" aria-label="GitNotes">
      <rect x="4" y="4" width="92" height="92" rx="22" fill="#18202c" />
      <rect x="28" y="30" width="44" height="5.5" rx="2.75" fill="#f7f8fa" />
      <rect x="28" y="44" width="44" height="5.5" rx="2.75" fill="#f7f8fa" />
      <rect x="28" y="58" width="30" height="5.5" rx="2.75" fill="#f7f8fa" />
      <line x1="34" y1="78" x2="70" y2="68" stroke="#5eead4" strokeWidth="3.6" strokeLinecap="round" />
      <circle cx="34" cy="78" r="7.5" fill="#f7f8fa" />
      <circle cx="70" cy="68" r="7.5" fill="#5eead4" />
    </svg>
  );
}

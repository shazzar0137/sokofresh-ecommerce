/**
 * The hero's plate on a red checked cloth (design p1), drawn in SVG so it
 * costs no image request. Decorative: hidden from screen readers, and not
 * shown on phones (the mobile design has no illustration).
 */
export function HeroIllustration({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={className}>
      <svg viewBox="0 0 400 400" className="h-auto w-full" role="presentation" focusable="false">
        <defs>
          <pattern id="hero-gingham" width="32" height="32" patternUnits="userSpaceOnUse">
            <rect width="32" height="32" fill="var(--color-accent)" />
            <rect x="0" y="0" width="32" height="2" fill="#ffffff" opacity="0.55" />
            <rect x="0" y="0" width="2" height="32" fill="#ffffff" opacity="0.55" />
          </pattern>
          <clipPath id="hero-cloth">
            <circle cx="200" cy="200" r="132" />
          </clipPath>
        </defs>
        <circle cx="200" cy="200" r="190" fill="var(--color-tint)" stroke="var(--color-ink)" strokeWidth="8" />
        <rect x="68" y="68" width="264" height="264" fill="url(#hero-gingham)" clipPath="url(#hero-cloth)" />
        {/* A plate with a bowl of sukuma and a tomato. */}
        <circle cx="200" cy="200" r="58" fill="#ffffff" stroke="var(--color-line)" strokeWidth="4" />
        <circle cx="200" cy="200" r="38" fill="var(--color-tile-green)" />
        <path d="M184 206c6-22 26-30 34-24-4 16-16 28-34 24z" fill="var(--color-brand)" />
        <circle cx="222" cy="214" r="11" fill="var(--color-accent)" />
        <path d="M218 203l4 4 4-4" stroke="var(--color-brand)" strokeWidth="3" fill="none" strokeLinecap="round" />
      </svg>
      <span className="absolute top-[6%] left-[2%] -rotate-6 rounded-pill bg-gold px-3 py-1 text-small font-bold text-gold-foreground shadow-card">
        Picked at dawn
      </span>
      <span className="absolute right-[2%] bottom-[8%] -rotate-3 rounded-pill bg-card px-3 py-1 text-small font-bold text-ink shadow-card">
        From named farms
      </span>
    </div>
  );
}

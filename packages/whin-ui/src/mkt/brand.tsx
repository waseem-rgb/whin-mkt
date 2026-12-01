import { cx } from '../cx';

// The WHIN wordmark and amber dot are the owner's artwork (same paths as whin-ui's Finance Logo);
// the amber box carries "MKT" instead of "FIN", as in the WHIN-MKT prototype.
const WORDMARK =
  'M292.06 85.28 240.72 275H176.46L146.54 151.92L115.6 275H51.68L0 85.28H58.14L85 220.94L116.96 85.28H178.5L210.8 220.26L237.32 85.28Z M498.7 164.16V275H440.9V171.98Q440.9 152.94 431.04 142.4Q421.18 131.86 404.52 131.86Q387.86 131.86 378 142.4Q368.14 152.94 368.14 171.98V275H310V23.4H368.14V110.78Q376.98 98.2 392.28 90.72Q407.58 83.24 426.62 83.24Q459.26 83.24 478.98 104.83Q498.7 126.42 498.7 164.16Z M593.14 85.28V275H535V85.28Z M820.7 164.16V275H762.9V171.98Q762.9 152.94 753.04 142.4Q743.18 131.86 726.52 131.86Q709.86 131.86 700 142.4Q690.14 152.94 690.14 171.98V275H632V85.28H690.14V110.44Q698.98 97.86 713.94 90.55Q728.9 83.24 747.6 83.24Q780.92 83.24 800.81 104.83Q820.7 126.42 820.7 164.16Z';
const DOT =
  'M530 31.62Q530 18.02 539.69 9.01Q549.38 0 564.68 0Q579.64 0 589.33 9.01Q599.02 18.02 599.02 31.62Q599.02 44.88 589.33 53.89Q579.64 62.9 564.68 62.9Q549.38 62.9 539.69 53.89Q530 44.88 530 31.62Z';

/**
 * The WHIN MKT logo (handbook §1): a brand mark, never translated and always left to right, also
 * in Arabic. Colours come from the --logo-* tokens, so light, dark and the navy header follow.
 */
export function MktLogo({ label = 'WHIN-MKT', brand, className }: { label?: string; brand?: boolean; className?: string }) {
  return (
    <svg
      className={cx('logo', brand && 'logo-brand', className)}
      viewBox="0 0 1386 308"
      role="img"
      aria-label={label}
      focusable="false"
    >
      <path className="logo-word" d={WORDMARK} />
      <path className="logo-accent" d={DOT} />
      <rect className="logo-accent" x="847" y="51" width="539.05" height="257" rx="40" ry="40" />
      <text className="logo-tag-text" x="1116" y="262" textAnchor="middle" direction="ltr">
        MKT
      </text>
    </svg>
  );
}

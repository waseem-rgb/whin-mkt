import { cx } from '../cx';
import { Icon, type Hue, type IconName } from '../icons';

export type LogoProps = {
  /** The logo's accessible name: the product's full name. */
  label?: string;
  /** Brand-ink wordmark (dark grey on light, off-white on dark), as in the global header.
   * Without it the wordmark takes the text colour, e.g. white on the dark sign-in panel. */
  brand?: boolean;
  className?: string;
};

/* The owner's WHIN FIN artwork (WHIN_Logos_SVG, 25 Nov 2026): the WHIN wordmark with the amber
   dot on the i, and FIN on the amber box. Paths copied from the supplied SVG; colours come from
   the --logo-* tokens so light and dark follow the theme. */
const WORDMARK =
  'M292.06 85.28 240.72 275H176.46L146.54 151.92L115.6 275H51.68L0 85.28H58.14L85 220.94L116.96 85.28H178.5L210.8 220.26L237.32 85.28Z M498.7 164.16V275H440.9V171.98Q440.9 152.94 431.04 142.4Q421.18 131.86 404.52 131.86Q387.86 131.86 378 142.4Q368.14 152.94 368.14 171.98V275H310V23.4H368.14V110.78Q376.98 98.2 392.28 90.72Q407.58 83.24 426.62 83.24Q459.26 83.24 478.98 104.83Q498.7 126.42 498.7 164.16Z M593.14 85.28V275H535V85.28Z M820.7 164.16V275H762.9V171.98Q762.9 152.94 753.04 142.4Q743.18 131.86 726.52 131.86Q709.86 131.86 700 142.4Q690.14 152.94 690.14 171.98V275H632V85.28H690.14V110.44Q698.98 97.86 713.94 90.55Q728.9 83.24 747.6 83.24Q780.92 83.24 800.81 104.83Q820.7 126.42 820.7 164.16Z';
const DOT =
  'M530 31.62Q530 18.02 539.69 9.01Q549.38 0 564.68 0Q579.64 0 589.33 9.01Q599.02 18.02 599.02 31.62Q599.02 44.88 589.33 53.89Q579.64 62.9 564.68 62.9Q549.38 62.9 539.69 53.89Q530 44.88 530 31.62Z';
const FIN =
  'M1025.63 84.55V110.03H944.79V166.21H1007.82V191.69H944.79V275H913.55V84.55ZM1103.92 84.55V275H1072.68V84.55ZM1319.49 275H1288.26L1194.26 132.78V275H1163.02V84.27H1194.26L1288.26 226.22V84.27H1319.49Z';

/**
 * The WHIN FIN logo (handbook §1). A brand mark, not words: never translated and always left to
 * right, also in Arabic.
 */
export function Logo({ label = 'WHIN-Finance', brand, className }: LogoProps) {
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
      <path className="logo-tag" d={FIN} />
    </svg>
  );
}

const APP_ICON_GLYPH = { sm: 16, md: 20, lg: 26 } as const;

/** An app's icon on its tinted tile (handbook §2, §7): one of the eight hue families. */
export function AppIcon(props: {
  icon: IconName;
  hue: Hue;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const size = props.size ?? 'md';
  return (
    <span
      className={cx(
        'app-icon',
        `hue-${props.hue}`,
        size !== 'md' && `app-icon-${size}`,
        props.className,
      )}
      aria-hidden="true"
    >
      <Icon name={props.icon} size={APP_ICON_GLYPH[size]} />
    </span>
  );
}

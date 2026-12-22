/**
 * Colored label pill for GitHub labels.
 *
 * Renders a small pill with dynamic hex colors from the GitHub API.
 * Uses inline styles for colors because Tailwind cannot generate
 * arbitrary dynamic hex colors at build time. Tailwind is used
 * only for structural classes.
 */

interface LabelPillProps {
  /** Label display name */
  name: string;
  /** 6-char hex color WITHOUT the # prefix (GitHub API format) */
  color: string;
}

export function LabelPill({ name, color }: LabelPillProps) {
  const bgColor = `#${color}20`; // 12.5% opacity
  const borderColor = `#${color}40`; // 25% opacity

  // Keep the hue but move it towards the theme's text colour: pale labels are
  // unreadable on a light theme, dark ones on a dark theme.
  const textColor = `color-mix(in srgb, #${color} 20%, var(--ctp-text))`;

  return (
    <span
      className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium rounded-full whitespace-nowrap"
      style={{
        backgroundColor: bgColor,
        color: textColor,
        border: `1px solid ${borderColor}`,
      }}
    >
      {name}
    </span>
  );
}

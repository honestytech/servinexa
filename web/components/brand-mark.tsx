import styles from "./brand-mark.module.css";

// The Servinexa mark: a routed workflow connector forming an "S", from a
// start node to a completed (signal-coloured) end node.
export const BRAND_ROUTE =
  "M19 5.5H9.5A3.25 3.25 0 0 0 9.5 12H14.5A3.25 3.25 0 0 1 14.5 18.5H5";

export function ServinexaMark({
  size = 24,
  className,
}: Readonly<{ size?: number; className?: string }>) {
  return (
    <svg
      className={`${styles.mark}${className ? ` ${className}` : ""}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        className={styles.route}
        d={BRAND_ROUTE}
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle className={styles.start} cx="19" cy="5.5" r="2.25" />
      <circle className={styles.end} cx="5" cy="18.5" r="2.6" />
    </svg>
  );
}

import Image from "next/image";
import styles from "./brand-mark.module.css";

export function ServinexaMark({
  size = 24,
  className,
}: Readonly<{ size?: number; className?: string }>) {
  return (
    <span
      className={`${styles.mark}${className ? ` ${className}` : ""}`}
      aria-hidden="true"
    >
      <Image
        className={styles.light}
        src="/brand/servinexa-mark.svg"
        alt=""
        width={size}
        height={size}
      />
      <Image
        className={styles.dark}
        src="/brand/servinexa-mark-dark.svg"
        alt=""
        width={size}
        height={size}
      />
    </span>
  );
}

export function ServinexaLogo() {
  return (
    <span className={styles.logo}>
      <span className={styles.label}>servinexa</span>
      <Image
        className={styles.light}
        src="/brand/servinexa-logo.svg"
        alt=""
        width={176}
        height={37}
      />
      <Image
        className={styles.dark}
        src="/brand/servinexa-logo-dark.svg"
        alt=""
        width={176}
        height={37}
      />
    </span>
  );
}

export function ServinexaWordmark() {
  return (
    <span className={styles.wordmark}>
      <span className={styles.label}>servinexa</span>
      <Image
        className={styles.light}
        src="/brand/servinexa-wordmark.svg"
        alt=""
        width={126}
        height={27}
      />
      <Image
        className={styles.dark}
        src="/brand/servinexa-wordmark-dark.svg"
        alt=""
        width={126}
        height={27}
      />
    </span>
  );
}

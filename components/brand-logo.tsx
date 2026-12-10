export function BrandMark({
  className = "brand-symbol",
  splashTarget = false,
}: {
  className?: string;
  splashTarget?: boolean;
}) {
  return (
    <svg
      className={className}
      data-splash-target={splashTarget ? "header" : undefined}
      viewBox="0 0 42 42"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M20.7 22.7C14.3 22.3 10.5 18.5 10.7 12.5c6.3-.2 10.8 3.6 10 10.2Z"
        fill="var(--color-accent-soft)"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.6"
      />
      <path
        d="M21.3 19.2C20.8 13.2 24.7 9 31.2 8.6c.4 6.8-3.1 10.8-9.9 10.6Z"
        fill="var(--color-nav-hover)"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.6"
      />
      <path
        d="M13.5 14.1c2.7 1.3 5.1 3.5 6.7 6.3m8.6-10.2c-3.4 1.6-5.8 4.1-7.1 7.4"
        stroke="currentColor"
        strokeLinecap="round"
        strokeOpacity=".55"
        strokeWidth="1.1"
      />
      <path
        d="M21 20.5v10.2m-8.5 1c4.7-2.1 12.3-2.1 17 0m-12.4 3.3c2.9-.9 5.9-.9 7.8 0"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

export function BrandLogo({
  splashTarget = false,
}: { splashTarget?: boolean } = {}) {
  return (
    <>
      <BrandMark splashTarget={splashTarget} />
      <span className="brand-wordmark">Sangro</span>
    </>
  );
}

/** A small trophy for winners. */
export function TrophyIcon({ className, size = 16 }: { className?: string; size?: number }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 3h8v6a4 4 0 0 1-8 0z" />
      <path d="M8 5H4c0 3.5 1.6 5.5 4.4 5.9M16 5h4c0 3.5-1.6 5.5-4.4 5.9" />
      <path d="M12 13v4M8.5 21h7M9.5 21l.5-4h4l.5 4" />
    </svg>
  );
}

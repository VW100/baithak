export default function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="logo-mark">
      <defs>
        <radialGradient id="lg-glow" cx="50%" cy="45%" r="55%">
          <stop offset="0%" stopColor="#ffd38a" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#f5a524" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="16" cy="14" r="13" fill="url(#lg-glow)" opacity="0.55" />
      <path d="M16 3.5c2.6 4.2 6.2 7 6.2 12.2a6.2 6.2 0 0 1-12.4 0c0-3.3 1.6-5.2 2.7-7 .8 2.4 1.8 3.4 2.6 3.4-.9-3.6.1-6.2.9-8.6z" fill="#f5a524" />
      <path d="M16 11.5c1.2 1.9 2.6 3.1 2.6 5.2a2.6 2.6 0 0 1-5.2 0c0-1.6 1.1-2.9 2.6-5.2z" fill="#fff2d6" />
      <path d="M5 23.5h22l-3.2 5H8.2z" fill="#e8618c" />
      <path d="M8 23.5c2.5-1.6 5-2.3 8-2.3s5.5.7 8 2.3" fill="none" stroke="#f5a524" strokeWidth="1.2" />
    </svg>
  )
}

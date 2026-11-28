export function PrecisionShaftIllustration() {
  return (
    <svg
      viewBox="0 0 560 320"
      className="w-full h-auto max-w-[520px] select-none"
      role="img"
      aria-label="Technical engineering blueprint of a precision CNC machined stepped rear axle shaft"
    >
      <defs>
        <pattern id="blueprintGrid" width="20" height="20" patternUnits="userSpaceOnUse">
          <path
            d="M 20 0 L 0 0 0 20"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.10"
            strokeWidth="0.75"
          />
        </pattern>
        <linearGradient id="shaftMetal" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#E0F2FE" stopOpacity="0.95" />
          <stop offset="35%" stopColor="#BAE6FD" stopOpacity="0.85" />
          <stop offset="70%" stopColor="#0284C7" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#0C4A6E" stopOpacity="0.45" />
        </linearGradient>
      </defs>

      {/* Blueprint Frame & Subtle Grid */}
      <rect
        x="12"
        y="12"
        width="536"
        height="296"
        rx="8"
        fill="url(#blueprintGrid)"
        stroke="currentColor"
        strokeOpacity="0.2"
        strokeWidth="1"
      />

      {/* Centerline */}
      <line
        x1="36"
        y1="158"
        x2="524"
        y2="158"
        stroke="#0284C7"
        strokeWidth="1.25"
        strokeDasharray="10 4 2 4"
      />

      {/* Left Threaded End & Chamfer */}
      <polygon
        points="68,136 80,128 80,188 68,180"
        fill="url(#shaftMetal)"
        stroke="#0284C7"
        strokeWidth="1.6"
      />
      {/* Thread Pitch Lines */}
      <line x1="84" y1="128" x2="84" y2="188" stroke="#0284C7" strokeWidth="1" opacity="0.7" />
      <line x1="90" y1="128" x2="90" y2="188" stroke="#0284C7" strokeWidth="1" opacity="0.7" />
      <line x1="96" y1="128" x2="96" y2="188" stroke="#0284C7" strokeWidth="1" opacity="0.7" />
      <line x1="102" y1="128" x2="102" y2="188" stroke="#0284C7" strokeWidth="1" opacity="0.7" />
      <rect
        x="80"
        y="128"
        width="48"
        height="60"
        fill="url(#shaftMetal)"
        fillOpacity="0.4"
        stroke="#0284C7"
        strokeWidth="1.6"
      />

      {/* Bearing Journal Step 1 */}
      <rect
        x="128"
        y="112"
        width="96"
        height="92"
        fill="url(#shaftMetal)"
        stroke="#0284C7"
        strokeWidth="1.6"
      />

      {/* Flange Collar */}
      <rect
        x="224"
        y="86"
        width="42"
        height="144"
        fill="url(#shaftMetal)"
        stroke="#0284C7"
        strokeWidth="1.8"
      />
      {/* Mounting Bolt Bore Cross-marks on Flange */}
      <circle cx="245" cy="108" r="5" fill="none" stroke="#0284C7" strokeWidth="1.2" />
      <circle cx="245" cy="208" r="5" fill="none" stroke="#0284C7" strokeWidth="1.2" />

      {/* Main Splined Shaft Body */}
      <rect
        x="266"
        y="118"
        width="148"
        height="80"
        fill="url(#shaftMetal)"
        stroke="#0284C7"
        strokeWidth="1.6"
      />
      {/* Spline Keyway Grooves */}
      <rect
        x="292"
        y="134"
        width="96"
        height="12"
        rx="2"
        fill="none"
        stroke="#0284C7"
        strokeWidth="1.2"
        strokeDasharray="4 2"
      />
      <rect
        x="292"
        y="170"
        width="96"
        height="12"
        rx="2"
        fill="none"
        stroke="#0284C7"
        strokeWidth="1.2"
        strokeDasharray="4 2"
      />

      {/* Output Taper Step & End Chamfer */}
      <rect
        x="414"
        y="130"
        width="64"
        height="56"
        fill="url(#shaftMetal)"
        stroke="#0284C7"
        strokeWidth="1.6"
      />
      <polygon
        points="478,130 492,138 492,178 478,186"
        fill="url(#shaftMetal)"
        stroke="#0284C7"
        strokeWidth="1.6"
      />

      {/* Dimension Lines - Top Overall Length */}
      <line x1="68" y1="54" x2="68" y2="130" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1" />
      <line x1="492" y1="54" x2="492" y2="132" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1" />
      <line x1="68" y1="62" x2="492" y2="62" stroke="currentColor" strokeOpacity="0.65" strokeWidth="1" />
      <polygon points="68,62 76,58 76,66" fill="currentColor" fillOpacity="0.65" />
      <polygon points="492,62 484,58 484,66" fill="currentColor" fillOpacity="0.65" />
      <text
        x="280"
        y="53"
        textAnchor="middle"
        fontSize="11"
        fontFamily="JetBrains Mono, monospace"
        fill="currentColor"
        opacity="0.85"
      >
        L = 245.00 ±0.05 mm
      </text>

      {/* Dimension Lines - Flange Diameter */}
      <line x1="200" y1="86" x2="224" y2="86" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1" />
      <line x1="200" y1="230" x2="224" y2="230" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1" />
      <text
        x="176"
        y="256"
        textAnchor="middle"
        fontSize="10.5"
        fontFamily="JetBrains Mono, monospace"
        fill="currentColor"
        opacity="0.75"
      >
        Ø 68.00 H7
      </text>

      {/* Right Dimension Label - OP Sequence */}
      <text
        x="340"
        y="256"
        textAnchor="middle"
        fontSize="10.5"
        fontFamily="JetBrains Mono, monospace"
        fill="currentColor"
        opacity="0.75"
      >
        OP-10 TURNING · OP-20 FINISH · OP-30 SPLINE
      </text>

      {/* Title Block */}
      <line x1="28" y1="274" x2="532" y2="274" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1" />
      <text
        x="32"
        y="293"
        fontSize="10.5"
        fontFamily="JetBrains Mono, monospace"
        fill="currentColor"
        opacity="0.7"
      >
        2W/3W TRANSMISSION SHAFT REFERENCE · CNC / VMC SHOP FLOOR
      </text>
    </svg>
  );
}

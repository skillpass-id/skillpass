import React from "react";
import { Cloud, HardDrive } from "lucide-react";

interface SpaceRingGaugeProps {
  variant: "local" | "cloud";
  pct: number | null;
  size?: "compact" | "mini" | "hero";
  freeBytes?: number;
  subLabel?: string;
  showIconWhenUnset?: boolean;
}

const SIZE_PX: Record<NonNullable<SpaceRingGaugeProps["size"]>, number> = {
  mini: 26,
  compact: 32,
  hero: 64,
};

export function resolveRingToneColor(
  variant: "local" | "cloud",
  pct: number | null,
  freeBytes?: number
): string {
  if (pct === null || !Number.isFinite(pct)) {
    return variant === "local" ? "#2563eb" : "#10b981";
  }
  if (variant === "local") {
    // Do not turn alarming red on healthy large disks that simply sit around 80% with >100GB free
    const hasExplicitFree = typeof freeBytes === "number" && freeBytes >= 0;
    const criticalFree = !hasExplicitFree || freeBytes < 25 * 1024 * 1024 * 1024;
    const warnFree = !hasExplicitFree || freeBytes < 50 * 1024 * 1024 * 1024;
    if (pct >= 92 && criticalFree) return "#ef4444";
    if (pct >= 88 && warnFree) return "#f59e0b";
    return "#2563eb";
  }
  if (pct >= 92) return "#ef4444";
  if (pct >= 78) return "#f59e0b";
  return "#10b981";
}

export const SpaceRingGauge: React.FC<SpaceRingGaugeProps> = ({
  variant,
  pct,
  size = "compact",
  freeBytes,
  subLabel,
  showIconWhenUnset = true,
}) => {
  const px = SIZE_PX[size];
  const r = size === "hero" ? 26 : 12.5;
  const vb = size === "hero" ? 64 : 32;
  const cx = vb / 2;
  const strokeWidth = size === "hero" ? 5.5 : 2.75;
  const circumference = 2 * Math.PI * r;
  const clamped = pct === null ? 0 : Math.max(0, Math.min(100, Math.round(pct)));
  const dashOffset = circumference * (1 - clamped / 100);
  const color = resolveRingToneColor(variant, pct, freeBytes);

  return (
    <span
      className={`sp-ring-wrap sp-ring-${size} sp-ring-${variant}`}
      style={{ width: px, height: px }}
    >
      <svg
        width={px}
        height={px}
        viewBox={`0 0 ${vb} ${vb}`}
        className="sp-ring-svg"
        aria-hidden="true"
      >
        <circle
          cx={cx}
          cy={cx}
          r={r}
          fill="none"
          className="sp-ring-track"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={cx}
          cy={cx}
          r={r}
          fill="none"
          className="sp-ring-fill"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeDashoffset={pct === null ? circumference * 0.25 : dashOffset}
          strokeLinecap="round"
          transform={`rotate(-90 ${cx} ${cx})`}
          style={{
            strokeDasharray: pct === null ? "4 3" : circumference,
            opacity: pct === null ? 0.55 : 1,
          }}
        />
      </svg>
      <span className="sp-ring-center">
        {pct !== null ? (
          <span className="sp-ring-num">
            {clamped}
            {size === "hero" ? "%" : ""}
          </span>
        ) : showIconWhenUnset ? (
          variant === "local" ? (
            <HardDrive size={size === "hero" ? 20 : 11} style={{ color }} />
          ) : (
            <Cloud size={size === "hero" ? 20 : 11} style={{ color }} />
          )
        ) : (
          "—"
        )}
      </span>
      {size === "hero" && subLabel && <span className="sp-ring-sublabel">{subLabel}</span>}
    </span>
  );
};

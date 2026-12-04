import { type ReactNode, useEffect, useRef, useState } from "react";
import { animateSvgLineDraw, type PlotPhase } from "../ui/usePlotPhase";

interface PlotRevealProps {
  phase: PlotPhase;
  step: 1 | 2 | 3 | 4 | 5;
  reducedMotion?: boolean;
  ready?: boolean;
  blueprintTitle?: string;
  specCode?: string;
  className?: string;
  children: ReactNode;
}

export function PlotReveal({
  phase,
  step,
  reducedMotion = false,
  ready = true,
  blueprintTitle,
  specCode,
  className = "",
  children,
}: PlotRevealProps) {
  const frameRef = useRef<SVGPathElement>(null);
  const crossRef = useRef<SVGLineElement>(null);

  useEffect(() => {
    if (phase === "resolved" || reducedMotion) return;
    const delay = (step - 1) * 55;
    animateSvgLineDraw(frameRef.current, reducedMotion, delay);
    animateSvgLineDraw(crossRef.current, reducedMotion, delay + 40);
  }, [phase, step, reducedMotion]);

  const effectivePhase: PlotPhase = reducedMotion ? "resolved" : phase;

  return (
    <div
      className={`plot-reveal plot-step-${step} plot-phase-${effectivePhase} ${!ready ? "plot-loading" : ""} ${className}`}
      data-plot-phase={effectivePhase}
      data-plot-step={step}
    >
      {effectivePhase !== "resolved" && (
        <div className="plot-blueprint-overlay" aria-hidden="true">
          <svg
            className="plot-blueprint-svg"
            viewBox="0 0 400 120"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <title>Blueprint construction frame</title>
            <path
              ref={frameRef}
              d="M 1 18 L 1 1 L 24 1 M 376 1 L 399 1 L 399 18 M 1 102 L 1 119 L 24 119 M 376 119 L 399 119 L 399 102"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <line
              ref={crossRef}
              x1="0"
              y1="26"
              x2="400"
              y2="26"
              stroke="currentColor"
              strokeWidth="0.75"
              strokeDasharray="4 4"
            />
          </svg>

          {(blueprintTitle || specCode) && (
            <div className="plot-blueprint-meta">
              {specCode && <span className="plot-spec-tick">{specCode}</span>}
              {blueprintTitle && (
                <span className="plot-outline-title">{blueprintTitle}</span>
              )}
            </div>
          )}
        </div>
      )}

      <div className="plot-content-layer">{children}</div>
    </div>
  );
}

interface PlotCountUpProps {
  value: number;
  ready: boolean;
  phase: PlotPhase;
  reducedMotion?: boolean;
  suffix?: string;
}

export function PlotCountUp({
  value,
  ready,
  phase,
  reducedMotion = false,
  suffix = "",
}: PlotCountUpProps) {
  const [display, setDisplay] = useState<number>(value);

  useEffect(() => {
    if (!ready) return;
    if (reducedMotion || phase === "blueprint" || typeof window === "undefined") {
      setDisplay(value);
      return;
    }

    const startValue = 0;
    const duration = 380;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const eased = 1 - (1 - t) ** 3;
      setDisplay(Math.round(startValue + (value - startValue) * eased));
      if (t < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [value, ready, phase, reducedMotion]);

  if (!ready) {
    return (
      <span className="admin-rki-skeleton-num" title="Loading metric">
        —
      </span>
    );
  }

  return (
    <span className="admin-rki-mono-num">
      {display.toLocaleString()}
      {suffix}
    </span>
  );
}

import { useCallback, useRef } from "react";

interface AdminSplitPaneProps {
  orientation?: "vertical" | "horizontal";
  ariaLabel: string;
  controlsId: string;
  valuePct: number;
  minPct: number;
  maxPct: number;
  defaultPct: number;
  onChangePct: (nextPct: number) => void;
  primary: React.ReactNode;
  secondary: React.ReactNode;
  className?: string;
}

export function AdminSplitPane({
  orientation = "vertical",
  ariaLabel,
  controlsId,
  valuePct,
  minPct,
  maxPct,
  defaultPct,
  onChangePct,
  primary,
  secondary,
  className = "",
}: AdminSplitPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const lastNonMinRef = useRef(defaultPct);

  const clampPct = useCallback(
    (pct: number) => Math.max(minPct, Math.min(maxPct, Math.round(pct))),
    [minPct, maxPct],
  );

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const container = containerRef.current;
    if (!container) return;
    draggingRef.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);

    const onMove = (moveEvent: PointerEvent) => {
      if (!draggingRef.current) return;
      const rect = container.getBoundingClientRect();
      if (orientation === "vertical") {
        if (rect.width <= 0) return;
        const pct = ((moveEvent.clientX - rect.left) / rect.width) * 100;
        const clamped = clampPct(pct);
        if (clamped > minPct) lastNonMinRef.current = clamped;
        onChangePct(clamped);
      } else {
        if (rect.height <= 0) return;
        const pct = ((moveEvent.clientY - rect.top) / rect.height) * 100;
        const clamped = clampPct(pct);
        if (clamped > minPct) lastNonMinRef.current = clamped;
        onChangePct(clamped);
      }
    };

    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 8 : 3;
    const isVert = orientation === "vertical";

    if ((isVert && event.key === "ArrowLeft") || (!isVert && event.key === "ArrowUp")) {
      event.preventDefault();
      onChangePct(clampPct(valuePct - step));
    } else if (
      (isVert && event.key === "ArrowRight") ||
      (!isVert && event.key === "ArrowDown")
    ) {
      event.preventDefault();
      const next = clampPct(valuePct + step);
      lastNonMinRef.current = next;
      onChangePct(next);
    } else if (event.key === "Home") {
      event.preventDefault();
      onChangePct(minPct);
    } else if (event.key === "End") {
      event.preventDefault();
      onChangePct(maxPct);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (valuePct <= minPct + 2) {
        onChangePct(clampPct(lastNonMinRef.current || defaultPct));
      } else {
        lastNonMinRef.current = valuePct;
        onChangePct(minPct);
      }
    }
  };

  const gridStyle: React.CSSProperties =
    orientation === "vertical"
      ? {
          gridTemplateColumns: `minmax(280px, ${valuePct}%) 10px minmax(280px, 1fr)`,
        }
      : {
          gridTemplateRows: `minmax(180px, ${valuePct}%) 10px minmax(220px, 1fr)`,
        };

  return (
    <div
      ref={containerRef}
      className={`admin-rki-split admin-rki-split-${orientation} ${className}`}
      style={gridStyle}
    >
      <div id={controlsId} className="admin-rki-split-pane">
        {primary}
      </div>

      {/* biome-ignore lint/a11y/useSemanticElements: WAI-ARIA interactive window splitter pattern requires focusable separator with aria-valuenow */}
      <div
        role="separator"
        tabIndex={0}
        aria-orientation={orientation}
        aria-label={ariaLabel}
        aria-controls={controlsId}
        aria-valuemin={minPct}
        aria-valuemax={maxPct}
        aria-valuenow={valuePct}
        className={`admin-rki-splitter admin-rki-splitter-${orientation}`}
        onPointerDown={handlePointerDown}
        onKeyDown={handleKeyDown}
        onDoubleClick={() => onChangePct(defaultPct)}
        title="Drag or use arrow keys to resize panel (Double-click to reset)"
      >
        <span className="admin-rki-splitter-grip" aria-hidden="true" />
      </div>

      <div className="admin-rki-split-pane">{secondary}</div>
    </div>
  );
}

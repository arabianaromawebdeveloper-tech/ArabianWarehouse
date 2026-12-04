import { useCallback, useEffect, useRef, useState } from "react";

export type PlotPhase = "blueprint" | "morphing" | "resolved";

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function usePlotPhase(ready: boolean) {
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    prefersReducedMotion(),
  );
  const [phase, setPhase] = useState<PlotPhase>(() =>
    prefersReducedMotion() ? "resolved" : "blueprint",
  );
  const [replayEpoch, setReplayEpoch] = useState(0);
  const timersRef = useRef<number[]>([]);

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      setReducedMotion(mq.matches);
      if (mq.matches) {
        clearTimers();
        setPhase("resolved");
      }
    };
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, [clearTimers]);

  useEffect(() => {
    clearTimers();
    if (reducedMotion) {
      setPhase("resolved");
      return;
    }

    if (!ready && replayEpoch === 0) {
      setPhase("blueprint");
      return;
    }

    setPhase("blueprint");
    const t1 = window.setTimeout(() => {
      setPhase("morphing");
    }, 110);
    const t2 = window.setTimeout(() => {
      setPhase("resolved");
    }, 520);
    timersRef.current.push(t1, t2);

    return () => clearTimers();
  }, [ready, replayEpoch, reducedMotion, clearTimers]);

  const replay = useCallback(() => {
    if (reducedMotion) {
      setPhase("resolved");
      return;
    }
    setReplayEpoch((n) => n + 1);
  }, [reducedMotion]);

  return {
    phase,
    reducedMotion,
    replayEpoch,
    replay,
  };
}

export function animateSvgLineDraw(
  path: SVGGeometryElement | null,
  reducedMotion: boolean,
  delayMs = 0,
): void {
  if (!path || reducedMotion || typeof path.animate !== "function") return;
  try {
    const length =
      typeof path.getTotalLength === "function" ? path.getTotalLength() : 240;
    path.style.strokeDasharray = `${length}`;
    path.style.strokeDashoffset = `${length}`;
    path.animate(
      [{ strokeDashoffset: length }, { strokeDashoffset: 0 }],
      {
        duration: 420,
        delay: delayMs,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "forwards",
      },
    );
  } catch {
    // Fallback cleanly when SVG geometry APIs are unavailable (e.g. JSDOM)
  }
}

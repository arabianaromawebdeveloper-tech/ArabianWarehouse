import type { ScanResultType } from "./auth/types";

export type AlertVisualKind =
  | "info"
  | "accepted"
  | "duplicate"
  | "invalid"
  | "unknown"
  | "error";

export interface ScanAlertBanner {
  kind: AlertVisualKind;
  awb: string | null;
  resultLabel: string;
  reason: string;
  timestampIso: string;
}

export interface SpeechDedupeState {
  lastEventId?: string;
  lastKind?: ScanResultType;
  lastPhrase?: string;
  lastSpokenAtMs?: number;
}

export interface PlayScanAudioOptions {
  eventId?: string;
  dedupeState?: SpeechDedupeState;
  nowMs?: number;
}

const defaultSpeechDedupeState: SpeechDedupeState = {};

export function createSpeechDedupeState(): SpeechDedupeState {
  return {};
}

export function getVoicePhraseForResult(kind: ScanResultType): string {
  switch (kind) {
    case "accepted":
      return "Valid AWB";
    case "duplicate":
      return "Duplicate, please check";
    case "invalid":
    case "unknown":
      return "Invalid number";
  }
}

export function alertLabelForResult(kind: ScanResultType): string {
  switch (kind) {
    case "accepted":
      return "ACCEPTED";
    case "duplicate":
      return "DUPLICATE SCAN";
    case "invalid":
      return "INVALID BARCODE";
    case "unknown":
      return "UNKNOWN AWB";
  }
}

export function formatAlertTimestamp(
  isoTimestamp: string,
  timeZone: string,
): string {
  try {
    const date = new Date(isoTimestamp);
    return new Intl.DateTimeFormat("en-IN", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    }).format(date);
  } catch {
    return isoTimestamp;
  }
}

export function noticeClassForKind(kind: AlertVisualKind): string {
  switch (kind) {
    case "accepted":
      return "notice notice-success";
    case "duplicate":
      return "notice notice-warning";
    case "invalid":
    case "unknown":
    case "error":
      return "notice notice-error";
    default:
      return "notice notice-info";
  }
}

function getOrCreateAudioContext(contextRef: {
  current: AudioContext | null;
}): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioContextClass =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioContextClass) return null;

  let context = contextRef.current;
  if (!context || context.state === "closed") {
    context = new AudioContextClass();
    contextRef.current = context;
  }

  if (context.state === "suspended" && typeof context.resume === "function") {
    const resumed = context.resume();
    if (resumed && typeof resumed.catch === "function") {
      void resumed.catch(() => {});
    }
  }

  return context;
}

export function unlockAudioPlayback(contextRef: {
  current: AudioContext | null;
}): void {
  try {
    getOrCreateAudioContext(contextRef);
  } catch {
    // Graceful fallback when AudioContext is blocked by browser autoplay policy
  }
}

export function cancelVoiceAnnouncement(): void {
  try {
    if (
      typeof window !== "undefined" &&
      "speechSynthesis" in window &&
      typeof window.speechSynthesis?.cancel === "function"
    ) {
      window.speechSynthesis.cancel();
    }
  } catch {
    // Graceful fallback if speech synthesis is unavailable
  }
}

function scheduleTonePulse(
  context: AudioContext,
  frequency: number,
  startOffsetSec: number,
  durationSec: number,
  gainValue: number,
) {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.connect(gain);
  gain.connect(context.destination);

  oscillator.frequency.value = frequency;
  gain.gain.value = gainValue;

  const startAt = context.currentTime + startOffsetSec;
  oscillator.start(startAt);
  oscillator.stop(startAt + durationSec);
  oscillator.onended = () => {
    oscillator.disconnect();
    gain.disconnect();
  };
}

function playToneCue(
  kind: ScanResultType,
  contextRef: { current: AudioContext | null },
): void {
  try {
    const context = getOrCreateAudioContext(contextRef);
    if (!context) return;

    if (kind === "accepted") {
      // Short crisp confirmation beep
      scheduleTonePulse(context, 880, 0, 0.12, 0.08);
    } else if (kind === "duplicate") {
      // Distinct warning two-pulse tone for duplicate parcel
      scheduleTonePulse(context, 520, 0, 0.09, 0.09);
      scheduleTonePulse(context, 390, 0.12, 0.11, 0.09);
    } else {
      // Distinct low descending warning tone for invalid/unknown parcel
      scheduleTonePulse(context, 260, 0, 0.09, 0.1);
      scheduleTonePulse(context, 200, 0.11, 0.09, 0.1);
      scheduleTonePulse(context, 150, 0.22, 0.13, 0.1);
    }
  } catch {
    // Visual alerts & speech fallback continue unaffected if AudioContext fails
  }
}

function speakScanResult(
  kind: ScanResultType,
  options?: PlayScanAudioOptions,
): void {
  try {
    if (
      typeof window === "undefined" ||
      !("speechSynthesis" in window) ||
      typeof window.speechSynthesis?.speak !== "function" ||
      typeof SpeechSynthesisUtterance === "undefined"
    ) {
      return;
    }

    const dedupeState = options?.dedupeState ?? defaultSpeechDedupeState;
    const eventId = options?.eventId;
    const nowMs = options?.nowMs ?? Date.now();
    const phrase = getVoicePhraseForResult(kind);

    if (
      eventId &&
      dedupeState.lastEventId === eventId &&
      dedupeState.lastKind === kind
    ) {
      return;
    }

    if (
      dedupeState.lastPhrase === phrase &&
      typeof dedupeState.lastSpokenAtMs === "number" &&
      nowMs - dedupeState.lastSpokenAtMs < 350 &&
      window.speechSynthesis.speaking
    ) {
      return;
    }

    if (typeof window.speechSynthesis.cancel === "function") {
      window.speechSynthesis.cancel();
    }

    const utterance = new SpeechSynthesisUtterance(phrase);
    utterance.rate = 1.08;
    utterance.onerror = () => {};

    dedupeState.lastEventId = eventId;
    dedupeState.lastKind = kind;
    dedupeState.lastPhrase = phrase;
    dedupeState.lastSpokenAtMs = nowMs;

    window.speechSynthesis.speak(utterance);
  } catch {
    // Graceful fallback if speech synthesis is blocked or unsupported
  }
}

export function playScanAudioCue(
  kind: ScanResultType,
  contextRef: { current: AudioContext | null },
  speakCue = false,
  options?: PlayScanAudioOptions,
): void {
  const dedupeState = options?.dedupeState ?? defaultSpeechDedupeState;
  const eventId = options?.eventId;

  if (
    eventId &&
    dedupeState.lastEventId === eventId &&
    dedupeState.lastKind === kind
  ) {
    return;
  }

  playToneCue(kind, contextRef);

  if (speakCue) {
    speakScanResult(kind, options);
  } else if (eventId) {
    dedupeState.lastEventId = eventId;
    dedupeState.lastKind = kind;
  }
}

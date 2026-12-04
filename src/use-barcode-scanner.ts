"use client";

import { useEffect, useRef } from "react";

const DIGIT_CODES: Record<string, string> = {
  Digit0: "0",
  Digit1: "1",
  Digit2: "2",
  Digit3: "3",
  Digit4: "4",
  Digit5: "5",
  Digit6: "6",
  Digit7: "7",
  Digit8: "8",
  Digit9: "9",
  Numpad0: "0",
  Numpad1: "1",
  Numpad2: "2",
  Numpad3: "3",
  Numpad4: "4",
  Numpad5: "5",
  Numpad6: "6",
  Numpad7: "7",
  Numpad8: "8",
  Numpad9: "9",
};

const LETTER_CODES: Record<string, string> = Object.fromEntries(
  "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((letter) => [
    `Key${letter}`,
    letter,
  ]),
);

const MODIFIER_KEYS = new Set([
  "Shift",
  "Control",
  "Alt",
  "AltGraph",
  "Meta",
  "CapsLock",
]);

export type UseBarcodeScannerOptions = {
  enabled: boolean;
  onScan: (code: string) => void;
  maxIntervalMs?: number;
  minLength?: number;
  idleFlushMs?: number;
};

export function useBarcodeScanner({
  enabled,
  onScan,
  maxIntervalMs = 100,
  minLength = 5,
  idleFlushMs = 50,
}: UseBarcodeScannerOptions): void {
  const bufferRef = useRef("");
  const lastKeyTimeRef = useRef(0);
  const textChannelRef = useRef(false);

  useEffect(() => {
    bufferRef.current = "";
    lastKeyTimeRef.current = 0;
    textChannelRef.current = false;

    if (!enabled) {
      return;
    }

    let idleTimer: ReturnType<typeof setTimeout> | undefined;

    function cancelIdleFlush() {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }

    function scheduleIdleFlush() {
      cancelIdleFlush();

      idleTimer = setTimeout(() => {
        const code = bufferRef.current.trim().toUpperCase();
        bufferRef.current = "";

        if (code.length >= minLength) {
          onScan(code);
        }
      }, idleFlushMs);
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (MODIFIER_KEYS.has(e.key)) {
        return;
      }

      const now = Date.now();
      const elapsed = now - lastKeyTimeRef.current;
      lastKeyTimeRef.current = now;

      cancelIdleFlush();

      if (e.key === "Enter") {
        const code = bufferRef.current.trim().toUpperCase();
        bufferRef.current = "";

        if (code.length >= minLength && elapsed <= maxIntervalMs) {
          e.preventDefault();
          onScan(code);
        }

        textChannelRef.current = false;
        return;
      }

      if (e.key === "Unidentified") {
        textChannelRef.current = true;

        if (elapsed > maxIntervalMs) {
          bufferRef.current = "";
        }

        return;
      }

      textChannelRef.current = false;

      const digit = DIGIT_CODES[e.code];

      const letter = /^[a-z]$/i.test(e.key)
        ? e.key.toUpperCase()
        : LETTER_CODES[e.code];

      const character = digit ?? letter;

      if (!character) {
        bufferRef.current = "";
        return;
      }

      bufferRef.current =
        elapsed <= maxIntervalMs
          ? bufferRef.current + character
          : character;

      if (bufferRef.current.length >= minLength) {
        scheduleIdleFlush();
      }
    }

    function handleInput(e: Event) {
      const data = (e as InputEvent).data;

      if (!textChannelRef.current || !data || !/^[a-z0-9]+$/i.test(data)) {
        return;
      }

      bufferRef.current += data.toUpperCase();

      if (bufferRef.current.length >= minLength) {
        scheduleIdleFlush();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("input", handleInput);

    return () => {
      cancelIdleFlush();
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("input", handleInput);
    };
  }, [enabled, onScan, maxIntervalMs, minLength, idleFlushMs]);
}

import { useEffect, useState } from "react";

export interface LiveClockLike {
  timeRemaining?: string;
  secondsRemaining?: number;
  running?: boolean;
  inIntermission?: boolean;
}

function parseClockSeconds(clock?: LiveClockLike | null): number | null {
  if (!clock) return null;
  if (typeof clock.secondsRemaining === "number" && !Number.isNaN(clock.secondsRemaining)) {
    return Math.max(0, Math.floor(clock.secondsRemaining));
  }
  if (clock.timeRemaining && clock.timeRemaining.includes(":")) {
    const [mStr, sStr] = clock.timeRemaining.split(":");
    const mins = parseInt(mStr, 10);
    const secs = parseInt(sStr, 10);
    if (!Number.isNaN(mins) && !Number.isNaN(secs)) {
      return Math.max(0, mins * 60 + secs);
    }
  }
  return null;
}

function formatClockSeconds(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/**
 * Smoothly ticks the NHL game clock down locally every 1 second while the
 * official clock is running, and re-anchors immediately whenever fresh server
 * data arrives over WebSocket or HTTP.
 */
export function useInterpolatedClock(
  clock?: LiveClockLike | null,
  gameState?: string
): LiveClockLike | null | undefined {
  const stateUpper = (gameState || "").toUpperCase();
  const isLive = stateUpper === "LIVE" || stateUpper === "CRIT";
  const serverSecs = parseClockSeconds(clock);
  const shouldTick = Boolean(
    isLive &&
      clock &&
      clock.running &&
      !clock.inIntermission &&
      serverSecs !== null &&
      serverSecs > 0
  );

  const [displaySecs, setDisplaySecs] = useState<number | null>(serverSecs);

  // Re-anchor whenever the server sends a new clock value or running state
  useEffect(() => {
    setDisplaySecs(serverSecs);
  }, [serverSecs, clock?.timeRemaining, clock?.running, clock?.inIntermission]);

  // Tick down 1s locally while live and running
  useEffect(() => {
    if (!shouldTick) return;
    const timer = setInterval(() => {
      setDisplaySecs((prev) => {
        if (prev === null || prev <= 0) return prev;
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [shouldTick]);

  if (!clock) return clock;
  if (!isLive || displaySecs === null || clock.inIntermission) {
    return clock;
  }

  return {
    ...clock,
    secondsRemaining: displaySecs,
    timeRemaining: formatClockSeconds(displaySecs),
  };
}

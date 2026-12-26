/** Personal choices for the Now view. Kept in this browser: they change what is shown, not what the hub does. */
import * as React from "react"

export type Alerts = { quietMin: number; lowPercent: number; /** The crew in the band moves. */ lively: boolean }

export const QUIET_RANGE = [3, 30] as const
export const LOW_RANGE = [0, 80] as const
const DEFAULTS: Alerts = { quietMin: 10, lowPercent: 20, lively: true }
const KEY = "agent-hub:alerts"

const listeners = new Set<() => void>()
let current: Alerts | null = null

const within = (v: unknown, [lo, hi]: readonly [number, number], fallback: number) =>
  typeof v === "number" && v >= lo && v <= hi ? Math.round(v) : fallback

function read(): Alerts {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Partial<Alerts>
    return {
      quietMin: within(saved.quietMin, QUIET_RANGE, DEFAULTS.quietMin),
      lowPercent: within(saved.lowPercent, LOW_RANGE, DEFAULTS.lowPercent),
      lively: saved.lively !== false,
    }
  } catch {
    return DEFAULTS
  }
}

const snapshot = () => (current ??= read())

export function setAlerts(patch: Partial<Alerts>) {
  current = { ...snapshot(), ...patch }
  try {
    window.localStorage.setItem(KEY, JSON.stringify(current))
  } catch {
    // Storage blocked: the choice lasts until the page closes.
  }
  listeners.forEach((l) => l())
}

export function useAlerts(): Alerts {
  return React.useSyncExternalStore((l) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }, snapshot)
}

/** Personal thresholds for the Now view. Kept in this browser: they change what is highlighted, not what the hub does. */
import * as React from "react"

export type Alerts = { quietMin: number; lowPercent: number }

export const QUIET_CHOICES = [5, 10, 15, 30]
export const LOW_CHOICES = [10, 20, 30, 50]
const DEFAULTS: Alerts = { quietMin: 10, lowPercent: 20 }
const KEY = "agent-hub:alerts"

const listeners = new Set<() => void>()
let current: Alerts | null = null

function read(): Alerts {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Partial<Alerts>
    return {
      quietMin: QUIET_CHOICES.includes(saved.quietMin as number) ? (saved.quietMin as number) : DEFAULTS.quietMin,
      lowPercent: LOW_CHOICES.includes(saved.lowPercent as number) ? (saved.lowPercent as number) : DEFAULTS.lowPercent,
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

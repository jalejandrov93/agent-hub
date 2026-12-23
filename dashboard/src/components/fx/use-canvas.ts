import * as React from "react"
import { animate, type Draw } from "./loop"

/** Runs `make(data)` on the canvas for as long as it is mounted; `data` always holds the latest render's values. */
export function useCanvas<T>(value: T, make: (data: { current: T }) => Draw): React.RefObject<HTMLCanvasElement | null> {
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const data = React.useRef(value)
  const wake = React.useRef<() => void>(() => {})
  React.useEffect(() => {
    if (!canvas.current || typeof ResizeObserver === "undefined") return
    const loop = animate(canvas.current, make(data))
    wake.current = loop.wake
    return loop.stop
  }, [make])
  React.useEffect(() => {
    data.current = value
    wake.current()
  })
  return canvas
}

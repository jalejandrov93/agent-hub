import * as React from "react"

/** The key of the logo, above the open tab. It rolls to the next one. */
export function TabMark({ index }: { index: number }) {
  const mark = React.useRef<HTMLSpanElement>(null)
  React.useLayoutEffect(() => {
    const el = mark.current
    const tab = el?.parentElement?.querySelectorAll<HTMLElement>("a")[index]
    if (!el || !tab) return
    const place = () => {
      el.style.transform = `translateX(${tab.offsetLeft + tab.offsetWidth / 2}px) rotate(${index * 90}deg)`
    }
    place()
    if (typeof ResizeObserver === "undefined") return
    const sizes = new ResizeObserver(place)
    sizes.observe(tab)
    return () => sizes.disconnect()
  }, [index])
  return <span ref={mark} className="tabmark" aria-hidden="true" />
}

/** Small pieces the Setup pages share. */
import * as React from "react"
import { ChevronDown } from "lucide-react"
import { Toaster, toast } from "@/components/ui/toast"

export function Page({ children }: { children: React.ReactNode }) {
  return (
    <div className="pages enter">
      {children}
      <Toaster />
    </div>
  )
}

export function Head({ title, id, children }: { title: string; id: string; children?: React.ReactNode }) {
  return (
    <div className="head">
      <h2 id={id}>{title}</h2>
      {children}
    </div>
  )
}

export function Switch({ on, label, disabled, onChange }: { on: boolean; label: string; disabled?: boolean; onChange: (on: boolean, el: HTMLElement) => void }) {
  return (
    <button type="button" role="switch" className="sw" aria-checked={on} aria-label={label} disabled={disabled} onClick={(e) => onChange(!on, e.currentTarget)} />
  )
}

export function Segments<T extends string>({ label, value, options, disabled, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; disabled?: boolean; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={id} type="button" aria-pressed={id === value} disabled={disabled} onClick={() => onChange(id)}>
          {text}
        </button>
      ))}
    </div>
  )
}

export function Meter({ label, value, share, low }: { label: string; value: string; share: number; low?: boolean }) {
  return (
    <div className={low ? "wn low" : "wn"}>
      <small>
        {label}
        <b>{value}</b>
      </small>
      <div className="bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} aria-valuetext={value}>
        <i style={{ width: `${Math.min(100, share * 100)}%` }} />
      </div>
    </div>
  )
}

/** A closed drawer: its content is only built once it has been opened. */
export function Fold({ title, note, children }: { title: string; note?: React.ReactNode; children: React.ReactNode }) {
  const [opened, setOpened] = React.useState(false)
  return (
    <details onToggle={(e) => e.currentTarget.open && setOpened(true)}>
      <summary>
        {title}
        <span>{note}</span>
        <ChevronDown aria-hidden="true" />
      </summary>
      {opened ? <div className="inside">{children}</div> : null}
    </details>
  )
}

export const failed = (title: string) => (error: Error) => void toast.add({ title, description: error.message, type: "error" })

export function done(title: string, undo?: () => void) {
  toast.add({ title, type: "success", actionProps: undo ? { children: "Undo", onClick: undo } : undefined })
}

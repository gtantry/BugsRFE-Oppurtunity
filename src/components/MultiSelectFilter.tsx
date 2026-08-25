import { useEffect, useMemo, useRef, useState } from 'react'

type Props = {
  label: string
  options: string[]
  selected: string[]
  onChange: (next: string[]) => void
  disabled?: boolean
}

export function MultiSelectFilter({ label, options, selected, onChange, disabled }: Props) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function onDocClick(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [])

  const summary = useMemo(() => {
    if (selected.length === 0 || selected.length === options.length) return 'All'
    if (selected.length <= 2) return selected.join(', ')
    return `${selected.length} selected`
  }, [selected, options])

  function toggle(value: string) {
    if (selected.includes(value)) {
      onChange(selected.filter((v) => v !== value))
    } else {
      onChange([...selected, value])
    }
  }

  function selectAll() {
    onChange([...options])
  }

  function clearAll() {
    onChange([])
  }

  return (
    <div className={`multi-filter ${open ? 'open' : ''}`} ref={rootRef}>
      <span className="multi-filter-label">{label}</span>
      <button
        type="button"
        className="multi-filter-trigger"
        onClick={() => setOpen((v) => !v)}
        disabled={disabled || options.length === 0}
        title={selected.join(', ') || 'All'}
      >
        <span className="multi-filter-value">{summary}</span>
        <span aria-hidden>▾</span>
      </button>
      {open && (
        <div className="multi-filter-menu">
          <div className="multi-filter-actions">
            <button type="button" onClick={selectAll}>
              All
            </button>
            <button type="button" onClick={clearAll}>
              Clear
            </button>
          </div>
          <div className="multi-filter-options">
            {options.map((option) => (
              <label key={option} className="multi-filter-option">
                <input
                  type="checkbox"
                  checked={selected.includes(option)}
                  onChange={() => toggle(option)}
                />
                <span title={option}>{option}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

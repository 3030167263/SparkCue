import { Check, ChevronDown } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export type GlassSelectOption<T extends string> = {
  value: T
  label: string
  disabled?: boolean
}

export type GlassSelectProps<T extends string> = {
  label: string
  ariaLabel: string
  value: T
  options: GlassSelectOption<T>[]
  onChange(value: T): void
  className?: string
  title?: string
}

type PopoverPosition = {
  top: number
  left: number
  width: number
  maxHeight?: number
}

const CLOSE_DURATION_MS = 120

export function GlassSelect<T extends string>({
  label,
  ariaLabel,
  value,
  options,
  onChange,
  className = '',
  title
}: GlassSelectProps<T>): JSX.Element {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const closeTimerRef = useRef<number | undefined>(undefined)
  const listboxId = useId()
  const [open, setOpen] = useState(false)
  const [rendered, setRendered] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [position, setPosition] = useState<PopoverPosition>({ top: 0, left: 0, width: 220 })

  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value))
  const selected = options[selectedIndex] ?? options[0]
  const optionId = (index: number): string => `${listboxId}-option-${index}`

  const syncPosition = (): void => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const minimumWidth = className.includes('toolbar-select') ? 260 : rect.width
    const width = Math.min(Math.max(rect.width, minimumWidth), window.innerWidth - 24)
    const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12)
    const below = Math.max(0, window.innerHeight - rect.bottom - 20)
    const above = Math.max(0, rect.top - 20)
    const preferred = Math.min(340, options.length * 46 + 18)
    const flip = below < preferred && above > below
    const maxHeight = Math.max(48, Math.min(preferred, flip ? above : below))
    setPosition({ top: flip ? Math.max(12, rect.top - maxHeight - 8) : Math.min(rect.bottom + 8, window.innerHeight - maxHeight - 12), left, width, maxHeight })
  }

  const close = (): void => setOpen(false)

  const openMenu = (direction: 1 | -1 = 1): void => {
    const nextIndex = direction === 1
      ? selectedIndex
      : Math.max(0, options.length - 1)
    setActiveIndex(nextIndex)
    setRendered(true)
    setOpen(true)
  }

  useLayoutEffect(() => {
    if (!rendered) return
    syncPosition()
  }, [rendered])

  useEffect(() => {
    window.clearTimeout(closeTimerRef.current)
    if (open) {
      setRendered(true)
      return
    }
    if (!rendered) return
    closeTimerRef.current = window.setTimeout(() => setRendered(false), CLOSE_DURATION_MS)
    return () => window.clearTimeout(closeTimerRef.current)
  }, [open, rendered])

  useEffect(() => {
    if (!rendered) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return
      close()
    }
    const onWindowChange = (): void => syncPosition()
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('resize', onWindowChange)
    window.addEventListener('scroll', onWindowChange, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('resize', onWindowChange)
      window.removeEventListener('scroll', onWindowChange, true)
    }
  }, [rendered])

  useEffect(() => () => window.clearTimeout(closeTimerRef.current), [])

  useEffect(() => {
    if (open) document.getElementById(optionId(activeIndex))?.scrollIntoView({ block: 'nearest' })
  }, [open, activeIndex])

  const enabledIndexes = useMemo(
    () => options.flatMap((option, index) => option.disabled ? [] : [index]),
    [options]
  )

  const moveActive = (direction: 1 | -1): void => {
    if (!enabledIndexes.length) return
    const currentPosition = enabledIndexes.indexOf(activeIndex)
    const fallbackPosition = enabledIndexes.indexOf(selectedIndex)
    const from = currentPosition >= 0 ? currentPosition : Math.max(0, fallbackPosition)
    const next = (from + direction + enabledIndexes.length) % enabledIndexes.length
    setActiveIndex(enabledIndexes[next])
  }

  const choose = (index: number): void => {
    const option = options[index]
    if (!option || option.disabled) return
    onChange(option.value)
    setActiveIndex(index)
    close()
    triggerRef.current?.focus()
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) openMenu(event.key === 'ArrowDown' ? 1 : -1)
      else moveActive(event.key === 'ArrowDown' ? 1 : -1)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (!open) openMenu()
      else choose(activeIndex)
      return
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      close()
    }
  }

  return <>
    <button
      ref={triggerRef}
      type="button"
      className={`${className} glass-select-trigger ${open ? 'is-open' : ''}`.trim()}
      title={title}
      aria-label={ariaLabel}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={listboxId}
      aria-activedescendant={open ? optionId(activeIndex) : undefined}
      data-value={value}
      onClick={() => open ? close() : openMenu()}
      onKeyDown={handleKeyDown}
    >
      <span className="glass-select-label">{label}</span>
      <strong className="glass-select-value">{selected?.label ?? ''}</strong>
      <ChevronDown className="glass-select-chevron" size={14} aria-hidden="true" />
    </button>
    {rendered && createPortal(
      <div
        ref={popoverRef}
        id={listboxId}
        className={`glass-select-popover ${open ? 'is-open' : 'is-closing'}`}
        role="listbox"
        aria-label={ariaLabel}
        style={{ top: position.top, left: position.left, width: position.width, maxHeight: position.maxHeight }}
      >
        {options.map((option, index) => (
          <button
            id={optionId(index)}
            key={option.value}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={option.value === value}
            disabled={option.disabled}
            className={`glass-select-option ${index === activeIndex ? 'is-active' : ''} ${option.value === value ? 'is-selected' : ''}`}
            onMouseEnter={() => !option.disabled && setActiveIndex(index)}
            onClick={() => choose(index)}
          >
            <span>{option.label}</span>
            {option.value === value && <Check size={15} strokeWidth={2.2} aria-hidden="true" />}
          </button>
        ))}
      </div>,
      globalThis.document.body
    )}
  </>
}

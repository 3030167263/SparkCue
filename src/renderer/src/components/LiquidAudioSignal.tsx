import { useEffect, useRef } from 'react'

export interface LiquidAudioSignalProps {
  mode: string
  level: number
  spectrum: number[]
  className?: string
  label?: string
}

const clamp = (value: number, min = 0, max = 1): number => Math.min(max, Math.max(min, value))

function valueAt(values: number[], position: number): number {
  if (!values.length) return 0
  const index = clamp(Math.round(position * (values.length - 1)), 0, values.length - 1)
  return values[index] ?? 0
}

export function LiquidAudioSignal({
  mode,
  level,
  spectrum,
  className = '',
  label = '面试官声音液态信号'
}: LiquidAudioSignalProps): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const frameRef = useRef({ level, spectrum, mode })

  useEffect(() => {
    frameRef.current = { level, spectrum, mode }
  }, [level, spectrum, mode])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const context = canvas.getContext('2d')
    if (!context) return

    let frameId = 0
    let lastWidth = 0
    let lastHeight = 0
    let pixelRatio = 1
    let phase = 0

    const resize = (): void => {
      const box = canvas.getBoundingClientRect()
      pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
      const width = Math.max(1, Math.round(box.width * pixelRatio))
      const height = Math.max(1, Math.round(box.height * pixelRatio))
      if (width === lastWidth && height === lastHeight) return
      lastWidth = width
      lastHeight = height
      canvas.width = width
      canvas.height = height
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
    }

    const paint = (): void => {
      resize()
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      if (!width || !height) {
        frameId = window.requestAnimationFrame(paint)
        return
      }

      const signal = frameRef.current
      const paused = signal.mode === 'paused' || signal.mode === 'ready'
      const energy = paused ? 0.08 : clamp(.16 + signal.level * .84)
      phase += paused ? .007 : .024 + energy * .03
      context.clearRect(0, 0, width, height)
      context.globalCompositeOperation = 'lighter'

      const drawLayer = (hue: number, offset: number, depth: number, thickness: number): void => {
        const gradient = context.createLinearGradient(0, 0, width, 0)
        gradient.addColorStop(0, `hsla(${hue - 18}, 96%, 70%, 0)`)
        gradient.addColorStop(.14, `hsla(${hue}, 96%, 69%, ${.2 + energy * .26})`)
        gradient.addColorStop(.5, `hsla(${hue + 12}, 100%, 76%, ${.44 + energy * .36})`)
        gradient.addColorStop(.84, `hsla(${hue + 34}, 96%, 68%, ${.22 + energy * .28})`)
        gradient.addColorStop(1, `hsla(${hue + 52}, 96%, 68%, 0)`)
        context.beginPath()
        for (let step = 0; step <= 96; step += 1) {
          const ratio = step / 96
          const band = valueAt(signal.spectrum, ratio)
          const harmonic = Math.sin(ratio * Math.PI * (2.15 + depth) + phase + offset)
          const ripple = Math.sin(ratio * Math.PI * (7.4 + depth * 1.7) - phase * 1.45 + offset)
          const amplitude = (2.2 + energy * height * .27 + band * height * .23) * depth
          const y = height / 2 + harmonic * amplitude + ripple * (1 + band * 3.4)
          const x = ratio * width
          if (step === 0) context.moveTo(x, y)
          else context.lineTo(x, y)
        }
        context.strokeStyle = gradient
        context.lineWidth = thickness
        context.shadowBlur = 10 + energy * 16
        context.shadowColor = `hsla(${hue + 6}, 100%, 72%, ${.38 + energy * .35})`
        context.stroke()
      }

      // Keep the live, audio-driven geometry, but align the signal with the
      // selected reference UI's single purple status language.
      drawLayer(254, 0, 1, 1.7)
      drawLayer(262, 1.9, .74, 1.35)
      drawLayer(270, 3.9, .48, 1.05)
      context.globalCompositeOperation = 'source-over'
      context.shadowBlur = 0
      frameId = window.requestAnimationFrame(paint)
    }

    paint()
    return () => window.cancelAnimationFrame(frameId)
  }, [])

  return <canvas ref={canvasRef} className={`liquid-audio-signal ${className}`} data-live-wave="true" data-signal-mode={mode} role="img" aria-label={label} />
}

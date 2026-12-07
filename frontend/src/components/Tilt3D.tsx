import { useRef, useState, type ReactNode, type MouseEvent } from 'react'

interface Tilt3DProps {
  children: ReactNode
  className?: string
  intensity?: number
  glare?: boolean
  staggerMs?: number
}

/**
 * Interactive pointer-tracking 3D perspective card with holographic HUD corners and glare.
 */
export function Tilt3D({
  children,
  className = '',
  intensity = 8,
  glare = true,
  staggerMs = 0,
}: Tilt3DProps) {
  const cardRef = useRef<HTMLDivElement | null>(null)
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 50, active: false })

  const handleMove = (e: MouseEvent<HTMLDivElement>) => {
    const el = cardRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const px = (e.clientX - rect.left) / rect.width
    const py = (e.clientY - rect.top) / rect.height
    const ry = (px - 0.5) * (intensity * 2)
    const rx = -(py - 0.5) * (intensity * 2)
    setTilt({ rx, ry, gx: px * 100, gy: py * 100, active: true })
  }

  const handleLeave = () => {
    setTilt((prev) => ({ ...prev, rx: 0, ry: 0, active: false }))
  }

  return (
    <div
      className="perspective-1200 animate-card-3d"
      style={staggerMs ? { animationDelay: `${staggerMs}ms` } : undefined}
    >
      <div
        ref={cardRef}
        onMouseMove={handleMove}
        onMouseLeave={handleLeave}
        className={`hud-corners relative transition-transform duration-300 ease-out will-change-transform ${className}`}
        style={{
          transformStyle: 'preserve-3d',
          transform: tilt.active
            ? `rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg) translateZ(12px)`
            : 'rotateX(0deg) rotateY(0deg) translateZ(0px)',
        }}
      >
        {glare && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[inherit] transition-opacity duration-300"
            style={{
              opacity: tilt.active ? 1 : 0,
              background: `radial-gradient(380px circle at ${tilt.gx}% ${tilt.gy}%, rgba(56, 189, 248, 0.2), rgba(168, 85, 247, 0.12) 42%, transparent 74%)`,
            }}
          />
        )}
        <div style={{ transform: tilt.active ? 'translateZ(10px)' : 'none', transition: 'transform 0.25s ease' }}>
          {children}
        </div>
      </div>
    </div>
  )
}

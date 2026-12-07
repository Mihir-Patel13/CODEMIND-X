import { useEffect, useRef } from 'react'
import type { ThemeMode } from '../types/theme'

interface HoloField3DProps {
  theme: ThemeMode
}

interface Star3D {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  toneIdx: number
}

const PHI = (1 + Math.sqrt(5)) / 2
const RAW_VERTS: [number, number, number][] = [
  [-1, PHI, 0],
  [1, PHI, 0],
  [-1, -PHI, 0],
  [1, -PHI, 0],
  [0, -1, PHI],
  [0, 1, PHI],
  [0, -1, -PHI],
  [0, 1, -PHI],
  [PHI, 0, -1],
  [PHI, 0, 1],
  [-PHI, 0, -1],
  [-PHI, 0, 1],
]

const ICO_VERTS = RAW_VERTS.map(([x, y, z]) => {
  const len = Math.hypot(x, y, z)
  return [x / len, y / len, z / len] as [number, number, number]
})

const ICO_EDGES: [number, number][] = []
for (let i = 0; i < ICO_VERTS.length; i++) {
  for (let j = i + 1; j < ICO_VERTS.length; j++) {
    const d = Math.hypot(
      ICO_VERTS[i][0] - ICO_VERTS[j][0],
      ICO_VERTS[i][1] - ICO_VERTS[j][1],
      ICO_VERTS[i][2] - ICO_VERTS[j][2],
    )
    if (d < 1.15) ICO_EDGES.push([i, j])
  }
}

function rotatePoint(
  p: [number, number, number],
  ax: number,
  ay: number,
  az: number,
): [number, number, number] {
  const [x0, y0, z0] = p
  const cy = Math.cos(ay)
  const sy = Math.sin(ay)
  const x1 = x0 * cy - z0 * sy
  const z1 = x0 * sy + z0 * cy

  const cx = Math.cos(ax)
  const sx = Math.sin(ax)
  const y2 = y0 * cx - z1 * sx
  const z2 = y0 * sx + z1 * cx

  const cz = Math.cos(az)
  const sz = Math.sin(az)
  return [x1 * cz - y2 * sz, x1 * sz + y2 * cz, z2]
}

/**
 * Full-viewport 3D holographic particle & wireframe geodesic canvas themed in Black or Blue-Black.
 */
export function HoloField3D({ theme }: HoloField3DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const themeRef = useRef<ThemeMode>(theme)
  themeRef.current = theme

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let width = window.innerWidth
    let height = window.innerHeight
    let dpr = Math.min(window.devicePixelRatio || 1, 1.75)

    const resize = () => {
      width = window.innerWidth
      height = window.innerHeight
      dpr = Math.min(window.devicePixelRatio || 1, 1.75)
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()

    const stars: Star3D[] = Array.from({ length: 58 }, (_, idx) => ({
      x: (Math.random() - 0.5) * 1400,
      y: (Math.random() - 0.5) * 900,
      z: Math.random() * 900 + 80,
      vx: (Math.random() - 0.5) * 0.35,
      vy: (Math.random() - 0.5) * 0.28,
      vz: -(0.5 + Math.random() * 0.9),
      toneIdx: idx % 3,
    }))

    let targetMx = 0
    let targetMy = 0
    let mx = 0
    let my = 0

    const onMove = (e: MouseEvent) => {
      targetMx = (e.clientX / Math.max(1, width) - 0.5) * 2
      targetMy = (e.clientY / Math.max(1, height) - 0.5) * 2
    }

    window.addEventListener('resize', resize)
    window.addEventListener('mousemove', onMove, { passive: true })

    let rafId = 0
    let t = 0

    const renderFrame = () => {
      if (document.hidden) {
        rafId = requestAnimationFrame(renderFrame)
        return
      }
      t += 0.008
      mx += (targetMx - mx) * 0.05
      my += (targetMy - my) * 0.05

      const isBlue = themeRef.current === 'blue-black'
      const starPalette = isBlue
        ? ['56, 189, 248', '37, 99, 235', '125, 211, 252']
        : ['244, 244, 245', '161, 161, 170', '113, 113, 122']
      const linkRgb = isBlue ? '56, 189, 248' : '212, 212, 216'
      const wireEdgeRgb = isBlue ? '37, 99, 235' : '161, 161, 170'
      const wireNodeRgb = isBlue ? '56, 189, 248' : '244, 244, 245'

      ctx.clearRect(0, 0, width, height)

      const fov = 520
      const cx = width * 0.5 + mx * 36
      const cy = height * 0.45 + my * 26
      const projected: { sx: number; sy: number; z: number; alpha: number }[] = []

      for (const s of stars) {
        if (!reducedMotion) {
          s.x += s.vx
          s.y += s.vy
          s.z += s.vz
          if (s.z < 50) {
            s.z = 950
            s.x = (Math.random() - 0.5) * 1400
            s.y = (Math.random() - 0.5) * 900
          }
        }
        const scale = fov / (fov + s.z)
        const sx = cx + s.x * scale
        const sy = cy + s.y * scale
        const alpha = Math.max(0.08, Math.min(0.75, 1 - s.z / 1000))
        projected.push({ sx, sy, z: s.z, alpha })

        if (sx >= -20 && sx <= width + 20 && sy >= -20 && sy <= height + 20) {
          ctx.fillStyle = `rgba(${starPalette[s.toneIdx]}, ${alpha})`
          ctx.beginPath()
          ctx.arc(sx, sy, Math.max(0.9, 2.5 * scale), 0, Math.PI * 2)
          ctx.fill()
        }
      }

      ctx.lineWidth = 0.7
      for (let i = 0; i < projected.length; i++) {
        for (let j = i + 1; j < projected.length; j++) {
          const a = projected[i]
          const b = projected[j]
          const dist = Math.hypot(a.sx - b.sx, a.sy - b.sy)
          if (dist < 135) {
            const lineAlpha = (1 - dist / 135) * 0.16 * Math.min(a.alpha, b.alpha)
            ctx.strokeStyle = `rgba(${linkRgb}, ${lineAlpha.toFixed(3)})`
            ctx.beginPath()
            ctx.moveTo(a.sx, a.sy)
            ctx.lineTo(b.sx, b.sy)
            ctx.stroke()
          }
        }
      }

      const icoRadius = Math.min(width, height) * 0.17
      const icoCx = width * 0.84 - mx * 28
      const icoCy = height * 0.28 - my * 22
      const rx = t * 0.75 + my * 0.35
      const ry = t * 1.05 + mx * 0.45
      const rz = t * 0.35

      const pVerts = ICO_VERTS.map((v) => {
        const [x, y, z] = rotatePoint(v, rx, ry, rz)
        const persp = 3.2 / (3.2 - z)
        return {
          x: icoCx + x * icoRadius * persp,
          y: icoCy + y * icoRadius * persp,
          z,
        }
      })

      for (const [a, b] of ICO_EDGES) {
        const va = pVerts[a]
        const vb = pVerts[b]
        const depthAlpha = Math.max(0.08, Math.min(0.36, (va.z + vb.z + 2.4) * 0.085))
        ctx.strokeStyle = `rgba(${wireEdgeRgb}, ${depthAlpha.toFixed(3)})`
        ctx.lineWidth = 1.15
        ctx.beginPath()
        ctx.moveTo(va.x, va.y)
        ctx.lineTo(vb.x, vb.y)
        ctx.stroke()
      }

      for (const pv of pVerts) {
        const vAlpha = Math.max(0.18, Math.min(0.7, (pv.z + 1.4) * 0.27))
        ctx.fillStyle = `rgba(${wireNodeRgb}, ${vAlpha.toFixed(3)})`
        ctx.beginPath()
        ctx.arc(pv.x, pv.y, pv.z > 0 ? 2.2 : 1.4, 0, Math.PI * 2)
        ctx.fill()
      }

      if (!reducedMotion) {
        rafId = requestAnimationFrame(renderFrame)
      }
    }

    renderFrame()
    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resize)
      window.removeEventListener('mousemove', onMove)
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 opacity-85"
    />
  )
}

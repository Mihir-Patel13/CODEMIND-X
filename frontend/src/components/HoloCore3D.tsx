import { useEffect, useRef } from 'react'
import type { ThemeMode } from '../types/theme'

interface HoloCore3DProps {
  size?: number
  theme?: ThemeMode
}

const CUBE_VERTS: [number, number, number][] = [
  [-1, -1, -1],
  [1, -1, -1],
  [1, 1, -1],
  [-1, 1, -1],
  [-1, -1, 1],
  [1, -1, 1],
  [1, 1, 1],
  [-1, 1, 1],
]

const CUBE_EDGES: [number, number][] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
  [4, 5],
  [5, 6],
  [6, 7],
  [7, 4],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
]

const OCTA_VERTS: [number, number, number][] = [
  [0, -1.25, 0],
  [0, 1.25, 0],
  [-1.25, 0, 0],
  [1.25, 0, 0],
  [0, 0, -1.25],
  [0, 0, 1.25],
]

const OCTA_EDGES: [number, number][] = [
  [0, 2],
  [0, 3],
  [0, 4],
  [0, 5],
  [1, 2],
  [1, 3],
  [1, 4],
  [1, 5],
  [2, 4],
  [4, 3],
  [3, 5],
  [5, 2],
]

function rot3d(p: [number, number, number], ax: number, ay: number): [number, number, number] {
  const [x0, y0, z0] = p
  const cy = Math.cos(ay)
  const sy = Math.sin(ay)
  const x1 = x0 * cy - z0 * sy
  const z1 = x0 * sy + z0 * cy
  const cx = Math.cos(ax)
  const sx = Math.sin(ax)
  return [x1, y0 * cx - z1 * sx, y0 * sx + z1 * cx]
}

/**
 * Dual-shell spinning 3D wireframe hypercube + inner octahedron core.
 */
export function HoloCore3D({ size = 108, theme = 'black' }: HoloCore3DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const themeRef = useRef<ThemeMode>(theme)
  themeRef.current = theme

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = size * dpr
    canvas.height = size * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    let angle = 0
    let rafId = 0

    const draw = () => {
      angle += 0.02
      ctx.clearRect(0, 0, size, size)
      const c = size / 2
      const outerR = size * 0.24
      const innerR = size * 0.19
      const isBlue = themeRef.current === 'blue-black'
      const outerRgb = isBlue ? '56, 189, 248' : '244, 244, 245'
      const innerRgb = isBlue ? '59, 130, 246' : '161, 161, 170'

      const project = (v: [number, number, number], radius: number, ax: number, ay: number) => {
        const [x, y, z] = rot3d(v, ax, ay)
        const p = 3.2 / (3.2 - z)
        return { x: c + x * radius * p, y: c + y * radius * p, z }
      }

      const pCube = CUBE_VERTS.map((v) => project(v, outerR, angle * 0.7, angle))
      ctx.lineWidth = 1.35
      for (const [a, b] of CUBE_EDGES) {
        const va = pCube[a]
        const vb = pCube[b]
        const alpha = Math.max(0.25, Math.min(0.95, (va.z + vb.z + 3) * 0.2))
        ctx.strokeStyle = `rgba(${outerRgb}, ${alpha.toFixed(2)})`
        ctx.beginPath()
        ctx.moveTo(va.x, va.y)
        ctx.lineTo(vb.x, vb.y)
        ctx.stroke()
      }

      const pOcta = OCTA_VERTS.map((v) => project(v, innerR, -angle * 1.1, -angle * 0.8))
      ctx.lineWidth = 1.15
      for (const [a, b] of OCTA_EDGES) {
        const va = pOcta[a]
        const vb = pOcta[b]
        const alpha = Math.max(0.3, Math.min(0.95, (va.z + vb.z + 3) * 0.24))
        ctx.strokeStyle = `rgba(${innerRgb}, ${alpha.toFixed(2)})`
        ctx.beginPath()
        ctx.moveTo(va.x, va.y)
        ctx.lineTo(vb.x, vb.y)
        ctx.stroke()
      }

      if (!reducedMotion) {
        rafId = requestAnimationFrame(draw)
      }
    }

    draw()
    return () => cancelAnimationFrame(rafId)
  }, [size])

  return (
    <canvas
      ref={canvasRef}
      style={{ width: size, height: size }}
      aria-hidden="true"
      className="pointer-events-none"
    />
  )
}

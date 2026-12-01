'use client'

import { useEffect, useRef, type CSSProperties } from 'react'
import { vertex, fragment } from './animatedBackgroundShader.glsl'

// AnimatedBackgroundShader's shader (same GLSL), drawn into a box instead of a fixed full-window
// layer: the canvas fills this component's own element and follows its layout size, so it works
// inside scaled or 3D-transformed parents (the radio hover card's background).
//
// `scale` is how much the parents enlarge it on screen (CSS transforms don't change its layout
// size): the canvas draws that many more pixels, times the screen's pixel ratio, so it stays
// sharp. `size` (a cell, in layout px) is scaled to match, so the squares keep their size.

/** Cap on drawn pixels per layout px, for cost. */
const MAX_PIXEL_RATIO = 3

export default function ShaderCanvas({
  size = 17,
  scale = 1,
  className,
  style,
}: {
  size?: number
  scale?: number
  className?: string
  style?: CSSProperties
}) {
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let destroyed = false
    let rafId: number | null = null
    let cleanup = () => {}

    import('ogl').then(({ Renderer, Program, Mesh, Triangle }) => {
      if (destroyed) return
      const ratio = Math.min(MAX_PIXEL_RATIO, scale * (window.devicePixelRatio || 1))
      const renderer = new Renderer({ dpr: ratio, alpha: false, antialias: false })
      const gl = renderer.gl
      const canvas = gl.canvas as HTMLCanvasElement
      Object.assign(canvas.style, { display: 'block', width: '100%', height: '100%' })
      container.appendChild(canvas)

      const program = new Program(gl, {
        vertex,
        fragment,
        uniforms: {
          uTime: { value: 0 },
          uResolution: { value: [1, 1] },
          uSize: { value: size * ratio },
        },
      })
      const mesh = new Mesh(gl, { geometry: new Triangle(gl), program })

      // Layout size (offsetWidth/Height), not the on-screen one, so the parents' transforms scale
      // the drawn cells along with everything else.
      const resize = () => {
        renderer.setSize(container.offsetWidth || 1, container.offsetHeight || 1)
        program.uniforms.uResolution.value = [gl.canvas.width, gl.canvas.height]
      }
      resize()
      const ro = new ResizeObserver(resize)
      ro.observe(container)

      const start = performance.now()
      const update = (t: number) => {
        program.uniforms.uTime.value = (t - start) / 1000
        renderer.render({ scene: mesh })
        rafId = requestAnimationFrame(update)
      }
      const onVisibilityChange = () => {
        if (document.hidden) {
          if (rafId) cancelAnimationFrame(rafId)
          rafId = null
        } else if (!rafId) {
          rafId = requestAnimationFrame(update)
        }
      }
      document.addEventListener('visibilitychange', onVisibilityChange)
      rafId = requestAnimationFrame(update)

      cleanup = () => {
        ro.disconnect()
        document.removeEventListener('visibilitychange', onVisibilityChange)
        canvas.remove()
        gl.getExtension('WEBGL_lose_context')?.loseContext()
      }
    })

    return () => {
      destroyed = true
      if (rafId) cancelAnimationFrame(rafId)
      cleanup()
    }
  }, [size, scale])

  return <div ref={containerRef} className={className} style={style} aria-hidden />
}

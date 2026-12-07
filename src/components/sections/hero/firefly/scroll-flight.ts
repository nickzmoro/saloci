import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { createVagaLumeSalociModel } from '@/components/sections/hero/firefly/createFireflyBlockout'
import { createFireflyFlight } from '@/components/sections/hero/firefly/flight-motion'
import { applyFireflyLook } from '@/components/sections/hero/firefly/firefly-look'

gsap.registerPlugin(ScrollTrigger)

function release(model: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const textures = new Set<THREE.Texture>()
  model.traverse(object => {
    if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) geometries.add(object.geometry)
    if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments || object instanceof THREE.Sprite) {
      for (const material of [object.material].flat()) materials.add(material)
    }
  })
  for (const material of materials) {
    for (const entry of Object.values(material)) if (entry instanceof THREE.Texture) textures.add(entry)
    material.dispose()
  }
  for (const geometry of geometries) geometry.dispose()
  for (const texture of textures) texture.dispose()
}

export function mountScrollFlight(viewport: HTMLElement) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
  renderer.toneMapping = THREE.ACESFilmicToneMapping

  const scene = new THREE.Scene()
  const pmrem = new THREE.PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const environment = pmrem.fromScene(room, 0.04)
  scene.environment = environment.texture
  scene.environmentIntensity = 0.32
  room.dispose()
  pmrem.dispose()

  const model = createVagaLumeSalociModel({ geometryOnly: true, castShadow: false, receiveShadow: false })
  const originalMaterials = new Set<THREE.Material>()
  model.traverse(object => {
    if (object instanceof THREE.Mesh) for (const material of [object.material].flat()) originalMaterials.add(material)
  })
  applyFireflyLook(model)
  for (const material of originalMaterials) material.dispose()

  const flight = createFireflyFlight(model)
  const carrier = new THREE.Group()
  carrier.add(model)
  scene.add(carrier, new THREE.HemisphereLight('#a0ade8', '#321f1c', 0.66))
  for (const [color, intensity, x, y, z] of [
    ['#ffe4c3', 3.3, -3, 4, 5], ['#a6b5ff', 0.8, 4, 1, 4], ['#ff9c35', 5.5, 1, 2, -4],
  ] as const) {
    const light = new THREE.DirectionalLight(color, intensity)
    light.position.set(x, y, z)
    scene.add(light)
  }

  const camera = new THREE.OrthographicCamera(-3, 3, 2.7, -2.7, 0.1, 30)
  camera.position.set(0, 0, 9)
  const canvas = renderer.domElement
  const hero = document.querySelector<HTMLElement>('[data-hero-track]')
  let raf = 0
  let disposed = false
  const state = { progress: 0 }
  const bounds = new THREE.Box3()
  const padding = 0.23

  function fitToFrame(bottom: number, top: number) {
    const left = camera.left + padding
    const right = camera.right - padding
    bounds.setFromObject(carrier)
    const width = bounds.max.x - bounds.min.x
    const height = bounds.max.y - bounds.min.y
    const scale = Math.min(1, (right - left) / width, (top - bottom) / height)

    if (scale < 1) {
      carrier.scale.multiplyScalar(scale)
      bounds.setFromObject(carrier)
    }

    carrier.position.x += THREE.MathUtils.clamp(0, left - bounds.min.x, right - bounds.max.x)
    carrier.position.y += THREE.MathUtils.clamp(0, bottom - bounds.min.y, top - bounds.max.y)
  }

  function draw() {
    raf = 0
    if (document.hidden || disposed || !viewport.clientHeight) return

    if (hero && hero.getBoundingClientRect().bottom > 0) {
      canvas.style.opacity = '0'
      return
    }
    const progress = state.progress
    const opacity = THREE.MathUtils.smoothstep(progress, 0.005, 0.052)
    canvas.style.opacity = String(opacity)
    if (opacity === 0) return

    const phase = progress * Math.PI * 3
    const across = -Math.cos(phase)
    const altitude = phase * 0.43 + 0.7
    const horizontal = camera.right * 0.79
    const vertical = camera.top * 0.67
    const dx = horizontal * Math.sin(phase)
    const dy = vertical * 0.43 * Math.cos(altitude)
    const heading = -Math.atan2(dx,dy)
    const lean = Math.tanh(dx * 1.3)
    flight.pose(progress * 9)
    carrier.position.set(horizontal * across, vertical * Math.sin(altitude), 0)
    carrier.rotation.set(-0.18 + 0.28 * Math.cos(phase), lean * 0.56, heading)

    // Keep the model at a useful on-screen size irrespective of window height.
    const size = THREE.MathUtils.clamp(viewport.clientWidth * 0.11, 72, 150)
    carrier.scale.setScalar((size / viewport.clientHeight) * 1.36)
    fitToFrame(camera.bottom + padding, camera.top - padding)
    renderer.render(scene, camera)
  }

  function invalidate() {
    if (!raf && !document.hidden && !disposed) raf = requestAnimationFrame(draw)
  }

  const resize = new ResizeObserver(() => {
    const width = viewport.clientWidth
    const height = viewport.clientHeight
    if (!width || !height) return
    camera.right = 2.7 * width / height
    camera.left = -camera.right
    camera.updateProjectionMatrix()
    const pixelRatio = Math.min(window.devicePixelRatio, 1.5, Math.sqrt(1800000 / (width * height)))
    renderer.setPixelRatio(pixelRatio)
    renderer.setSize(width, height, false)
    invalidate()
  })
  viewport.append(canvas)
  viewport.dataset.flight = 'ready'
  resize.observe(viewport)
  document.addEventListener('visibilitychange', invalidate)
  window.addEventListener('scroll', invalidate, { passive: true })

  const animation = gsap.to(state, {
    progress: 1,
    ease: 'none',
    onUpdate: invalidate,
    scrollTrigger: {
      trigger: hero ?? document.body,
      start: hero ? 'bottom top' : 'top top',
      end: 'max',
      scrub: 0.72,
      onRefresh: invalidate,
    },
  })
  function dispose() {
    if (disposed) return
    disposed = true
    animation.scrollTrigger?.kill()
    animation.kill()
    cancelAnimationFrame(raf)
    resize.disconnect()
    document.removeEventListener('visibilitychange', invalidate)
    window.removeEventListener('scroll', invalidate)
    canvas.removeEventListener('webglcontextlost', dispose)
    canvas.remove()
    delete viewport.dataset.flight
    release(model)
    environment.dispose()
    renderer.dispose()
  }

  canvas.addEventListener('webglcontextlost', dispose, { once: true })
  return dispose
}










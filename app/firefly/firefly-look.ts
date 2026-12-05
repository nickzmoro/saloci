import * as THREE from 'three'

function paintedTexture(size: number, paint: (context: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D unavailable')
  paint(context)
  return new THREE.CanvasTexture(canvas)
}

function cuticleGrain() {
  return paintedTexture(256, (context) => {
    context.fillStyle = '#777'
    context.fillRect(0, 0, 256, 256)
    let seed = 53
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 4294967296
    }
    for (let point = 0; point < 6600; point++) {
      const shade = Math.round(55 + random() * 135)
      context.fillStyle = `rgb(${shade},${shade},${shade})`
      context.beginPath()
      context.ellipse(random() * 256, random() * 256, 0.25 + random() * 0.8, 0.55 + random() * 1.35, 0.16, 0, 2 * Math.PI)
      context.fill()
    }
  })
}

function addVenation(wing: THREE.Mesh, material: THREE.LineBasicMaterial) {
  wing.geometry.computeBoundingBox()
  const size = wing.geometry.boundingBox!.getSize(new THREE.Vector3())
  const segments: number[] = []
  // Parametrize points on the dorsal surface of the flattened wing.
  function point(t: number, fraction: number) {
    const latitude = 1 - 2 * t
    const width = Math.sqrt(Math.max(0, 1 - latitude * latitude))
    return [
      size.x * 0.5 * width * fraction,
      size.y * 0.5 * latitude,
      size.z * 0.5 * width * Math.sqrt(Math.max(0, 1 - fraction * fraction)) + 0.0015,
    ]
  }
  function vein(start: number, end: number, left: number, right: number) {
    for (let i = 0; i < 12; i++) {
      for (const step of [i / 12, (i + 1) / 12]) {
        segments.push(...point(THREE.MathUtils.lerp(start, end, step), THREE.MathUtils.lerp(left, right, step)))
      }
    }
  }
  for (const side of [-1, 1]) {
    vein(0.015, 0.98, side * 0.99, side * 0.99)
    for (const tip of [0.37, 0.74]) vein(0.018, 0.98, side * 0.03, side * tip)
    for (const t of [0.19, 0.31, 0.45, 0.58, 0.70, 0.81]) {
      vein(t, t + 0.10, side * (0.03 + t * 0.71), side * 0.96)
      vein(t + 0.04, t + 0.065, side * 0.93, side * 0.66)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(segments, 3))
  const lines = new THREE.LineSegments(geometry, material)
  lines.renderOrder = 2
  wing.add(lines)
}

export function applyFireflyLook(model: THREE.Group) {
  const grain = cuticleGrain()
  const shell = new THREE.MeshPhysicalMaterial({
    color: '#201a1b', roughness: 0.54, clearcoat: 0.23, clearcoatRoughness: 0.36,
    bumpMap: grain, bumpScale: 0.050,
  })
  const abdomen = new THREE.MeshPhysicalMaterial({
    color: '#30241b', roughness: 0.50, clearcoat: 0.26, bumpMap: grain, bumpScale: 0.023,
  })
  const copper = new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.35, clearcoat: 0.56, clearcoatRoughness: 0.20,
    bumpMap: grain, bumpScale: 0.013,
  })
  const eyes = new THREE.MeshPhysicalMaterial({
    color: '#0a090d', roughness: 0.23, clearcoat: 0.9, clearcoatRoughness: 0.12,
    bumpMap: grain, bumpScale: 0.004,
  })
  const limbs = new THREE.MeshPhysicalMaterial({ color: '#68442c', roughness: 0.43, clearcoat: 0.29 })
  const membrane = new THREE.MeshPhysicalMaterial({
    color: '#a77c56', opacity: 0.29, transparent: true, depthWrite: false,
    roughness: 0.28, clearcoat: 0.65, sheen: 0.37, sheenColor: '#fbdba9',
    side: THREE.DoubleSide,
  })
  const vein = new THREE.LineBasicMaterial({ color: '#db9b51', transparent: true, opacity: 0.58, depthWrite: false })
  const lantern = new THREE.MeshPhysicalMaterial({
    color: '#a6bc30', emissive: '#d7fb16', emissiveIntensity: 1.48, roughness: 0.37,
    bumpMap: grain, bumpScale: 0.007,
  })
  const transition = lantern.clone()
  transition.color.set('#6d701f')
  transition.emissiveIntensity = 0.49

  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return
    const name = object.name
    if (name === 'pronotum') {
      const positions = object.geometry.getAttribute('position')
      const colors: number[] = []
      const center = new THREE.Color('#642214')
      const edge = new THREE.Color('#de5123')
      const shade = new THREE.Color()
      for (let i = 0; i < positions.count; i++) {
        const distance = Math.hypot(positions.getX(i) / 0.40, (positions.getY(i) - 0.015) / 0.28)
        shade.copy(center).lerp(edge, THREE.MathUtils.smoothstep(distance, 0.10, 0.87))
        colors.push(shade.r, shade.g, shade.b)
      }
      object.geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
      object.material = copper
    } else if (name.startsWith('wing-')) {
      object.material = membrane
      addVenation(object, vein)
    } else if (name.startsWith('eye-')) {
      object.material = eyes
    } else if (name.startsWith('leg-') || name.startsWith('antenna-')) {
      object.material = limbs
    } else if (name === 'lantern' || name === 'plate-5') {
      object.material = lantern
      if (name === 'lantern') {
        object.scale.y = 1.20
        object.position.y += 0.055
      }
    } else if (name === 'plate-4') {
      object.material = transition
    } else {
      object.material = name === 'abdomen' || name.startsWith('plate-') ? abdomen : shell
    }
  })

  const glowMap = paintedTexture(128, context => {
    const halo = context.createRadialGradient(64, 64, 2, 64, 64, 64)
    halo.addColorStop(0, 'rgba(255,255,255,0.85)')
    halo.addColorStop(0.22, 'rgba(255,255,255,0.42)')
    halo.addColorStop(0.55, 'rgba(255,255,255,0.10)')
    halo.addColorStop(1, 'rgba(255,255,255,0)')
    context.fillStyle = halo
    context.fillRect(0, 0, 128, 128)
  })
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowMap, color: '#b5ed1d', blending: THREE.AdditiveBlending,
    transparent: true, depthWrite: false, opacity: 0.77, toneMapped: false,
  }))
  glow.scale.set(1.8, 1.8, 1)
  glow.position.set(0, -0.12, 0)
  model.getObjectByName('lantern')!.add(glow)
}

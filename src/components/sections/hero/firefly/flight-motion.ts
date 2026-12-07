import { Box3, Group, Mesh, Quaternion, Vector3 } from 'three'

const chordAxis = new Vector3(1, 0, 0)
const twoPi = Math.PI * 2
export const flightLoopSeconds = 4

// Preserve the sculpted rest pose while moving the rotation center to the
// proximal end of each mesh, where the wing meets the thorax.
function wingHinge(model: Group, name: string) {
  const mesh = model.getObjectByName(name)
  const pivot = mesh?.parent
  if (!(mesh instanceof Mesh) || !pivot?.parent) throw new Error(`Missing wing mesh: ${name}`)

  mesh.geometry.computeBoundingBox()
  const bounds: Box3 | null = mesh.geometry.boundingBox
  if (!bounds) throw new Error(`Missing wing bounds: ${name}`)

  const hinge = new Group()
  hinge.name = `${name}-flight-hinge`
  const root = new Vector3(0, bounds.max.y * 0.92, 0)
  hinge.position.copy(root).applyQuaternion(pivot.quaternion).add(pivot.position)
  hinge.quaternion.copy(pivot.quaternion)
  pivot.parent.add(hinge)
  hinge.attach(pivot)
  return { hinge, orientation: hinge.quaternion.clone() }
}

export function createFireflyFlight(model: Group) {
  const membranes = ['wing-left', 'wing-right'].map(name => wingHinge(model, name))
  const covers = ['elytron-left', 'elytron-right'].map(name => wingHinge(model, name))
  const origin = model.position.clone()
  const orientation = model.quaternion.clone()
  const rotation = new Quaternion()

  return {
    pose(seconds: number, resting = false) {
      const phase = twoPi * seconds / flightLoopSeconds
      const stroke = resting ? 0 : Math.sin(phase * 14)
      const drift = resting ? 0 : Math.sin(phase)
      for (const { hinge, orientation } of membranes) {
        hinge.quaternion.copy(orientation).multiply(rotation.setFromAxisAngle(chordAxis, stroke * 0.57))
      }
      for (const { hinge, orientation } of covers) {
        hinge.quaternion.copy(orientation).multiply(rotation.setFromAxisAngle(chordAxis, drift * 0.055))
      }
      model.position.copy(origin)
      model.position.x += drift * 0.14
      model.position.y += resting ? 0 : Math.sin(phase * 2) * 0.09
      model.quaternion.copy(orientation).multiply(rotation.setFromAxisAngle(chordAxis, drift * 0.065))
    },
  }
}

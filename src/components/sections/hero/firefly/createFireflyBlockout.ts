import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type ProceduralModelOptions = {
  geometryOnly?: boolean;
  wireframe?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  textureSize?: number;
  textureAnisotropy?: number;
  qualityPriority?: 'reference-fidelity' | 'balanced';
};

export type ProceduralModelRuntime = {
  nodes: Record<string, THREE.Object3D>;
  meshes: Record<string, THREE.Mesh>;
  sockets: Record<string, THREE.Object3D>;
  colliders: Record<string, unknown>;
  destructionGroups: Record<string, THREE.Object3D[]>;
};

type SculptMaterialSpec = Record<string, any>;

function buildLatheGeometry(profile: { points: [number, number][]; segments?: number }): THREE.LatheGeometry {
  const points = profile.points.map(([x, y]) => new THREE.Vector2(Math.max(0.0001, x), y));
  return new THREE.LatheGeometry(points, profile.segments ?? 24);
}

type TaperedStation = { position: [number, number, number]; rx: number; rz: number; twist?: number };

// Frames come from PARALLEL TRANSPORT, not from a Frenet frame. A Frenet frame is defined by
// the curve's normal, which flips sign wherever the path has an inflection or straightens out,
// and every flip twists the surface 180 degrees within one segment. Carrying the previous frame
// forward and removing only its along-path component keeps the twist continuous. THREE's own
// extrudePath and TubeGeometry do not expose this, which is why this is hand-built.
function buildTaperedSweepGeometry(
  sweep: { stations: TaperedStation[]; radialSegments?: number; capEnds?: boolean },
): THREE.BufferGeometry {
  const stations = sweep.stations;
  if (stations.length < 2) throw new Error('tapered-sweep needs at least two stations');
  const radial = Math.max(3, sweep.radialSegments ?? 10);
  const centres = stations.map((s) => new THREE.Vector3(...s.position));

  const tangents = centres.map((_, i) => {
    const prev = centres[Math.max(0, i - 1)];
    const next = centres[Math.min(centres.length - 1, i + 1)];
    const t = next.clone().sub(prev);
    // Coincident neighbours would normalise to NaN and poison every downstream vertex.
    return t.lengthSq() < 1e-12 ? new THREE.Vector3(0, 1, 0) : t.normalize();
  });

  // Seed a reference axis that is not parallel to the first tangent, or the first cross
  // product is degenerate and the whole sweep collapses to a line.
  let ref = new THREE.Vector3(0, 0, 1);
  if (Math.abs(tangents[0].dot(ref)) > 0.9) ref = new THREE.Vector3(1, 0, 0);

  const normals: THREE.Vector3[] = [];
  const binormals: THREE.Vector3[] = [];
  let carried = ref.clone().sub(tangents[0].clone().multiplyScalar(ref.dot(tangents[0]))).normalize();
  for (let i = 0; i < tangents.length; i += 1) {
    const t = tangents[i];
    // Project the carried frame back onto the plane perpendicular to this tangent.
    const n = carried.clone().sub(t.clone().multiplyScalar(carried.dot(t)));
    if (n.lengthSq() < 1e-12) {
      const fallback = Math.abs(t.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      n.copy(fallback.sub(t.clone().multiplyScalar(fallback.dot(t))));
    }
    n.normalize();
    normals.push(n);
    binormals.push(new THREE.Vector3().crossVectors(t, n).normalize());
    carried = n;
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const ringStart: number[] = [];
  const isPoint: boolean[] = [];

  for (let i = 0; i < stations.length; i += 1) {
    const st = stations[i];
    const v = i / (stations.length - 1);
    ringStart.push(positions.length / 3);
    // A station whose section has collapsed emits ONE vertex, not a ring of radius zero.
    // A degenerate ring still carries `radial` coincident vertices and `radial` zero-area
    // triangles, so the lock ends in a blunt cap the width of the floating-point noise
    // rather than at a point -- and a hair lock, a horn or a blade tip has to reach a point.
    if (st.rx <= 1e-6 && st.rz <= 1e-6) {
      isPoint.push(true);
      positions.push(centres[i].x, centres[i].y, centres[i].z);
      uvs.push(0.5, v);
      continue;
    }
    isPoint.push(false);
    const twist = ((st.twist ?? 0) * Math.PI) / 180;
    for (let j = 0; j <= radial; j += 1) {
      const theta = (j / radial) * Math.PI * 2 + twist;
      const offset = normals[i].clone().multiplyScalar(Math.cos(theta) * st.rx)
        .add(binormals[i].clone().multiplyScalar(Math.sin(theta) * st.rz));
      const p = centres[i].clone().add(offset);
      positions.push(p.x, p.y, p.z);
      uvs.push(j / radial, v);
    }
  }

  for (let i = 0; i < stations.length - 1; i += 1) {
    const a0 = ringStart[i];
    const b0 = ringStart[i + 1];
    if (isPoint[i] && isPoint[i + 1]) continue;   // two collapsed stations bound nothing
    for (let j = 0; j < radial; j += 1) {
      // Wound so the face normal points radially OUTWARD.
      //
      // Ring vertices advance from `normal` toward `binormal`, and binormal is
      // tangent x normal, so increasing theta runs counter-clockwise seen from the
      // far end of the segment. Taking the ring-to-ring edge first therefore puts
      // the cross product on the inside. Measured as signed volume on the built
      // mesh: every tapered-sweep came out negative -- a torso at -0.0674 and a
      // tail at -0.0044 against a positive ellipsoid head -- so every sweep this
      // generator has ever emitted rendered its back faces, with normals pointing
      // into the solid and every lighting judgement made on the wrong surface.
      if (isPoint[i]) indices.push(a0, b0 + j + 1, b0 + j);
      else if (isPoint[i + 1]) indices.push(a0 + j, a0 + j + 1, b0);
      else indices.push(a0 + j, a0 + j + 1, b0 + j, a0 + j + 1, b0 + j + 1, b0 + j);
    }
  }

  if (sweep.capEnds ?? true) {
    for (const end of [0, stations.length - 1]) {
      if (isPoint[end]) continue;   // a point end is already closed
      const centreIndex = positions.length / 3;
      positions.push(centres[end].x, centres[end].y, centres[end].z);
      uvs.push(0.5, end === 0 ? 0 : 1);
      const base = ringStart[end];
      for (let j = 0; j < radial; j += 1) {
        if (end === 0) indices.push(centreIndex, base + j + 1, base + j);
        else indices.push(centreIndex, base + j, base + j + 1);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function readLayerNumber(value: unknown, keys: string[], fallback: number): number {
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of keys) {
      if (typeof record[key] === 'number') return record[key] as number;
    }
  }
  return fallback;
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = /^#[0-9a-f]{3}$/i.test(hex)
    ? '#' + hex.slice(1).split('').map((part) => part + part).join('')
    : hex;
  const value = /^#[0-9a-f]{6}$/i.test(normalized) ? Number.parseInt(normalized.slice(1), 16) : 0x8a7a5f;
  return [clampAlbedoChannel((value >> 16) & 255), clampAlbedoChannel((value >> 8) & 255), clampAlbedoChannel(value & 255)];
}

function materialPalette(spec: SculptMaterialSpec): string[] {
  const palette = spec.colorVariation?.palette;
  if (Array.isArray(palette) && palette.length > 0) return palette.filter((value) => typeof value === 'string');
  const secondary = spec.albedo?.secondary;
  const colors = [spec.baseColor ?? spec.color ?? spec.albedo?.dominant, ...(Array.isArray(secondary) ? secondary : [])];
  return colors.filter((value): value is string => typeof value === 'string' && value.startsWith('#'));
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function clampAlbedoChannel(value: number): number {
  return Math.max(30, Math.min(240, Math.round(value)));
}

function clampPbrF0(value: number): number {
  return Math.max(0.02, Math.min(1, value));
}

function clampPbrIor(value: number): number {
  return Math.max(1, Math.min(2.5, value));
}

function clampPbrMetalness(value: number): number {
  return value >= 0.5 ? 1 : 0;
}

function clampedAlbedoColor(spec: SculptMaterialSpec): THREE.Color {
  const source = typeof spec.baseColor === 'string' ? spec.baseColor : '#8A7A5F';
  // setStyle with an explicit SRGBColorSpace, NOT the numeric constructor.
  //
  // `new THREE.Color(r, g, b)` treats its arguments as LINEAR working-space components,
  // while an authored `baseColor` hex is sRGB. Feeding one to the other skipped the
  // transfer function and lifted every dark albedo: #2e2a28, authored as a near-black
  // vinyl, rendered at roughly sRGB 0.46 — a mid grey. The error is largest exactly where
  // it matters most, because the transfer curve is steepest near black.
  return new THREE.Color().setStyle(source, THREE.SRGBColorSpace);
}

function smoothCurve(value: number): number {
  return value * value * (3 - 2 * value);
}

function periodicHash(x: number, y: number, seed: number, periodX: number, periodY: number): number {
  const wrappedX = ((x % periodX) + periodX) % periodX;
  const wrappedY = ((y % periodY) + periodY) % periodY;
  let value = Math.imul(wrappedX + seed * 17, 374761393) ^ Math.imul(wrappedY + seed * 31, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

function periodicValueNoise(u: number, v: number, seed: number, periodX: number, periodY: number): number {
  const x = u * periodX;
  const y = v * periodY;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = smoothCurve(x - x0);
  const ty = smoothCurve(y - y0);
  const a = periodicHash(x0, y0, seed, periodX, periodY);
  const b = periodicHash(x0 + 1, y0, seed, periodX, periodY);
  const c = periodicHash(x0, y0 + 1, seed, periodX, periodY);
  const d = periodicHash(x0 + 1, y0 + 1, seed, periodX, periodY);
  return THREE.MathUtils.lerp(THREE.MathUtils.lerp(a, b, tx), THREE.MathUtils.lerp(c, d, tx), ty);
}

type SurfaceBand = {
  frequency: number;
  amplitude: number;
  stretchX: number;
  stretchY: number;
  ridge: boolean;
};

function surfaceBands(spec: SculptMaterialSpec): SurfaceBand[] {
  const source = Array.isArray(spec.surfaceFrequencyBands) ? spec.surfaceFrequencyBands : [];
  const parsed = source.flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const band = item as Record<string, unknown>;
    const frequency = typeof band.frequency === 'number' ? band.frequency : 0;
    const amplitude = typeof band.amplitude === 'number' ? band.amplitude : 0;
    if (frequency <= 0 || amplitude <= 0) return [];
    const stretch = Array.isArray(band.stretch) ? band.stretch : [1, 1];
    const description = `${String(band.pattern ?? '')} ${String(band.role ?? '')}`.toLowerCase();
    return [{
      frequency,
      amplitude,
      stretchX: typeof stretch[0] === 'number' ? Math.max(0.1, stretch[0]) : 1,
      stretchY: typeof stretch[1] === 'number' ? Math.max(0.1, stretch[1]) : 1,
      ridge: /(ridge|groove|grain|fiber|striated|crack)/.test(description),
    }];
  });
  return parsed.length > 0 ? parsed : [
    { frequency: 2, amplitude: 0.42, stretchX: 1, stretchY: 1, ridge: false },
    { frequency: 12, amplitude: 0.22, stretchX: 1, stretchY: 1, ridge: false },
    { frequency: 56, amplitude: 0.08, stretchX: 1, stretchY: 1, ridge: false },
  ];
}

function sampleSurface(u: number, v: number, bands: SurfaceBand[], seed: number): number {
  let value = 0;
  let weight = 0;
  for (let index = 0; index < bands.length; index += 1) {
    const band = bands[index];
    const periodX = Math.max(1, Math.round(band.frequency * band.stretchX));
    const periodY = Math.max(1, Math.round(band.frequency * band.stretchY));
    let sample = periodicValueNoise(u, v, seed + index * 1013, periodX, periodY);
    if (band.ridge) sample = 1 - Math.abs(sample * 2 - 1);
    value += sample * band.amplitude;
    weight += band.amplitude;
  }
  return weight > 0 ? clamp01(value / weight) : 0.5;
}

function mixPalette(colors: [number, number, number][], value: number): [number, number, number] {
  if (colors.length === 1) return colors[0];
  const scaled = clamp01(value) * (colors.length - 1);
  const index = Math.min(colors.length - 2, Math.floor(scaled));
  const mix = scaled - index;
  const a = colors[index];
  const b = colors[index + 1];
  return [
    Math.round(THREE.MathUtils.lerp(a[0], b[0], mix)),
    Math.round(THREE.MathUtils.lerp(a[1], b[1], mix)),
    Math.round(THREE.MathUtils.lerp(a[2], b[2], mix)),
  ];
}

type ColorGradientStop = { offset: number; color: string };
type ColorGradientSpec = {
  type: 'linear' | 'radial';
  axis: [number, number];
  stops: ColorGradientStop[];
};

function parseRgba(value: string): [number, number, number] {
  const match = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(value);
  if (!match) return [138, 122, 95];
  return [clampAlbedoChannel(Number(match[1])), clampAlbedoChannel(Number(match[2])), clampAlbedoChannel(Number(match[3]))];
}

// Analytical per-pixel gradient sample. The extraction schema's colorGradient carries
// exact rgba(...) stop colors (see extract_part_color_recipe.py), so this samples the
// same trend directly in JS math rather than round-tripping through a Canvas 2D
// createLinearGradient/createRadialGradient object — same visual result, and it composes
// directly with the existing noise/height-correlated colorVariation blend below.
function sampleColorGradient(gradient: ColorGradientSpec, u: number, v: number): [number, number, number] {
  const stops = gradient.stops.length >= 2 ? gradient.stops : [{ offset: 0, color: 'rgba(138,122,95,1)' }, { offset: 1, color: 'rgba(138,122,95,1)' }];
  let t: number;
  if (gradient.type === 'radial') {
    const [cx, cy] = gradient.axis;
    const dx = u - cx;
    const dy = v - cy;
    const maxRadius = Math.max(0.001, Math.hypot(Math.max(cx, 1 - cx), Math.max(cy, 1 - cy)));
    t = clamp01(Math.hypot(dx, dy) / maxRadius);
  } else {
    const [ax, ay] = gradient.axis;
    const projection = (u - 0.5) * ax + (v - 0.5) * ay;
    const maxProjection = 0.5 * (Math.abs(ax) + Math.abs(ay)) || 0.5;
    t = clamp01(projection / maxProjection + 0.5);
  }
  const scaled = t * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.max(0, Math.floor(scaled)));
  const mix = scaled - index;
  const a = parseRgba(stops[index].color);
  const b = parseRgba(stops[index + 1].color);
  return [
    THREE.MathUtils.lerp(a[0], b[0], mix),
    THREE.MathUtils.lerp(a[1], b[1], mix),
    THREE.MathUtils.lerp(a[2], b[2], mix),
  ];
}

function writePixel(data: Uint8ClampedArray, offset: number, red: number, green: number, blue: number): void {
  data[offset] = Math.max(0, Math.min(255, Math.round(red)));
  data[offset + 1] = Math.max(0, Math.min(255, Math.round(green)));
  data[offset + 2] = Math.max(0, Math.min(255, Math.round(blue)));
  data[offset + 3] = 255;
}

function makeCanvas(size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function createMapTexture(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
  spec: SculptMaterialSpec,
  options: ProceduralModelOptions,
): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  const projection = spec.textureProjection && typeof spec.textureProjection === 'object' ? spec.textureProjection : {};
  const repeat = Array.isArray(projection.repeat) ? projection.repeat : [2, 2];
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(
    typeof repeat[0] === 'number' ? repeat[0] : 2,
    typeof repeat[1] === 'number' ? repeat[1] : 2,
  );
  texture.anisotropy = Math.max(1, Math.round(options.textureAnisotropy ?? projection.anisotropy ?? 8));
  texture.needsUpdate = true;
  return texture;
}

type ProceduralTextureSet = {
  albedo: THREE.Texture;
  roughness: THREE.Texture;
  height: THREE.Texture;
  normal: THREE.Texture;
  ao: THREE.Texture;
  source: 'reference-pixel-extraction' | 'procedural';
};

function referenceMapUrl(spec: SculptMaterialSpec, channel: string): string | null {
  const reference = spec.referencePbr;
  if (!reference || typeof reference !== 'object') return null;
  if (reference.usable === false) return null;
  const confidence = typeof reference.confidence === 'number'
    ? reference.confidence
    : (typeof reference.estimatedFidelity === 'number' ? reference.estimatedFidelity : 0);
  const threshold = typeof reference.targetThreshold === 'number' ? reference.targetThreshold : 0.7;
  if (confidence < threshold) return null;
  const maps = reference.maps;
  if (!maps || typeof maps !== 'object') return null;
  const map = (maps as Record<string, unknown>)[channel];
  if (!map || typeof map !== 'object') return null;
  const record = map as Record<string, unknown>;
  const url = typeof record.url === 'string' && record.url.trim() ? record.url : record.path;
  return typeof url === 'string' && url.trim() ? url : null;
}

function createLoadedMapTexture(
  url: string,
  colorSpace: THREE.ColorSpace,
  spec: SculptMaterialSpec,
  options: ProceduralModelOptions,
): THREE.Texture {
  const texture = new THREE.TextureLoader().load(url);
  const projection = spec.textureProjection && typeof spec.textureProjection === 'object' ? spec.textureProjection : {};
  const repeat = Array.isArray(projection.repeat) ? projection.repeat : [1, 1];
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(
    typeof repeat[0] === 'number' ? repeat[0] : 1,
    typeof repeat[1] === 'number' ? repeat[1] : 1,
  );
  texture.anisotropy = Math.max(1, Math.round(options.textureAnisotropy ?? projection.anisotropy ?? 8));
  texture.needsUpdate = true;
  return texture;
}

function makeReferenceTextureSet(spec: SculptMaterialSpec, options: ProceduralModelOptions): ProceduralTextureSet | null {
  const albedo = referenceMapUrl(spec, 'albedo');
  const roughness = referenceMapUrl(spec, 'roughness');
  const height = referenceMapUrl(spec, 'height');
  const normal = referenceMapUrl(spec, 'normal');
  const ao = referenceMapUrl(spec, 'ao');
  if (!albedo || !roughness || !height || !normal || !ao) return null;
  return {
    albedo: createLoadedMapTexture(albedo, THREE.SRGBColorSpace, spec, options),
    roughness: createLoadedMapTexture(roughness, THREE.NoColorSpace, spec, options),
    height: createLoadedMapTexture(height, THREE.NoColorSpace, spec, options),
    normal: createLoadedMapTexture(normal, THREE.NoColorSpace, spec, options),
    ao: createLoadedMapTexture(ao, THREE.NoColorSpace, spec, options),
    source: 'reference-pixel-extraction',
  };
}

function makeProceduralTextureSet(
  id: string,
  spec: SculptMaterialSpec,
  options: ProceduralModelOptions,
): ProceduralTextureSet | null {
  if (typeof document === 'undefined') return null;
  const qualityFirst = (options.qualityPriority ?? 'reference-fidelity') === 'reference-fidelity';
  const requested = options.textureSize ?? spec.textureResolution;
  const requestedSize = typeof requested === 'number' && Number.isFinite(requested)
    ? requested
    : (qualityFirst ? 1024 : 512);
  const size = Math.max(256, Math.min(2048, 2 ** Math.round(Math.log2(requestedSize))));
  const canvases = {
    albedo: makeCanvas(size),
    roughness: makeCanvas(size),
    height: makeCanvas(size),
    normal: makeCanvas(size),
    ao: makeCanvas(size),
  };
  const contexts = {
    albedo: canvases.albedo.getContext('2d'),
    roughness: canvases.roughness.getContext('2d'),
    height: canvases.height.getContext('2d'),
    normal: canvases.normal.getContext('2d'),
    ao: canvases.ao.getContext('2d'),
  };
  if (!contexts.albedo || !contexts.roughness || !contexts.height || !contexts.normal || !contexts.ao) return null;
  const images = {
    albedo: contexts.albedo.createImageData(size, size),
    roughness: contexts.roughness.createImageData(size, size),
    height: contexts.height.createImageData(size, size),
    normal: contexts.normal.createImageData(size, size),
    ao: contexts.ao.createImageData(size, size),
  };
  const seed = hashString(id);
  const bands = surfaceBands(spec);
  const heightField = new Float32Array(size * size);
  const roughnessField = new Float32Array(size * size);
  const palette = materialPalette(spec);
  const fallback = typeof spec.baseColor === 'string' ? spec.baseColor : '#8A7A5F';
  const colors = (palette.length >= 2 ? palette : [fallback, '#6E614B', '#A08F70']).map(hexToRgb);
  const baseRoughness = clamp01(readLayerNumber(spec.roughness, ['base'], 0.76));
  const roughnessVariation = clamp01(readLayerNumber(spec.roughness, ['variation'], 0.18));
  const colorAmplitude = clamp01(readLayerNumber(spec.colorVariation, ['amplitude', 'variation'], 0.18));
  const heightCorrelation = clamp01(readLayerNumber(spec.colorVariation, ['heightCorrelation'], 0.3));
  const colorGradient: ColorGradientSpec | undefined = spec.colorGradient;
  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const index = y * size + x;
      const height = sampleSurface(u, v, bands, seed + 101);
      const roughNoise = sampleSurface(u, v, bands, seed + 7001);
      const colorNoise = sampleSurface(u, v, bands, seed + 15013);
      heightField[index] = height;
      roughnessField[index] = clamp01(baseRoughness + (roughNoise - 0.5) * roughnessVariation * 2);
      let color: [number, number, number];
      if (colorGradient) {
        // Evidence-derived spatial gradient (Plan 1.3 Workstream C) takes priority
        // over the noise-based palette blend below — it is a measured trend, not a guess.
        color = sampleColorGradient(colorGradient, u, v);
      } else {
        const paletteValue = clamp01(
          0.5 + (colorNoise - 0.5) * colorAmplitude * 2 + (height - 0.5) * heightCorrelation
        );
        color = mixPalette(colors, paletteValue);
      }
      writePixel(images.albedo.data, index * 4, color[0], color[1], color[2]);
    }
  }
  const normalStrength = Math.max(0.05, readLayerNumber(spec.normal, ['strength', 'amplitude'], 0.35));
  const aoStrength = clamp01(readLayerNumber(spec.ambientOcclusion, ['cavityStrength', 'strength'], 0.35));
  for (let y = 0; y < size; y += 1) {
    const up = ((y - 1 + size) % size) * size;
    const down = ((y + 1) % size) * size;
    for (let x = 0; x < size; x += 1) {
      const left = (x - 1 + size) % size;
      const right = (x + 1) % size;
      const index = y * size + x;
      const center = heightField[index];
      const dx = (heightField[y * size + right] - heightField[y * size + left]) * normalStrength * 6;
      const dy = (heightField[down + x] - heightField[up + x]) * normalStrength * 6;
      const inverseLength = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const normalX = -dx * inverseLength;
      const normalY = -dy * inverseLength;
      const normalZ = inverseLength;
      const neighborAverage = (
        heightField[y * size + left] + heightField[y * size + right]
        + heightField[up + x] + heightField[down + x]
      ) * 0.25;
      const cavity = Math.max(0, neighborAverage - center);
      const ao = clamp01(1 - aoStrength * (cavity * 12 + (1 - center) * 0.16));
      const offset = index * 4;
      const heightByte = center * 255;
      const roughnessByte = roughnessField[index] * 255;
      writePixel(images.height.data, offset, heightByte, heightByte, heightByte);
      writePixel(images.roughness.data, offset, roughnessByte, roughnessByte, roughnessByte);
      writePixel(
        images.normal.data, offset,
        (normalX * 0.5 + 0.5) * 255,
        (normalY * 0.5 + 0.5) * 255,
        (normalZ * 0.5 + 0.5) * 255,
      );
      writePixel(images.ao.data, offset, ao * 255, ao * 255, ao * 255);
    }
  }
  contexts.albedo.putImageData(images.albedo, 0, 0);
  contexts.roughness.putImageData(images.roughness, 0, 0);
  contexts.height.putImageData(images.height, 0, 0);
  contexts.normal.putImageData(images.normal, 0, 0);
  contexts.ao.putImageData(images.ao, 0, 0);
  return {
    albedo: createMapTexture(canvases.albedo, THREE.SRGBColorSpace, spec, options),
    roughness: createMapTexture(canvases.roughness, THREE.NoColorSpace, spec, options),
    height: createMapTexture(canvases.height, THREE.NoColorSpace, spec, options),
    normal: createMapTexture(canvases.normal, THREE.NoColorSpace, spec, options),
    ao: createMapTexture(canvases.ao, THREE.NoColorSpace, spec, options),
    source: 'procedural',
  };
}

function createSculptMaterial(id: string, spec: SculptMaterialSpec, options: ProceduralModelOptions, denseComponent = false): THREE.MeshPhysicalMaterial {
  if (options.geometryOnly) return new THREE.MeshPhysicalMaterial();
  // A material that declares -- with evidence -- that its subject carries no texture
  // detail gets NO texture set. Synthesising one anyway is not a harmless default: the
  // branch below then forces color to white and roughness to 1 and reads both from the
  // generated maps, so the authored albedo and the reference-derived roughness are both
  // discarded, and the model gains mottling the reference does not have. Measured on the
  // tuxedo cat, whose black fur rendered as speckled grey-and-white from a palette that
  // only ever described two flat regions.
  const textureless = (spec.textureless as { declared?: boolean } | undefined)?.declared === true;
  const textures = textureless
    ? null
    : makeReferenceTextureSet(spec, options) ?? makeProceduralTextureSet(id, spec, options);
  const material = new THREE.MeshPhysicalMaterial({
    color: textures ? 0xffffff : clampedAlbedoColor(spec),
    roughness: textures ? 1 : clamp01(readLayerNumber(spec.roughness, ['base'], 0.76)),
    metalness: clampPbrMetalness(readLayerNumber(spec.metalness, ['base'], 0.0)),
    clearcoat: clamp01(readLayerNumber(spec.clearcoat, ['base', 'amount'], 0)),
    clearcoatRoughness: clamp01(readLayerNumber(spec.clearcoatRoughness, ['base'], 0.25)),
    transmission: clamp01(readLayerNumber(spec.transmission, ['base', 'amount'], 0)),
    ior: clampPbrIor(readLayerNumber(spec.ior, ['base', 'value'], 1.5)),
    thickness: Math.max(0, readLayerNumber(spec.thickness, ['base', 'amount'], 0)),
    attenuationDistance: Math.max(0.001, readLayerNumber(spec.attenuationDistance, ['base', 'value'], Infinity)),
    attenuationColor: new THREE.Color(typeof spec.attenuationColor === 'string' ? spec.attenuationColor : '#ffffff'),
    sheen: clamp01(readLayerNumber(spec.sheen, ['base', 'amount'], 0)),
    sheenColor: new THREE.Color(typeof spec.sheenColor === 'string' ? spec.sheenColor : '#ffffff'),
    sheenRoughness: clamp01(readLayerNumber(spec.sheenRoughness, ['base'], 1.0)),
    iridescence: clamp01(readLayerNumber(spec.iridescence, ['base', 'amount'], 0)),
    iridescenceIOR: clampPbrIor(readLayerNumber(spec.iridescenceIOR, ['base', 'value'], 1.3)),
    anisotropy: clamp01(readLayerNumber(spec.anisotropy, ['base', 'amount'], 0)),
    anisotropyRotation: readLayerNumber(spec.anisotropy, ['rotation'], 0),
    specularIntensity: clampPbrF0(readLayerNumber(spec.specularF0 ?? spec.f0 ?? spec.specularIntensity, ['base', 'value'], 1.0)),
    specularColor: new THREE.Color(typeof spec.specularColor === 'string' ? spec.specularColor : '#ffffff'),
    emissive: new THREE.Color(typeof spec.emissive === 'string' ? spec.emissive : '#000000'),
    emissiveIntensity: Math.max(0, readLayerNumber(spec.emissiveIntensity, ['base'], 1.0)),
    opacity: clamp01(readLayerNumber(spec.opacity, ['base'], 1)),
    transparent: readLayerNumber(spec.transmission, ['base', 'amount'], 0) > 0 || readLayerNumber(spec.opacity, ['base'], 1) < 1,
    alphaTest: Math.max(0, readLayerNumber(spec.alpha, ['cutoff', 'alphaTest'], 0)),
    wireframe: options.wireframe ?? false,
    side: spec.doubleSided === true ? THREE.DoubleSide : THREE.FrontSide,
    flatShading: spec.flatShading === true,
  });
  if (textures) {
    material.map = textures.albedo;
    material.roughnessMap = textures.roughness;
    material.normalMap = textures.normal;
    material.normalScale.setScalar(Math.max(0.05, readLayerNumber(spec.normal, ['strength', 'amplitude'], 0.35)));
    material.aoMap = textures.ao;
    material.aoMap.channel = 0;
    material.aoMapIntensity = readLayerNumber(spec.ambientOcclusion, ['cavityStrength', 'strength'], 0.35);
    const denseMesh = denseComponent || spec.denseMesh === true || spec.geometryDensity === 'dense' || spec.topologyClass === 'dense';
    const bumpScale = Math.max(0, readLayerNumber(spec.bump, ['amplitude', 'strength'], 0));
    const effectiveBumpScale = denseMesh ? Math.max(0.05, bumpScale) : bumpScale;
    if (effectiveBumpScale > 0) {
      material.bumpMap = textures.height;
      material.bumpScale = effectiveBumpScale;
    }
    const displacementScale = Math.max(0, readLayerNumber(spec.displacement, ['amplitude', 'strength'], 0));
    const effectiveDisplacementScale = denseMesh ? Math.max(0.005, displacementScale) : displacementScale;
    if (effectiveDisplacementScale > 0) {
      material.displacementMap = textures.height;
      material.displacementScale = effectiveDisplacementScale;
      material.displacementBias = -effectiveDisplacementScale * 0.5;
    }
  }
  material.envMapIntensity = readLayerNumber(spec, ['envMapIntensity'], 0.8);
  material.userData.sculptMaterial = spec;
  material.userData.proceduralMapsIndependent = true;
  material.userData.pbrConstraints = { albedoRange: [30, 240], binaryMetalness: true, f0Range: [0.02, 1], iorRange: [1, 2.5] };
  material.userData.pbrTextureSource = textures?.source ?? 'flat-fallback';
  material.userData.referencePbr = spec.referencePbr ?? null;
  material.userData.referenceMaterialId = spec.referenceMaterialId ?? spec.materialReference?.profileId ?? null;
  material.userData.materialEvidence = spec.materialEvidence ?? null;
  material.userData.validationViews = spec.materialReference?.validationViews ?? [];
  material.needsUpdate = true;
  return material;
}

type AttachmentEndpoint = {
  start: THREE.Vector3;
  midpoint: THREE.Vector3;
  quaternion: THREE.Quaternion;
  length: number;
  baseRadius: number;
  endRadius: number;
};

function readVector3(value: unknown, fallback: [number, number, number]): THREE.Vector3 {
  if (Array.isArray(value) && value.length === 3 && value.every((item) => typeof item === 'number')) {
    return new THREE.Vector3(value[0], value[1], value[2]);
  }
  return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function makeAttachmentEndpoint(attachment: unknown): AttachmentEndpoint | null {
  if (!attachment || typeof attachment !== 'object') return null;
  const record = attachment as Record<string, unknown>;
  const start = readVector3(record.localStart, [0, 0, 0]);
  const end = readVector3(record.localEnd, [0, 1, 0]);
  const delta = end.clone().sub(start);
  const length = delta.length();
  if (length <= 0.0001) return null;
  const direction = delta.clone().normalize();
  const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
  const baseRadius = Math.max(0.005, readNumber(record.baseRadius, 0.06));
  const endRadius = Math.max(0.003, readNumber(record.endRadius, baseRadius * 0.55));
  return {
    start,
    midpoint: delta.multiplyScalar(0.5),
    quaternion,
    length,
    baseRadius,
    endRadius,
  };
}

// Generated from ObjectSculptSpec target: Vaga-lume Saloci
// Sculpt build pass: blockout
// This factory is intentionally pass-gated. Finish browser screenshot review before unlocking deeper passes.
export function createVagaLumeSalociModel(options: ProceduralModelOptions = {}): THREE.Group {
  const root = new THREE.Group();
  root.name = "Vaga-lume Saloci";
  root.userData.reconstructionEvidence = {"itemFamily": null, "subtype": null, "componentAdapter": null, "route": null, "exactnessTier": null, "referenceCamera": {"solved": false, "fovDegrees": 40.0, "aspect": 1.0, "orientation": {"yaw": 0.0, "pitch": 0.0, "roll": 0.0}, "positionHint": [0.0, 0.0, 3.0], "note": "For likeness work, solve the reference camera (forge/stage1_intake/solve_camera_pose.py) so the review render aligns with the photo and the reference can be projected. Confirm by overlay review."}, "approximationNotes": []};
  root.userData.materialPipeline = {};
  root.userData.materialReferenceRegistry = null;

  const materialMap: Record<string, THREE.Material> = {};
  materialMap["shell"] = createSculptMaterial(
    "shell",
    {"id": "shell", "name": "shell", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#252124", "color": "#252124", "albedo": {"dominant": "#382924", "secondary": ["#573F36", "#140F0F", "#89614B"], "samplingNotes": "Reference-derived from foreground pixels; de-lit to reduce baked shadows/highlights.", "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\shell\\shell_albedo.png", "url": "shell_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}}, "colorVariation": {"palette": ["#382924", "#573F36", "#140F0F", "#89614B", "#D3996E"], "pattern": "reference-derived pixel palette", "amplitude": 0.234, "heightCorrelation": 0.42}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2.0, 2.0], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2.0, "amplitude": 0.475, "role": "reference-derived broad albedo and height breakup"}, {"id": "meso", "frequency": 14.0, "amplitude": 0.35, "role": "reference-derived cracks, ridges, pores, grain, or leaf clusters"}, {"id": "micro", "frequency": 72.0, "amplitude": 0.14, "role": "reference-derived micro highlight breakup under grazing light"}], "roughness": {"base": 0.767, "variation": 0.206, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\shell\\shell_roughness.png", "url": "shell_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "localResponse": "reference-derived roughness estimate; cavities and textured zones trend rougher, bright highlights trend smoother"}, "metalness": {"base": 0.35, "variation": 0.0}, "normal": {"pattern": "reference-derived height-gradient normal map", "strength": 0.336, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\shell\\shell_normal.png", "url": "shell_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "heightSource": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\shell\\shell_height.png", "url": "shell_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "space": "tangent"}, "bump": {"pattern": "reference-derived height field", "amplitude": 0.069, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\shell\\shell_height.png", "url": "shell_height.png", "channel": "height", "source": "reference-pixel-extraction"}}, "displacement": {"pattern": "none", "amplitude": 0.0, "scale": 1.0, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.38, "contactShadowBias": 0.35, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\shell\\shell_ao.png", "url": "shell_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}, "notes": "Reference-derived cavity estimate from local height minima; verify against grazing-light screenshot."}, "wear": {"edgeWear": 0.0, "scratches": [], "chips": []}, "dirt": {"amount": 0.0, "cavityBias": 0.0, "color": "#2F2A22"}, "localOverrides": [{"id": "pitting", "roughness": 0.42}, {"id": "reference-pbr-pixel-evidence", "type": "material-map-evidence", "evidenceRefs": ["full-object"], "channels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "notes": "Use generated maps as material evidence, then refine after browser screenshot comparison."}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there.", "Reference-derived maps are estimates from image pixels; verify with neutral, grazing, and reference-matched renders.", "Do not treat baked image shadows as final albedo; rerun extraction with a tighter material crop if highlights/shadows pollute the maps."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes.", "finishClass": "candy-coat", "texturePalette": ["#886755", "#60483F", "#433531", "#30292B", "#1E1919"], "proceduralTexture": "gradient-smoke", "clearcoat": {"base": 0.6, "variation": 0.0}, "clearcoatRoughness": {"base": 0.15, "variation": 0.0}, "transmission": {"base": 0.0, "variation": 0.0}, "ior": {"base": 1.5, "value": 1.5}, "envMapIntensity": 0.7, "referencePbr": {"version": "1.0", "sourceImage": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\shell.png", "extractor": "stage1_intake/extract_pbr_evidence.py", "method": "single-image pixel evidence with de-lighting estimate; not photogrammetry", "usable": true, "verdict": "pass", "confidence": 0.909, "estimatedFidelity": 0.909, "targetThreshold": 0.7, "hardLimit": "A single image cannot uniquely recover true albedo/roughness/normal/AO; maps are reference-derived estimates.", "maps": {"albedo": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\shell\\shell_albedo.png", "url": "shell_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}, "roughness": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\shell\\shell_roughness.png", "url": "shell_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "height": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\shell\\shell_height.png", "url": "shell_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "normal": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\shell\\shell_normal.png", "url": "shell_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "ao": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\shell\\shell_ao.png", "url": "shell_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}}, "diagnostics": {"sourceWidth": 90, "sourceHeight": 88, "mapSize": 256, "cropBBoxPixels": {"x": 0, "y": 0, "width": 90, "height": 88}, "mask": {"backgroundColor": "#43363F", "backgroundNoise": 112.752, "transparentPixelFraction": 0.0, "foregroundCoverage": 0.5984}, "mapStats": {"valueRange": 0.5571, "heightP90Gradient": 0.15299, "roughnessBase": 0.767, "roughnessVariation": 0.206, "normalStrength": 0.336, "blurRadius": 5}, "palette": ["#382924", "#573F36", "#140F0F", "#89614B", "#D3996E"]}, "warnings": []}},
    options
  );
  materialMap["copper"] = createSculptMaterial(
    "copper",
    {"id": "copper", "name": "copper", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#9e3916", "color": "#9e3916", "albedo": {"dominant": "#8C1308", "secondary": ["#5A0D09", "#BD2D0E", "#853B30"], "samplingNotes": "Reference-derived from foreground pixels; de-lit to reduce baked shadows/highlights.", "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\copper\\copper_albedo.png", "url": "copper_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}}, "colorVariation": {"palette": ["#8C1308", "#5A0D09", "#BD2D0E", "#853B30", "#D1643D"], "pattern": "reference-derived pixel palette", "amplitude": 0.154, "heightCorrelation": 0.42}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2.0, 2.0], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2.0, "amplitude": 0.409, "role": "reference-derived broad albedo and height breakup"}, {"id": "meso", "frequency": 14.0, "amplitude": 0.35, "role": "reference-derived cracks, ridges, pores, grain, or leaf clusters"}, {"id": "micro", "frequency": 72.0, "amplitude": 0.14, "role": "reference-derived micro highlight breakup under grazing light"}], "roughness": {"base": 0.866, "variation": 0.151, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\copper\\copper_roughness.png", "url": "copper_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "localResponse": "reference-derived roughness estimate; cavities and textured zones trend rougher, bright highlights trend smoother"}, "metalness": {"base": 0.35, "variation": 0.0}, "normal": {"pattern": "reference-derived height-gradient normal map", "strength": 0.404, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\copper\\copper_normal.png", "url": "copper_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "heightSource": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\copper\\copper_height.png", "url": "copper_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "space": "tangent"}, "bump": {"pattern": "reference-derived height field", "amplitude": 0.08, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\copper\\copper_height.png", "url": "copper_height.png", "channel": "height", "source": "reference-pixel-extraction"}}, "displacement": {"pattern": "none", "amplitude": 0.0, "scale": 1.0, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.38, "contactShadowBias": 0.35, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\copper\\copper_ao.png", "url": "copper_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}, "notes": "Reference-derived cavity estimate from local height minima; verify against grazing-light screenshot."}, "wear": {"edgeWear": 0.0, "scratches": [], "chips": []}, "dirt": {"amount": 0.0, "cavityBias": 0.0, "color": "#2F2A22"}, "localOverrides": [{"id": "center", "roughness": 0.4}, {"id": "reference-pbr-pixel-evidence", "type": "material-map-evidence", "evidenceRefs": ["full-object"], "channels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "notes": "Use generated maps as material evidence, then refine after browser screenshot comparison."}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there.", "Reference-derived maps are estimates from image pixels; verify with neutral, grazing, and reference-matched renders.", "Do not treat baked image shadows as final albedo; rerun extraction with a tighter material crop if highlights/shadows pollute the maps."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes.", "finishClass": "candy-coat", "texturePalette": ["#CF4116", "#A21E09", "#831A0F", "#7D2415", "#7A342A"], "proceduralTexture": "gradient-smoke", "clearcoat": {"base": 0.6, "variation": 0.0}, "clearcoatRoughness": {"base": 0.15, "variation": 0.0}, "transmission": {"base": 0.0, "variation": 0.0}, "ior": {"base": 1.5, "value": 1.5}, "envMapIntensity": 0.7, "referencePbr": {"version": "1.0", "sourceImage": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\copper.png", "extractor": "stage1_intake/extract_pbr_evidence.py", "method": "single-image pixel evidence with de-lighting estimate; not photogrammetry", "usable": true, "verdict": "pass", "confidence": 0.801, "estimatedFidelity": 0.801, "targetThreshold": 0.7, "hardLimit": "A single image cannot uniquely recover true albedo/roughness/normal/AO; maps are reference-derived estimates.", "maps": {"albedo": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\copper\\copper_albedo.png", "url": "copper_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}, "roughness": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\copper\\copper_roughness.png", "url": "copper_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "height": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\copper\\copper_height.png", "url": "copper_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "normal": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\copper\\copper_normal.png", "url": "copper_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "ao": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\copper\\copper_ao.png", "url": "copper_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}}, "diagnostics": {"sourceWidth": 40, "sourceHeight": 50, "mapSize": 256, "cropBBoxPixels": {"x": 0, "y": 0, "width": 40, "height": 50}, "mask": {"backgroundColor": "#C3350D", "backgroundNoise": 101.877, "transparentPixelFraction": 0.0, "foregroundCoverage": 1.0}, "mapStats": {"valueRange": 0.3673, "heightP90Gradient": 0.21183, "roughnessBase": 0.866, "roughnessVariation": 0.151, "normalStrength": 0.404, "blurRadius": 5}, "palette": ["#8C1308", "#5A0D09", "#BD2D0E", "#853B30", "#D1643D"]}, "warnings": ["image is not clearly isolated from background; using most pixels as material evidence", "object/background separation is weak"]}},
    options
  );
  materialMap["eye"] = createSculptMaterial(
    "eye",
    {"id": "eye", "name": "eye", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#14131b", "color": "#14131b", "albedo": {"dominant": "#050303", "secondary": ["#030102", "#0A0606", "#110C09"], "samplingNotes": "Reference-derived from foreground pixels; de-lit to reduce baked shadows/highlights.", "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\eye\\eye_albedo.png", "url": "eye_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}}, "colorVariation": {"palette": ["#050303", "#030102", "#0A0606", "#110C09", "#21180B"], "pattern": "reference-derived pixel palette", "amplitude": 0.08, "heightCorrelation": 0.42}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2.0, 2.0], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2.0, "amplitude": 0.316, "role": "reference-derived broad albedo and height breakup"}, {"id": "meso", "frequency": 14.0, "amplitude": 0.35, "role": "reference-derived cracks, ridges, pores, grain, or leaf clusters"}, {"id": "micro", "frequency": 72.0, "amplitude": 0.14, "role": "reference-derived micro highlight breakup under grazing light"}], "roughness": {"base": 0.713, "variation": 0.102, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\eye\\eye_roughness.png", "url": "eye_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "localResponse": "reference-derived roughness estimate; cavities and textured zones trend rougher, bright highlights trend smoother"}, "metalness": {"base": 0.0, "variation": 0.0}, "normal": {"pattern": "reference-derived height-gradient normal map", "strength": 0.22, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\eye\\eye_normal.png", "url": "eye_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "heightSource": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\eye\\eye_height.png", "url": "eye_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "space": "tangent"}, "bump": {"pattern": "reference-derived height field", "amplitude": 0.024, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\eye\\eye_height.png", "url": "eye_height.png", "channel": "height", "source": "reference-pixel-extraction"}}, "displacement": {"pattern": "none", "amplitude": 0.0, "scale": 1.0, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.38, "contactShadowBias": 0.35, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\eye\\eye_ao.png", "url": "eye_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}, "notes": "Reference-derived cavity estimate from local height minima; verify against grazing-light screenshot."}, "wear": {"edgeWear": 0.0, "scratches": [], "chips": []}, "dirt": {"amount": 0.0, "cavityBias": 0.0, "color": "#2F2A22"}, "localOverrides": [{"id": "gloss", "roughness": 0.12}, {"id": "reference-pbr-pixel-evidence", "type": "material-map-evidence", "evidenceRefs": ["full-object"], "channels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "notes": "Use generated maps as material evidence, then refine after browser screenshot comparison."}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there.", "Reference-derived maps are estimates from image pixels; verify with neutral, grazing, and reference-matched renders.", "Do not treat baked image shadows as final albedo; rerun extraction with a tighter material crop if highlights/shadows pollute the maps."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes.", "finishClass": "painted-metal", "texturePalette": ["#110E0E", "#070405", "#030102", "#0B0604", "#1F1405"], "proceduralTexture": "flat-clearcoat", "clearcoat": {"base": 1.0, "variation": 0.0}, "clearcoatRoughness": {"base": 0.05, "variation": 0.0}, "transmission": {"base": 0.0, "variation": 0.0}, "ior": {"base": 1.5, "value": 1.5}, "envMapIntensity": 1.0, "referencePbr": {"version": "1.0", "sourceImage": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\eye.png", "extractor": "stage1_intake/extract_pbr_evidence.py", "method": "single-image pixel evidence with de-lighting estimate; not photogrammetry", "usable": true, "verdict": "pass", "confidence": 0.751, "estimatedFidelity": 0.751, "targetThreshold": 0.7, "hardLimit": "A single image cannot uniquely recover true albedo/roughness/normal/AO; maps are reference-derived estimates.", "maps": {"albedo": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\eye\\eye_albedo.png", "url": "eye_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}, "roughness": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\eye\\eye_roughness.png", "url": "eye_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "height": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\eye\\eye_height.png", "url": "eye_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "normal": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\eye\\eye_normal.png", "url": "eye_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "ao": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\eye\\eye_ao.png", "url": "eye_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}}, "diagnostics": {"sourceWidth": 22, "sourceHeight": 25, "mapSize": 256, "cropBBoxPixels": {"x": 0, "y": 0, "width": 22, "height": 25}, "mask": {"backgroundColor": "#120C0F", "backgroundNoise": 22.825, "transparentPixelFraction": 0.0, "foregroundCoverage": 0.96}, "mapStats": {"valueRange": 0.1032, "heightP90Gradient": 0.0543, "roughnessBase": 0.713, "roughnessVariation": 0.102, "normalStrength": 0.22, "blurRadius": 5}, "palette": ["#050303", "#030102", "#0A0606", "#110C09", "#21180B"]}, "warnings": ["image is not clearly isolated from background; using most pixels as material evidence", "object/background separation is weak", "low value range weakens height/roughness inference"]}},
    options
  );
  materialMap["membrane"] = createSculptMaterial(
    "membrane",
    {"id": "membrane", "name": "membrane", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#86624a", "color": "#86624a", "albedo": {"dominant": "#2C2B1E", "secondary": ["#393422", "#2B1C0B", "#7A5B32"], "samplingNotes": "Reference-derived from foreground pixels; de-lit to reduce baked shadows/highlights.", "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\membrane\\membrane_albedo.png", "url": "membrane_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}}, "colorVariation": {"palette": ["#2C2B1E", "#393422", "#2B1C0B", "#7A5B32", "#BF9250"], "pattern": "reference-derived pixel palette", "amplitude": 0.162, "heightCorrelation": 0.42}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2.0, 2.0], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2.0, "amplitude": 0.415, "role": "reference-derived broad albedo and height breakup"}, {"id": "meso", "frequency": 14.0, "amplitude": 0.35, "role": "reference-derived cracks, ridges, pores, grain, or leaf clusters"}, {"id": "micro", "frequency": 72.0, "amplitude": 0.14, "role": "reference-derived micro highlight breakup under grazing light"}], "roughness": {"base": 0.721, "variation": 0.202, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\membrane\\membrane_roughness.png", "url": "membrane_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "localResponse": "reference-derived roughness estimate; cavities and textured zones trend rougher, bright highlights trend smoother"}, "metalness": {"base": 0.0, "variation": 0.0}, "normal": {"pattern": "reference-derived height-gradient normal map", "strength": 0.381, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\membrane\\membrane_normal.png", "url": "membrane_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "heightSource": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\membrane\\membrane_height.png", "url": "membrane_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "space": "tangent"}, "bump": {"pattern": "reference-derived height field", "amplitude": 0.08, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\membrane\\membrane_height.png", "url": "membrane_height.png", "channel": "height", "source": "reference-pixel-extraction"}}, "displacement": {"pattern": "none", "amplitude": 0.0, "scale": 1.0, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.38, "contactShadowBias": 0.35, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\membrane\\membrane_ao.png", "url": "membrane_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}, "notes": "Reference-derived cavity estimate from local height minima; verify against grazing-light screenshot."}, "wear": {"edgeWear": 0.0, "scratches": [], "chips": []}, "dirt": {"amount": 0.0, "cavityBias": 0.0, "color": "#2F2A22"}, "localOverrides": [{"id": "reference-pbr-pixel-evidence", "type": "material-map-evidence", "evidenceRefs": ["full-object"], "channels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "notes": "Use generated maps as material evidence, then refine after browser screenshot comparison."}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there.", "Reference-derived maps are estimates from image pixels; verify with neutral, grazing, and reference-matched renders.", "Do not treat baked image shadows as final albedo; rerun extraction with a tighter material crop if highlights/shadows pollute the maps."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes.", "opacity": 0.43, "transparent": true, "finishClass": "painted-metal", "texturePalette": ["#352F1F", "#3C311D", "#3F3621", "#3D3621", "#54482C"], "proceduralTexture": "flat-clearcoat", "clearcoat": {"base": 1.0, "variation": 0.0}, "clearcoatRoughness": {"base": 0.05, "variation": 0.0}, "transmission": {"base": 0.0, "variation": 0.0}, "ior": {"base": 1.5, "value": 1.5}, "envMapIntensity": 1.0, "referencePbr": {"version": "1.0", "sourceImage": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\membrane.png", "extractor": "stage1_intake/extract_pbr_evidence.py", "method": "single-image pixel evidence with de-lighting estimate; not photogrammetry", "usable": true, "verdict": "pass", "confidence": 0.806, "estimatedFidelity": 0.806, "targetThreshold": 0.7, "hardLimit": "A single image cannot uniquely recover true albedo/roughness/normal/AO; maps are reference-derived estimates.", "maps": {"albedo": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\membrane\\membrane_albedo.png", "url": "membrane_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}, "roughness": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\membrane\\membrane_roughness.png", "url": "membrane_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "height": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\membrane\\membrane_height.png", "url": "membrane_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "normal": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\membrane\\membrane_normal.png", "url": "membrane_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "ao": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\membrane\\membrane_ao.png", "url": "membrane_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}}, "diagnostics": {"sourceWidth": 28, "sourceHeight": 46, "mapSize": 256, "cropBBoxPixels": {"x": 0, "y": 0, "width": 28, "height": 46}, "mask": {"backgroundColor": "#393522", "backgroundNoise": 31.448, "transparentPixelFraction": 0.0, "foregroundCoverage": 1.0}, "mapStats": {"valueRange": 0.3854, "heightP90Gradient": 0.19209, "roughnessBase": 0.721, "roughnessVariation": 0.202, "normalStrength": 0.381, "blurRadius": 5}, "palette": ["#2C2B1E", "#393422", "#2B1C0B", "#7A5B32", "#BF9250"]}, "warnings": ["image is not clearly isolated from background; using most pixels as material evidence", "object/background separation is weak"]}},
    options
  );
  materialMap["vein"] = createSculptMaterial(
    "vein",
    {"id": "vein", "name": "vein", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#9d6737", "color": "#9d6737", "albedo": {"dominant": "#2C2B1D", "secondary": ["#313021", "#252316", "#3F3B29"], "samplingNotes": "Reference-derived from foreground pixels; de-lit to reduce baked shadows/highlights.", "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\vein\\vein_albedo.png", "url": "vein_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}}, "colorVariation": {"palette": ["#2C2B1D", "#313021", "#252316", "#3F3B29", "#5A513B"], "pattern": "reference-derived pixel palette", "amplitude": 0.08, "heightCorrelation": 0.42}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2.0, 2.0], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2.0, "amplitude": 0.318, "role": "reference-derived broad albedo and height breakup"}, {"id": "meso", "frequency": 14.0, "amplitude": 0.35, "role": "reference-derived cracks, ridges, pores, grain, or leaf clusters"}, {"id": "micro", "frequency": 72.0, "amplitude": 0.14, "role": "reference-derived micro highlight breakup under grazing light"}], "roughness": {"base": 0.741, "variation": 0.192, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\vein\\vein_roughness.png", "url": "vein_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "localResponse": "reference-derived roughness estimate; cavities and textured zones trend rougher, bright highlights trend smoother"}, "metalness": {"base": 0.0, "variation": 0.0}, "normal": {"pattern": "reference-derived height-gradient normal map", "strength": 0.332, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\vein\\vein_normal.png", "url": "vein_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "heightSource": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\vein\\vein_height.png", "url": "vein_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "space": "tangent"}, "bump": {"pattern": "reference-derived height field", "amplitude": 0.068, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\vein\\vein_height.png", "url": "vein_height.png", "channel": "height", "source": "reference-pixel-extraction"}}, "displacement": {"pattern": "none", "amplitude": 0.0, "scale": 1.0, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.38, "contactShadowBias": 0.35, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\vein\\vein_ao.png", "url": "vein_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}, "notes": "Reference-derived cavity estimate from local height minima; verify against grazing-light screenshot."}, "wear": {"edgeWear": 0.0, "scratches": [], "chips": []}, "dirt": {"amount": 0.0, "cavityBias": 0.0, "color": "#2F2A22"}, "localOverrides": [{"id": "reference-pbr-pixel-evidence", "type": "material-map-evidence", "evidenceRefs": ["full-object"], "channels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "notes": "Use generated maps as material evidence, then refine after browser screenshot comparison."}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there.", "Reference-derived maps are estimates from image pixels; verify with neutral, grazing, and reference-matched renders.", "Do not treat baked image shadows as final albedo; rerun extraction with a tighter material crop if highlights/shadows pollute the maps."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes.", "finishClass": "painted-metal", "texturePalette": ["#302E20", "#302D1F", "#302E1F", "#312F20", "#333223"], "proceduralTexture": "flat-clearcoat", "clearcoat": {"base": 1.0, "variation": 0.0}, "clearcoatRoughness": {"base": 0.05, "variation": 0.0}, "transmission": {"base": 0.0, "variation": 0.0}, "ior": {"base": 1.5, "value": 1.5}, "envMapIntensity": 1.0, "referencePbr": {"version": "1.0", "sourceImage": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\vein.png", "extractor": "stage1_intake/extract_pbr_evidence.py", "method": "single-image pixel evidence with de-lighting estimate; not photogrammetry", "usable": true, "verdict": "pass", "confidence": 0.751, "estimatedFidelity": 0.751, "targetThreshold": 0.7, "hardLimit": "A single image cannot uniquely recover true albedo/roughness/normal/AO; maps are reference-derived estimates.", "maps": {"albedo": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\vein\\vein_albedo.png", "url": "vein_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}, "roughness": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\vein\\vein_roughness.png", "url": "vein_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "height": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\vein\\vein_height.png", "url": "vein_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "normal": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\vein\\vein_normal.png", "url": "vein_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "ao": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\vein\\vein_ao.png", "url": "vein_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}}, "diagnostics": {"sourceWidth": 14, "sourceHeight": 18, "mapSize": 256, "cropBBoxPixels": {"x": 0, "y": 0, "width": 14, "height": 18}, "mask": {"backgroundColor": "#2E2D20", "backgroundNoise": 6.0, "transparentPixelFraction": 0.0, "foregroundCoverage": 1.0}, "mapStats": {"valueRange": 0.1095, "heightP90Gradient": 0.1503, "roughnessBase": 0.741, "roughnessVariation": 0.192, "normalStrength": 0.332, "blurRadius": 5}, "palette": ["#2C2B1D", "#313021", "#252316", "#3F3B29", "#5A513B"]}, "warnings": ["image is not clearly isolated from background; using most pixels as material evidence", "object/background separation is weak", "low value range weakens height/roughness inference"]}},
    options
  );
  materialMap["limb"] = createSculptMaterial(
    "limb",
    {"id": "limb", "name": "limb", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#58402d", "color": "#58402d", "albedo": {"dominant": "#030202", "secondary": ["#532603", "#0B0603", "#9D5606"], "samplingNotes": "Reference-derived from foreground pixels; de-lit to reduce baked shadows/highlights.", "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\limb\\limb_albedo.png", "url": "limb_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}}, "colorVariation": {"palette": ["#030202", "#532603", "#0B0603", "#9D5606", "#241003"], "pattern": "reference-derived pixel palette", "amplitude": 0.164, "heightCorrelation": 0.42}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2.0, 2.0], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2.0, "amplitude": 0.417, "role": "reference-derived broad albedo and height breakup"}, {"id": "meso", "frequency": 14.0, "amplitude": 0.35, "role": "reference-derived cracks, ridges, pores, grain, or leaf clusters"}, {"id": "micro", "frequency": 72.0, "amplitude": 0.14, "role": "reference-derived micro highlight breakup under grazing light"}], "roughness": {"base": 0.686, "variation": 0.085, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\limb\\limb_roughness.png", "url": "limb_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "localResponse": "reference-derived roughness estimate; cavities and textured zones trend rougher, bright highlights trend smoother"}, "metalness": {"base": 0.0, "variation": 0.0}, "normal": {"pattern": "reference-derived height-gradient normal map", "strength": 0.222, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\limb\\limb_normal.png", "url": "limb_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "heightSource": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\limb\\limb_height.png", "url": "limb_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "space": "tangent"}, "bump": {"pattern": "reference-derived height field", "amplitude": 0.025, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\limb\\limb_height.png", "url": "limb_height.png", "channel": "height", "source": "reference-pixel-extraction"}}, "displacement": {"pattern": "none", "amplitude": 0.0, "scale": 1.0, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.38, "contactShadowBias": 0.35, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\limb\\limb_ao.png", "url": "limb_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}, "notes": "Reference-derived cavity estimate from local height minima; verify against grazing-light screenshot."}, "wear": {"edgeWear": 0.0, "scratches": [], "chips": []}, "dirt": {"amount": 0.0, "cavityBias": 0.0, "color": "#2F2A22"}, "localOverrides": [{"id": "reference-pbr-pixel-evidence", "type": "material-map-evidence", "evidenceRefs": ["full-object"], "channels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "notes": "Use generated maps as material evidence, then refine after browser screenshot comparison."}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there.", "Reference-derived maps are estimates from image pixels; verify with neutral, grazing, and reference-matched renders.", "Do not treat baked image shadows as final albedo; rerun extraction with a tighter material crop if highlights/shadows pollute the maps."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes.", "finishClass": "painted-metal", "texturePalette": ["#4C2704", "#351B02", "#211303", "#020202", "#010102"], "proceduralTexture": "flat-clearcoat", "clearcoat": {"base": 1.0, "variation": 0.0}, "clearcoatRoughness": {"base": 0.05, "variation": 0.0}, "transmission": {"base": 0.0, "variation": 0.0}, "ior": {"base": 1.5, "value": 1.5}, "envMapIntensity": 1.0, "referencePbr": {"version": "1.0", "sourceImage": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\limb.png", "extractor": "stage1_intake/extract_pbr_evidence.py", "method": "single-image pixel evidence with de-lighting estimate; not photogrammetry", "usable": true, "verdict": "pass", "confidence": 0.856, "estimatedFidelity": 0.856, "targetThreshold": 0.7, "hardLimit": "A single image cannot uniquely recover true albedo/roughness/normal/AO; maps are reference-derived estimates.", "maps": {"albedo": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\limb\\limb_albedo.png", "url": "limb_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}, "roughness": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\limb\\limb_roughness.png", "url": "limb_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "height": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\limb\\limb_height.png", "url": "limb_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "normal": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\limb\\limb_normal.png", "url": "limb_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "ao": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\limb\\limb_ao.png", "url": "limb_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}}, "diagnostics": {"sourceWidth": 18, "sourceHeight": 15, "mapSize": 256, "cropBBoxPixels": {"x": 0, "y": 0, "width": 18, "height": 15}, "mask": {"backgroundColor": "#040303", "backgroundNoise": 34.264, "transparentPixelFraction": 0.0, "foregroundCoverage": 0.8667}, "mapStats": {"valueRange": 0.3901, "heightP90Gradient": 0.05568, "roughnessBase": 0.686, "roughnessVariation": 0.085, "normalStrength": 0.222, "blurRadius": 5}, "palette": ["#030202", "#532603", "#0B0603", "#9D5606", "#241003"]}, "warnings": []}},
    options
  );
  materialMap["lantern"] = createSculptMaterial(
    "lantern",
    {"id": "lantern", "name": "lantern", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#abcf23", "color": "#abcf23", "albedo": {"dominant": "#F0F408", "secondary": ["#CCCC02", "#E0E303", "#838100"], "samplingNotes": "Reference-derived from foreground pixels; de-lit to reduce baked shadows/highlights.", "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\lantern\\lantern_albedo.png", "url": "lantern_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}}, "colorVariation": {"palette": ["#F0F408", "#CCCC02", "#E0E303", "#838100", "#B2B001"], "pattern": "reference-derived pixel palette", "amplitude": 0.194, "heightCorrelation": 0.42}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2.0, 2.0], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2.0, "amplitude": 0.442, "role": "reference-derived broad albedo and height breakup"}, {"id": "meso", "frequency": 14.0, "amplitude": 0.35, "role": "reference-derived cracks, ridges, pores, grain, or leaf clusters"}, {"id": "micro", "frequency": 72.0, "amplitude": 0.14, "role": "reference-derived micro highlight breakup under grazing light"}], "roughness": {"base": 0.722, "variation": 0.113, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\lantern\\lantern_roughness.png", "url": "lantern_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "localResponse": "reference-derived roughness estimate; cavities and textured zones trend rougher, bright highlights trend smoother"}, "metalness": {"base": 0.0, "variation": 0.0}, "normal": {"pattern": "reference-derived height-gradient normal map", "strength": 0.226, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\lantern\\lantern_normal.png", "url": "lantern_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "heightSource": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\lantern\\lantern_height.png", "url": "lantern_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "space": "tangent"}, "bump": {"pattern": "reference-derived height field", "amplitude": 0.027, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\lantern\\lantern_height.png", "url": "lantern_height.png", "channel": "height", "source": "reference-pixel-extraction"}}, "displacement": {"pattern": "none", "amplitude": 0.0, "scale": 1.0, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.38, "contactShadowBias": 0.35, "map": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\lantern\\lantern_ao.png", "url": "lantern_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}, "notes": "Reference-derived cavity estimate from local height minima; verify against grazing-light screenshot."}, "wear": {"edgeWear": 0.0, "scratches": [], "chips": []}, "dirt": {"amount": 0.0, "cavityBias": 0.0, "color": "#2F2A22"}, "localOverrides": [{"id": "reference-pbr-pixel-evidence", "type": "material-map-evidence", "evidenceRefs": ["full-object"], "channels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "notes": "Use generated maps as material evidence, then refine after browser screenshot comparison."}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there.", "Reference-derived maps are estimates from image pixels; verify with neutral, grazing, and reference-matched renders.", "Do not treat baked image shadows as final albedo; rerun extraction with a tighter material crop if highlights/shadows pollute the maps."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes.", "emissive": "#ccff33", "emissiveIntensity": 1.4, "finishClass": "painted-metal", "texturePalette": ["#6E6D00", "#B6B402", "#C4C408", "#E0E302", "#F5F903"], "proceduralTexture": "flat-clearcoat", "clearcoat": {"base": 1.0, "variation": 0.0}, "clearcoatRoughness": {"base": 0.05, "variation": 0.0}, "transmission": {"base": 0.0, "variation": 0.0}, "ior": {"base": 1.5, "value": 1.5}, "envMapIntensity": 1.0, "referencePbr": {"version": "1.0", "sourceImage": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\lantern.png", "extractor": "stage1_intake/extract_pbr_evidence.py", "method": "single-image pixel evidence with de-lighting estimate; not photogrammetry", "usable": true, "verdict": "pass", "confidence": 0.825, "estimatedFidelity": 0.825, "targetThreshold": 0.7, "hardLimit": "A single image cannot uniquely recover true albedo/roughness/normal/AO; maps are reference-derived estimates.", "maps": {"albedo": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\lantern\\lantern_albedo.png", "url": "lantern_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}, "roughness": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\lantern\\lantern_roughness.png", "url": "lantern_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "height": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\lantern\\lantern_height.png", "url": "lantern_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "normal": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\lantern\\lantern_normal.png", "url": "lantern_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "ao": {"path": "C:\\Users\\USUARIO\\OneDrive\\Documentos\\ChatGPT\\Saloci Website\\.img2threejs\\materials\\lantern\\lantern_ao.png", "url": "lantern_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}}, "diagnostics": {"sourceWidth": 72, "sourceHeight": 75, "mapSize": 256, "cropBBoxPixels": {"x": 0, "y": 0, "width": 72, "height": 75}, "mask": {"backgroundColor": "#F6F502", "backgroundNoise": 171.129, "transparentPixelFraction": 0.0, "foregroundCoverage": 0.9993}, "mapStats": {"valueRange": 0.4627, "heightP90Gradient": 0.0594, "roughnessBase": 0.722, "roughnessVariation": 0.113, "normalStrength": 0.226, "blurRadius": 5}, "palette": ["#F0F408", "#CCCC02", "#E0E303", "#838100", "#B2B001"]}, "warnings": ["image is not clearly isolated from background; using most pixels as material evidence", "object/background separation is weak"]}},
    options
  );

  const nodes: Record<string, THREE.Object3D> = { root };
  const meshes: Record<string, THREE.Mesh> = {};
  const sockets: Record<string, THREE.Object3D> = {};
  const colliders: Record<string, unknown> = {};
  const destructionGroups: Record<string, THREE.Object3D[]> = {};

  const endpoint_root_0 = makeAttachmentEndpoint(null);
  const node_root_0 = new THREE.Group();
  node_root_0.name = "root__pivot";
  node_root_0.scale.set(1, 1, 1);
  if (endpoint_root_0) {
    node_root_0.position.copy(endpoint_root_0.start);
    node_root_0.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_root_0.position.set(0.0, 0.0, 0.0);
    node_root_0.rotation.set(0.0, 0.0, 0.0);
  }
  node_root_0.userData.sculptComponent = {"id": "root", "name": "root", "level": "macro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 0.8, "height": 0.85, "depth": 0.55, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.8, 0.85, 0.55]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_root_0.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}};
  (nodes["root"] ?? root).add(node_root_0);
  nodes["root"] = node_root_0;
  const mesh_root_0Geometry = endpoint_root_0
    ? new THREE.CylinderGeometry(endpoint_root_0.endRadius, endpoint_root_0.baseRadius, endpoint_root_0.length, 16, 6)
    : new THREE.SphereGeometry(0.5, 32, 20);
  if (!endpoint_root_0) {
    mesh_root_0Geometry.scale(0.8, 0.85, 0.55);
  }
  const mesh_root_0 = new THREE.Mesh(
    mesh_root_0Geometry,
    materialMap["shell"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_root_0.name = "root";
  if (endpoint_root_0) {
    mesh_root_0.position.copy(endpoint_root_0.midpoint);
    mesh_root_0.quaternion.copy(endpoint_root_0.quaternion);
  }
  mesh_root_0.castShadow = options.castShadow ?? true;
  mesh_root_0.receiveShadow = options.receiveShadow ?? true;
  mesh_root_0.userData.sculptComponent = {"id": "root", "name": "root", "level": "macro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": null, "attachment": null, "dimensions": {"width": 0.8, "height": 0.85, "depth": 0.55, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.8, 0.85, 0.55]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_root_0.add(mesh_root_0);
  meshes["root"] = mesh_root_0;
  colliders["root"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_root_0);

  const endpoint_head_1 = makeAttachmentEndpoint(null);
  const node_head_1 = new THREE.Group();
  node_head_1.name = "head__pivot";
  node_head_1.scale.set(1, 1, 1);
  if (endpoint_head_1) {
    node_head_1.position.copy(endpoint_head_1.start);
    node_head_1.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_head_1.position.set(0.0, 0.81, 0.03);
    node_head_1.rotation.set(0.0, 0.0, 0.0);
  }
  node_head_1.userData.sculptComponent = {"id": "head", "name": "head", "level": "macro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.63, "height": 0.49, "depth": 0.48, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, 0.81, 0.03], "rotation": [0, 0, 0], "scale": [0.63, 0.49, 0.48]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "head", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_head_1.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "head", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}};
  (nodes["root"] ?? root).add(node_head_1);
  nodes["head"] = node_head_1;
  const mesh_head_1Geometry = endpoint_head_1
    ? new THREE.CylinderGeometry(endpoint_head_1.endRadius, endpoint_head_1.baseRadius, endpoint_head_1.length, 16, 6)
    : new THREE.SphereGeometry(0.5, 32, 20);
  if (!endpoint_head_1) {
    mesh_head_1Geometry.scale(0.63, 0.49, 0.48);
  }
  const mesh_head_1 = new THREE.Mesh(
    mesh_head_1Geometry,
    materialMap["shell"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_head_1.name = "head";
  if (endpoint_head_1) {
    mesh_head_1.position.copy(endpoint_head_1.midpoint);
    mesh_head_1.quaternion.copy(endpoint_head_1.quaternion);
  }
  mesh_head_1.castShadow = options.castShadow ?? true;
  mesh_head_1.receiveShadow = options.receiveShadow ?? true;
  mesh_head_1.userData.sculptComponent = {"id": "head", "name": "head", "level": "macro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.63, "height": 0.49, "depth": 0.48, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, 0.81, 0.03], "rotation": [0, 0, 0], "scale": [0.63, 0.49, 0.48]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "head", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_head_1.add(mesh_head_1);
  meshes["head"] = mesh_head_1;
  colliders["head"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["head"] ??= [];
  destructionGroups["head"].push(node_head_1);

  const endpoint_pronotum_2 = makeAttachmentEndpoint(null);
  const node_pronotum_2 = new THREE.Group();
  node_pronotum_2.name = "pronotum__pivot";
  node_pronotum_2.scale.set(1, 1, 1);
  if (endpoint_pronotum_2) {
    node_pronotum_2.position.copy(endpoint_pronotum_2.start);
    node_pronotum_2.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_pronotum_2.position.set(0.0, 0.55, 0.16);
    node_pronotum_2.rotation.set(0.0, 0.0, 0.0);
  }
  node_pronotum_2.userData.sculptComponent = {"id": "pronotum", "name": "pronotum", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, -0.26, 0], "rx": 0, "rz": 0, "twist": 0}, {"position": [0, -0.235, 0.015], "rx": 0.32, "rz": 0.115, "twist": 0}, {"position": [0, -0.16, 0.02], "rx": 0.425, "rz": 0.17, "twist": 0}, {"position": [0, -0.015, 0.035], "rx": 0.39, "rz": 0.19, "twist": 0}, {"position": [0, 0.115, 0.045], "rx": 0.325, "rz": 0.155, "twist": 0}, {"position": [0, 0.205, 0.035], "rx": 0.23, "rz": 0.085, "twist": 0}, {"position": [0, 0.24, 0.015], "rx": 0, "rz": 0, "twist": 0}], "radialSegments": 28, "capEnds": true}}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.85, "height": 0.5, "depth": 0.38, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, 0.55, 0.16], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "pronotum", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "copper"}}, "material": "copper", "materialLayers": ["copper"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "lip", "type": "linework", "description": "Fine raised perimeter around the copper cuticle"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(158, 57, 22, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_pronotum_2.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "pronotum", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "copper"}};
  (nodes["root"] ?? root).add(node_pronotum_2);
  nodes["pronotum"] = node_pronotum_2;
  const mesh_pronotum_2Geometry = endpoint_pronotum_2
    ? new THREE.CylinderGeometry(endpoint_pronotum_2.endRadius, endpoint_pronotum_2.baseRadius, endpoint_pronotum_2.length, 16, 6)
    : buildTaperedSweepGeometry({"stations": [{"position": [0, -0.26, 0], "rx": 0, "rz": 0, "twist": 0}, {"position": [0, -0.235, 0.015], "rx": 0.32, "rz": 0.115, "twist": 0}, {"position": [0, -0.16, 0.02], "rx": 0.425, "rz": 0.17, "twist": 0}, {"position": [0, -0.015, 0.035], "rx": 0.39, "rz": 0.19, "twist": 0}, {"position": [0, 0.115, 0.045], "rx": 0.325, "rz": 0.155, "twist": 0}, {"position": [0, 0.205, 0.035], "rx": 0.23, "rz": 0.085, "twist": 0}, {"position": [0, 0.24, 0.015], "rx": 0, "rz": 0, "twist": 0}], "radialSegments": 28, "capEnds": true});
  if (!endpoint_pronotum_2) {
    mesh_pronotum_2Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_pronotum_2 = new THREE.Mesh(
    mesh_pronotum_2Geometry,
    materialMap["copper"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_pronotum_2.name = "pronotum";
  if (endpoint_pronotum_2) {
    mesh_pronotum_2.position.copy(endpoint_pronotum_2.midpoint);
    mesh_pronotum_2.quaternion.copy(endpoint_pronotum_2.quaternion);
  }
  mesh_pronotum_2.castShadow = options.castShadow ?? true;
  mesh_pronotum_2.receiveShadow = options.receiveShadow ?? true;
  mesh_pronotum_2.userData.sculptComponent = {"id": "pronotum", "name": "pronotum", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, -0.26, 0], "rx": 0, "rz": 0, "twist": 0}, {"position": [0, -0.235, 0.015], "rx": 0.32, "rz": 0.115, "twist": 0}, {"position": [0, -0.16, 0.02], "rx": 0.425, "rz": 0.17, "twist": 0}, {"position": [0, -0.015, 0.035], "rx": 0.39, "rz": 0.19, "twist": 0}, {"position": [0, 0.115, 0.045], "rx": 0.325, "rz": 0.155, "twist": 0}, {"position": [0, 0.205, 0.035], "rx": 0.23, "rz": 0.085, "twist": 0}, {"position": [0, 0.24, 0.015], "rx": 0, "rz": 0, "twist": 0}], "radialSegments": 28, "capEnds": true}}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.85, "height": 0.5, "depth": 0.38, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, 0.55, 0.16], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "pronotum", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "copper"}}, "material": "copper", "materialLayers": ["copper"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "lip", "type": "linework", "description": "Fine raised perimeter around the copper cuticle"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(158, 57, 22, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_pronotum_2.add(mesh_pronotum_2);
  meshes["pronotum"] = mesh_pronotum_2;
  colliders["pronotum"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["pronotum"] ??= [];
  destructionGroups["pronotum"].push(node_pronotum_2);

  const endpoint_abdomen_3 = makeAttachmentEndpoint(null);
  const node_abdomen_3 = new THREE.Group();
  node_abdomen_3.name = "abdomen__pivot";
  node_abdomen_3.scale.set(1, 1, 1);
  if (endpoint_abdomen_3) {
    node_abdomen_3.position.copy(endpoint_abdomen_3.start);
    node_abdomen_3.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_abdomen_3.position.set(0.0, -0.92, -0.03);
    node_abdomen_3.rotation.set(0.0, 0.0, 0.0);
  }
  node_abdomen_3.userData.sculptComponent = {"id": "abdomen", "name": "abdomen", "level": "macro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.63, "height": 1.66, "depth": 0.39, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, -0.92, -0.03], "rotation": [0, 0, 0], "scale": [0.63, 1.66, 0.39]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "abdomen", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "plates", "type": "linework", "description": "Overlapping transverse chitin plates"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_abdomen_3.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "abdomen", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}};
  (nodes["root"] ?? root).add(node_abdomen_3);
  nodes["abdomen"] = node_abdomen_3;
  const mesh_abdomen_3Geometry = endpoint_abdomen_3
    ? new THREE.CylinderGeometry(endpoint_abdomen_3.endRadius, endpoint_abdomen_3.baseRadius, endpoint_abdomen_3.length, 16, 6)
    : new THREE.SphereGeometry(0.5, 32, 20);
  if (!endpoint_abdomen_3) {
    mesh_abdomen_3Geometry.scale(0.63, 1.66, 0.39);
  }
  const mesh_abdomen_3 = new THREE.Mesh(
    mesh_abdomen_3Geometry,
    materialMap["shell"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_abdomen_3.name = "abdomen";
  if (endpoint_abdomen_3) {
    mesh_abdomen_3.position.copy(endpoint_abdomen_3.midpoint);
    mesh_abdomen_3.quaternion.copy(endpoint_abdomen_3.quaternion);
  }
  mesh_abdomen_3.castShadow = options.castShadow ?? true;
  mesh_abdomen_3.receiveShadow = options.receiveShadow ?? true;
  mesh_abdomen_3.userData.sculptComponent = {"id": "abdomen", "name": "abdomen", "level": "macro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.63, "height": 1.66, "depth": 0.39, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, -0.92, -0.03], "rotation": [0, 0, 0], "scale": [0.63, 1.66, 0.39]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "abdomen", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "plates", "type": "linework", "description": "Overlapping transverse chitin plates"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_abdomen_3.add(mesh_abdomen_3);
  meshes["abdomen"] = mesh_abdomen_3;
  colliders["abdomen"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["abdomen"] ??= [];
  destructionGroups["abdomen"].push(node_abdomen_3);

  const endpoint_lantern_4 = makeAttachmentEndpoint(null);
  const node_lantern_4 = new THREE.Group();
  node_lantern_4.name = "lantern__pivot";
  node_lantern_4.scale.set(1, 1, 1);
  if (endpoint_lantern_4) {
    node_lantern_4.position.copy(endpoint_lantern_4.start);
    node_lantern_4.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_lantern_4.position.set(0.0, -0.61, 0.005);
    node_lantern_4.rotation.set(0.0, 0.0, 0.0);
  }
  node_lantern_4.userData.sculptComponent = {"id": "lantern", "name": "lantern", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "abdomen", "attachment": {"parentId": "abdomen", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.47, "height": 0.5544, "depth": 0.33, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, -0.61, 0.005], "rotation": [0, 0, 0], "scale": [0.47, 0.5544, 0.33]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "lantern", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "lantern"}}, "material": "lantern", "materialLayers": ["lantern"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "tip", "type": "linework", "description": "Tapered posterior light organ"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 207, 35, 1)", "secondaryAlbedo": "rgba(204, 255, 51, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_lantern_4.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "lantern", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "lantern"}};
  (nodes["abdomen"] ?? root).add(node_lantern_4);
  nodes["lantern"] = node_lantern_4;
  const mesh_lantern_4Geometry = endpoint_lantern_4
    ? new THREE.CylinderGeometry(endpoint_lantern_4.endRadius, endpoint_lantern_4.baseRadius, endpoint_lantern_4.length, 16, 6)
    : new THREE.SphereGeometry(0.5, 32, 20);
  if (!endpoint_lantern_4) {
    mesh_lantern_4Geometry.scale(0.47, 0.5544, 0.33);
  }
  const mesh_lantern_4 = new THREE.Mesh(
    mesh_lantern_4Geometry,
    materialMap["lantern"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_lantern_4.name = "lantern";
  if (endpoint_lantern_4) {
    mesh_lantern_4.position.copy(endpoint_lantern_4.midpoint);
    mesh_lantern_4.quaternion.copy(endpoint_lantern_4.quaternion);
  }
  mesh_lantern_4.castShadow = options.castShadow ?? true;
  mesh_lantern_4.receiveShadow = options.receiveShadow ?? true;
  mesh_lantern_4.userData.sculptComponent = {"id": "lantern", "name": "lantern", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "abdomen", "attachment": {"parentId": "abdomen", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.47, "height": 0.5544, "depth": 0.33, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, -0.61, 0.005], "rotation": [0, 0, 0], "scale": [0.47, 0.5544, 0.33]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "lantern", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "lantern"}}, "material": "lantern", "materialLayers": ["lantern"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "tip", "type": "linework", "description": "Tapered posterior light organ"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 207, 35, 1)", "secondaryAlbedo": "rgba(204, 255, 51, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_lantern_4.add(mesh_lantern_4);
  meshes["lantern"] = mesh_lantern_4;
  colliders["lantern"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["lantern"] ??= [];
  destructionGroups["lantern"].push(node_lantern_4);

  const endpoint_plate_0_5 = makeAttachmentEndpoint(null);
  const node_plate_0_5 = new THREE.Group();
  node_plate_0_5.name = "plate-0__pivot";
  node_plate_0_5.scale.set(1, 1, 1);
  if (endpoint_plate_0_5) {
    node_plate_0_5.position.copy(endpoint_plate_0_5.start);
    node_plate_0_5.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_plate_0_5.position.set(0.0, 0.62, 0.01);
    node_plate_0_5.rotation.set(0.0, 0.0, 0.0);
  }
  node_plate_0_5.userData.sculptComponent = {"id": "plate-0", "name": "plate-0", "level": "micro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "lathe", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "latheProfile": {"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32}}, "parent": "abdomen", "attachment": {"parentId": "abdomen", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.66, "height": 0.26, "depth": 0.42900000000000005, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, 0.62, 0.01], "rotation": [0, 0, 0], "scale": [0.66, 0.26, 0.42900000000000005]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_plate_0_5.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}};
  (nodes["abdomen"] ?? root).add(node_plate_0_5);
  nodes["plate-0"] = node_plate_0_5;
  const mesh_plate_0_5Geometry = endpoint_plate_0_5
    ? new THREE.CylinderGeometry(endpoint_plate_0_5.endRadius, endpoint_plate_0_5.baseRadius, endpoint_plate_0_5.length, 16, 6)
    : buildLatheGeometry({"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32});
  if (!endpoint_plate_0_5) {
    mesh_plate_0_5Geometry.scale(0.66, 0.26, 0.42900000000000005);
  }
  const mesh_plate_0_5 = new THREE.Mesh(
    mesh_plate_0_5Geometry,
    materialMap["shell"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_plate_0_5.name = "plate-0";
  if (endpoint_plate_0_5) {
    mesh_plate_0_5.position.copy(endpoint_plate_0_5.midpoint);
    mesh_plate_0_5.quaternion.copy(endpoint_plate_0_5.quaternion);
  }
  mesh_plate_0_5.castShadow = options.castShadow ?? true;
  mesh_plate_0_5.receiveShadow = options.receiveShadow ?? true;
  mesh_plate_0_5.userData.sculptComponent = {"id": "plate-0", "name": "plate-0", "level": "micro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "lathe", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "latheProfile": {"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32}}, "parent": "abdomen", "attachment": {"parentId": "abdomen", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.66, "height": 0.26, "depth": 0.42900000000000005, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, 0.62, 0.01], "rotation": [0, 0, 0], "scale": [0.66, 0.26, 0.42900000000000005]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_plate_0_5.add(mesh_plate_0_5);
  meshes["plate-0"] = mesh_plate_0_5;
  colliders["plate-0"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["plate-0"] ??= [];
  destructionGroups["plate-0"].push(node_plate_0_5);

  const endpoint_plate_1_6 = makeAttachmentEndpoint(null);
  const node_plate_1_6 = new THREE.Group();
  node_plate_1_6.name = "plate-1__pivot";
  node_plate_1_6.scale.set(1, 1, 1);
  if (endpoint_plate_1_6) {
    node_plate_1_6.position.copy(endpoint_plate_1_6.start);
    node_plate_1_6.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_plate_1_6.position.set(0.0, 0.4, 0.01);
    node_plate_1_6.rotation.set(0.0, 0.0, 0.0);
  }
  node_plate_1_6.userData.sculptComponent = {"id": "plate-1", "name": "plate-1", "level": "micro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "lathe", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "latheProfile": {"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32}}, "parent": "abdomen", "attachment": {"parentId": "abdomen", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.69, "height": 0.26, "depth": 0.44849999999999995, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, 0.4, 0.01], "rotation": [0, 0, 0], "scale": [0.69, 0.26, 0.44849999999999995]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_plate_1_6.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}};
  (nodes["abdomen"] ?? root).add(node_plate_1_6);
  nodes["plate-1"] = node_plate_1_6;
  const mesh_plate_1_6Geometry = endpoint_plate_1_6
    ? new THREE.CylinderGeometry(endpoint_plate_1_6.endRadius, endpoint_plate_1_6.baseRadius, endpoint_plate_1_6.length, 16, 6)
    : buildLatheGeometry({"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32});
  if (!endpoint_plate_1_6) {
    mesh_plate_1_6Geometry.scale(0.69, 0.26, 0.44849999999999995);
  }
  const mesh_plate_1_6 = new THREE.Mesh(
    mesh_plate_1_6Geometry,
    materialMap["shell"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_plate_1_6.name = "plate-1";
  if (endpoint_plate_1_6) {
    mesh_plate_1_6.position.copy(endpoint_plate_1_6.midpoint);
    mesh_plate_1_6.quaternion.copy(endpoint_plate_1_6.quaternion);
  }
  mesh_plate_1_6.castShadow = options.castShadow ?? true;
  mesh_plate_1_6.receiveShadow = options.receiveShadow ?? true;
  mesh_plate_1_6.userData.sculptComponent = {"id": "plate-1", "name": "plate-1", "level": "micro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "lathe", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "latheProfile": {"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32}}, "parent": "abdomen", "attachment": {"parentId": "abdomen", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.69, "height": 0.26, "depth": 0.44849999999999995, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, 0.4, 0.01], "rotation": [0, 0, 0], "scale": [0.69, 0.26, 0.44849999999999995]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_plate_1_6.add(mesh_plate_1_6);
  meshes["plate-1"] = mesh_plate_1_6;
  colliders["plate-1"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["plate-1"] ??= [];
  destructionGroups["plate-1"].push(node_plate_1_6);

  const endpoint_plate_2_7 = makeAttachmentEndpoint(null);
  const node_plate_2_7 = new THREE.Group();
  node_plate_2_7.name = "plate-2__pivot";
  node_plate_2_7.scale.set(1, 1, 1);
  if (endpoint_plate_2_7) {
    node_plate_2_7.position.copy(endpoint_plate_2_7.start);
    node_plate_2_7.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_plate_2_7.position.set(0.0, 0.18, 0.01);
    node_plate_2_7.rotation.set(0.0, 0.0, 0.0);
  }
  node_plate_2_7.userData.sculptComponent = {"id": "plate-2", "name": "plate-2", "level": "micro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "lathe", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "latheProfile": {"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32}}, "parent": "abdomen", "attachment": {"parentId": "abdomen", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.69, "height": 0.26, "depth": 0.44849999999999995, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, 0.18, 0.01], "rotation": [0, 0, 0], "scale": [0.69, 0.26, 0.44849999999999995]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_plate_2_7.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}};
  (nodes["abdomen"] ?? root).add(node_plate_2_7);
  nodes["plate-2"] = node_plate_2_7;
  const mesh_plate_2_7Geometry = endpoint_plate_2_7
    ? new THREE.CylinderGeometry(endpoint_plate_2_7.endRadius, endpoint_plate_2_7.baseRadius, endpoint_plate_2_7.length, 16, 6)
    : buildLatheGeometry({"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32});
  if (!endpoint_plate_2_7) {
    mesh_plate_2_7Geometry.scale(0.69, 0.26, 0.44849999999999995);
  }
  const mesh_plate_2_7 = new THREE.Mesh(
    mesh_plate_2_7Geometry,
    materialMap["shell"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_plate_2_7.name = "plate-2";
  if (endpoint_plate_2_7) {
    mesh_plate_2_7.position.copy(endpoint_plate_2_7.midpoint);
    mesh_plate_2_7.quaternion.copy(endpoint_plate_2_7.quaternion);
  }
  mesh_plate_2_7.castShadow = options.castShadow ?? true;
  mesh_plate_2_7.receiveShadow = options.receiveShadow ?? true;
  mesh_plate_2_7.userData.sculptComponent = {"id": "plate-2", "name": "plate-2", "level": "micro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "lathe", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "latheProfile": {"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32}}, "parent": "abdomen", "attachment": {"parentId": "abdomen", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.69, "height": 0.26, "depth": 0.44849999999999995, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, 0.18, 0.01], "rotation": [0, 0, 0], "scale": [0.69, 0.26, 0.44849999999999995]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_plate_2_7.add(mesh_plate_2_7);
  meshes["plate-2"] = mesh_plate_2_7;
  colliders["plate-2"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["plate-2"] ??= [];
  destructionGroups["plate-2"].push(node_plate_2_7);

  const endpoint_plate_3_8 = makeAttachmentEndpoint(null);
  const node_plate_3_8 = new THREE.Group();
  node_plate_3_8.name = "plate-3__pivot";
  node_plate_3_8.scale.set(1, 1, 1);
  if (endpoint_plate_3_8) {
    node_plate_3_8.position.copy(endpoint_plate_3_8.start);
    node_plate_3_8.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_plate_3_8.position.set(0.0, -0.040000000000000036, 0.01);
    node_plate_3_8.rotation.set(0.0, 0.0, 0.0);
  }
  node_plate_3_8.userData.sculptComponent = {"id": "plate-3", "name": "plate-3", "level": "micro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "lathe", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "latheProfile": {"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32}}, "parent": "abdomen", "attachment": {"parentId": "abdomen", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.66, "height": 0.26, "depth": 0.42900000000000005, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, -0.040000000000000036, 0.01], "rotation": [0, 0, 0], "scale": [0.66, 0.26, 0.42900000000000005]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_plate_3_8.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}};
  (nodes["abdomen"] ?? root).add(node_plate_3_8);
  nodes["plate-3"] = node_plate_3_8;
  const mesh_plate_3_8Geometry = endpoint_plate_3_8
    ? new THREE.CylinderGeometry(endpoint_plate_3_8.endRadius, endpoint_plate_3_8.baseRadius, endpoint_plate_3_8.length, 16, 6)
    : buildLatheGeometry({"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32});
  if (!endpoint_plate_3_8) {
    mesh_plate_3_8Geometry.scale(0.66, 0.26, 0.42900000000000005);
  }
  const mesh_plate_3_8 = new THREE.Mesh(
    mesh_plate_3_8Geometry,
    materialMap["shell"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_plate_3_8.name = "plate-3";
  if (endpoint_plate_3_8) {
    mesh_plate_3_8.position.copy(endpoint_plate_3_8.midpoint);
    mesh_plate_3_8.quaternion.copy(endpoint_plate_3_8.quaternion);
  }
  mesh_plate_3_8.castShadow = options.castShadow ?? true;
  mesh_plate_3_8.receiveShadow = options.receiveShadow ?? true;
  mesh_plate_3_8.userData.sculptComponent = {"id": "plate-3", "name": "plate-3", "level": "micro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "lathe", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "latheProfile": {"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32}}, "parent": "abdomen", "attachment": {"parentId": "abdomen", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.66, "height": 0.26, "depth": 0.42900000000000005, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, -0.040000000000000036, 0.01], "rotation": [0, 0, 0], "scale": [0.66, 0.26, 0.42900000000000005]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-3", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_plate_3_8.add(mesh_plate_3_8);
  meshes["plate-3"] = mesh_plate_3_8;
  colliders["plate-3"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["plate-3"] ??= [];
  destructionGroups["plate-3"].push(node_plate_3_8);

  const endpoint_plate_4_9 = makeAttachmentEndpoint(null);
  const node_plate_4_9 = new THREE.Group();
  node_plate_4_9.name = "plate-4__pivot";
  node_plate_4_9.scale.set(1, 1, 1);
  if (endpoint_plate_4_9) {
    node_plate_4_9.position.copy(endpoint_plate_4_9.start);
    node_plate_4_9.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_plate_4_9.position.set(0.0, -0.26, 0.01);
    node_plate_4_9.rotation.set(0.0, 0.0, 0.0);
  }
  node_plate_4_9.userData.sculptComponent = {"id": "plate-4", "name": "plate-4", "level": "micro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "lathe", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "latheProfile": {"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32}}, "parent": "abdomen", "attachment": {"parentId": "abdomen", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.61, "height": 0.26, "depth": 0.3965, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, -0.26, 0.01], "rotation": [0, 0, 0], "scale": [0.61, 0.26, 0.3965]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "lantern"}}, "material": "lantern", "materialLayers": ["lantern"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 207, 35, 1)", "secondaryAlbedo": "rgba(204, 255, 51, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_plate_4_9.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "lantern"}};
  (nodes["abdomen"] ?? root).add(node_plate_4_9);
  nodes["plate-4"] = node_plate_4_9;
  const mesh_plate_4_9Geometry = endpoint_plate_4_9
    ? new THREE.CylinderGeometry(endpoint_plate_4_9.endRadius, endpoint_plate_4_9.baseRadius, endpoint_plate_4_9.length, 16, 6)
    : buildLatheGeometry({"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32});
  if (!endpoint_plate_4_9) {
    mesh_plate_4_9Geometry.scale(0.61, 0.26, 0.3965);
  }
  const mesh_plate_4_9 = new THREE.Mesh(
    mesh_plate_4_9Geometry,
    materialMap["lantern"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_plate_4_9.name = "plate-4";
  if (endpoint_plate_4_9) {
    mesh_plate_4_9.position.copy(endpoint_plate_4_9.midpoint);
    mesh_plate_4_9.quaternion.copy(endpoint_plate_4_9.quaternion);
  }
  mesh_plate_4_9.castShadow = options.castShadow ?? true;
  mesh_plate_4_9.receiveShadow = options.receiveShadow ?? true;
  mesh_plate_4_9.userData.sculptComponent = {"id": "plate-4", "name": "plate-4", "level": "micro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "lathe", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "latheProfile": {"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32}}, "parent": "abdomen", "attachment": {"parentId": "abdomen", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.61, "height": 0.26, "depth": 0.3965, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, -0.26, 0.01], "rotation": [0, 0, 0], "scale": [0.61, 0.26, 0.3965]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-4", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "lantern"}}, "material": "lantern", "materialLayers": ["lantern"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 207, 35, 1)", "secondaryAlbedo": "rgba(204, 255, 51, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_plate_4_9.add(mesh_plate_4_9);
  meshes["plate-4"] = mesh_plate_4_9;
  colliders["plate-4"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["plate-4"] ??= [];
  destructionGroups["plate-4"].push(node_plate_4_9);

  const endpoint_plate_5_10 = makeAttachmentEndpoint(null);
  const node_plate_5_10 = new THREE.Group();
  node_plate_5_10.name = "plate-5__pivot";
  node_plate_5_10.scale.set(1, 1, 1);
  if (endpoint_plate_5_10) {
    node_plate_5_10.position.copy(endpoint_plate_5_10.start);
    node_plate_5_10.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_plate_5_10.position.set(0.0, -0.4800000000000001, 0.01);
    node_plate_5_10.rotation.set(0.0, 0.0, 0.0);
  }
  node_plate_5_10.userData.sculptComponent = {"id": "plate-5", "name": "plate-5", "level": "micro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "lathe", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "latheProfile": {"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32}}, "parent": "abdomen", "attachment": {"parentId": "abdomen", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.51, "height": 0.26, "depth": 0.3315, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, -0.4800000000000001, 0.01], "rotation": [0, 0, 0], "scale": [0.51, 0.26, 0.3315]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "lantern"}}, "material": "lantern", "materialLayers": ["lantern"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 207, 35, 1)", "secondaryAlbedo": "rgba(204, 255, 51, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_plate_5_10.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "lantern"}};
  (nodes["abdomen"] ?? root).add(node_plate_5_10);
  nodes["plate-5"] = node_plate_5_10;
  const mesh_plate_5_10Geometry = endpoint_plate_5_10
    ? new THREE.CylinderGeometry(endpoint_plate_5_10.endRadius, endpoint_plate_5_10.baseRadius, endpoint_plate_5_10.length, 16, 6)
    : buildLatheGeometry({"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32});
  if (!endpoint_plate_5_10) {
    mesh_plate_5_10Geometry.scale(0.51, 0.26, 0.3315);
  }
  const mesh_plate_5_10 = new THREE.Mesh(
    mesh_plate_5_10Geometry,
    materialMap["lantern"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_plate_5_10.name = "plate-5";
  if (endpoint_plate_5_10) {
    mesh_plate_5_10.position.copy(endpoint_plate_5_10.midpoint);
    mesh_plate_5_10.quaternion.copy(endpoint_plate_5_10.quaternion);
  }
  mesh_plate_5_10.castShadow = options.castShadow ?? true;
  mesh_plate_5_10.receiveShadow = options.receiveShadow ?? true;
  mesh_plate_5_10.userData.sculptComponent = {"id": "plate-5", "name": "plate-5", "level": "micro", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "lathe", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "latheProfile": {"points": [[0, -0.5], [0.4, -0.5], [0.49, -0.4], [0.5, 0.18], [0.44, 0.49], [0, 0.5]], "segments": 32}}, "parent": "abdomen", "attachment": {"parentId": "abdomen", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.51, "height": 0.26, "depth": 0.3315, "units": "relative", "confidence": 0.5}, "transform": {"position": [0, -0.4800000000000001, 0.01], "rotation": [0, 0, 0], "scale": [0.51, 0.26, 0.3315]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "plate-5", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "lantern"}}, "material": "lantern", "materialLayers": ["lantern"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(171, 207, 35, 1)", "secondaryAlbedo": "rgba(204, 255, 51, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_plate_5_10.add(mesh_plate_5_10);
  meshes["plate-5"] = mesh_plate_5_10;
  colliders["plate-5"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["plate-5"] ??= [];
  destructionGroups["plate-5"].push(node_plate_5_10);

  const endpoint_eye_left_11 = makeAttachmentEndpoint(null);
  const node_eye_left_11 = new THREE.Group();
  node_eye_left_11.name = "eye-left__pivot";
  node_eye_left_11.scale.set(1, 1, 1);
  if (endpoint_eye_left_11) {
    node_eye_left_11.position.copy(endpoint_eye_left_11.start);
    node_eye_left_11.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_eye_left_11.position.set(-0.25, 0.03, 0.09);
    node_eye_left_11.rotation.set(0.0, 0.0, 0.0);
  }
  node_eye_left_11.userData.sculptComponent = {"id": "eye-left", "name": "eye-left", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "head", "attachment": {"parentId": "head", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.31, "height": 0.39, "depth": 0.33, "units": "relative", "confidence": 0.5}, "transform": {"position": [-0.25, 0.03, 0.09], "rotation": [0, 0, 0], "scale": [0.31, 0.39, 0.33]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "eye-left", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "eye"}}, "material": "eye", "materialLayers": ["eye"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(20, 19, 27, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_eye_left_11.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "eye-left", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "eye"}};
  (nodes["head"] ?? root).add(node_eye_left_11);
  nodes["eye-left"] = node_eye_left_11;
  const mesh_eye_left_11Geometry = endpoint_eye_left_11
    ? new THREE.CylinderGeometry(endpoint_eye_left_11.endRadius, endpoint_eye_left_11.baseRadius, endpoint_eye_left_11.length, 16, 6)
    : new THREE.SphereGeometry(0.5, 32, 20);
  if (!endpoint_eye_left_11) {
    mesh_eye_left_11Geometry.scale(0.31, 0.39, 0.33);
  }
  const mesh_eye_left_11 = new THREE.Mesh(
    mesh_eye_left_11Geometry,
    materialMap["eye"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_eye_left_11.name = "eye-left";
  if (endpoint_eye_left_11) {
    mesh_eye_left_11.position.copy(endpoint_eye_left_11.midpoint);
    mesh_eye_left_11.quaternion.copy(endpoint_eye_left_11.quaternion);
  }
  mesh_eye_left_11.castShadow = options.castShadow ?? true;
  mesh_eye_left_11.receiveShadow = options.receiveShadow ?? true;
  mesh_eye_left_11.userData.sculptComponent = {"id": "eye-left", "name": "eye-left", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "head", "attachment": {"parentId": "head", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.31, "height": 0.39, "depth": 0.33, "units": "relative", "confidence": 0.5}, "transform": {"position": [-0.25, 0.03, 0.09], "rotation": [0, 0, 0], "scale": [0.31, 0.39, 0.33]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "eye-left", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "eye"}}, "material": "eye", "materialLayers": ["eye"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(20, 19, 27, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_eye_left_11.add(mesh_eye_left_11);
  meshes["eye-left"] = mesh_eye_left_11;
  colliders["eye-left"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["eye-left"] ??= [];
  destructionGroups["eye-left"].push(node_eye_left_11);

  const endpoint_antenna_left_12 = makeAttachmentEndpoint(null);
  const node_antenna_left_12 = new THREE.Group();
  node_antenna_left_12.name = "antenna-left__pivot";
  node_antenna_left_12.scale.set(1, 1, 1);
  if (endpoint_antenna_left_12) {
    node_antenna_left_12.position.copy(endpoint_antenna_left_12.start);
    node_antenna_left_12.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_antenna_left_12.position.set(-0.11, 0.2, 0.13);
    node_antenna_left_12.rotation.set(0.0, 0.0, 0.0);
  }
  node_antenna_left_12.userData.sculptComponent = {"id": "antenna-left", "name": "antenna-left", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "fiber-strand", "topologyRationale": "Tubular cuticle follows a curved centerline.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, 0, 0], "rx": 0.022, "rz": 0.022, "twist": 0}, {"position": [-0.12, 0.22, 0.03], "rx": 0.018699999999999998, "rz": 0.018699999999999998, "twist": 0}, {"position": [-0.34, 0.45, 0.08], "rx": 0.012979999999999998, "rz": 0.012979999999999998, "twist": 0}, {"position": [-0.64, 0.63, 0.14], "rx": 0.00836, "rz": 0.00836, "twist": 0}, {"position": [-0.91, 0.68, 0.18], "rx": 0.0055, "rz": 0.0055, "twist": 0}], "radialSegments": 10, "capEnds": true}}, "parent": "head", "attachment": {"parentId": "head", "localStart": [0, 0, 0], "localEnd": [-0.91, 0.68, 0.18], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 1, "height": 1, "depth": 1, "units": "relative", "confidence": 0.5}, "transform": {"position": [-0.11, 0.2, 0.13], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "antenna-left", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}}, "material": "limb", "materialLayers": ["limb"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "seams", "type": "linework", "description": "Fine antennal segment rings"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(88, 64, 45, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_antenna_left_12.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "antenna-left", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}};
  (nodes["head"] ?? root).add(node_antenna_left_12);
  nodes["antenna-left"] = node_antenna_left_12;
  const mesh_antenna_left_12Geometry = endpoint_antenna_left_12
    ? new THREE.CylinderGeometry(endpoint_antenna_left_12.endRadius, endpoint_antenna_left_12.baseRadius, endpoint_antenna_left_12.length, 16, 6)
    : buildTaperedSweepGeometry({"stations": [{"position": [0, 0, 0], "rx": 0.022, "rz": 0.022, "twist": 0}, {"position": [-0.12, 0.22, 0.03], "rx": 0.018699999999999998, "rz": 0.018699999999999998, "twist": 0}, {"position": [-0.34, 0.45, 0.08], "rx": 0.012979999999999998, "rz": 0.012979999999999998, "twist": 0}, {"position": [-0.64, 0.63, 0.14], "rx": 0.00836, "rz": 0.00836, "twist": 0}, {"position": [-0.91, 0.68, 0.18], "rx": 0.0055, "rz": 0.0055, "twist": 0}], "radialSegments": 10, "capEnds": true});
  if (!endpoint_antenna_left_12) {
    mesh_antenna_left_12Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_antenna_left_12 = new THREE.Mesh(
    mesh_antenna_left_12Geometry,
    materialMap["limb"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_antenna_left_12.name = "antenna-left";
  if (endpoint_antenna_left_12) {
    mesh_antenna_left_12.position.copy(endpoint_antenna_left_12.midpoint);
    mesh_antenna_left_12.quaternion.copy(endpoint_antenna_left_12.quaternion);
  }
  mesh_antenna_left_12.castShadow = options.castShadow ?? true;
  mesh_antenna_left_12.receiveShadow = options.receiveShadow ?? true;
  mesh_antenna_left_12.userData.sculptComponent = {"id": "antenna-left", "name": "antenna-left", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "fiber-strand", "topologyRationale": "Tubular cuticle follows a curved centerline.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, 0, 0], "rx": 0.022, "rz": 0.022, "twist": 0}, {"position": [-0.12, 0.22, 0.03], "rx": 0.018699999999999998, "rz": 0.018699999999999998, "twist": 0}, {"position": [-0.34, 0.45, 0.08], "rx": 0.012979999999999998, "rz": 0.012979999999999998, "twist": 0}, {"position": [-0.64, 0.63, 0.14], "rx": 0.00836, "rz": 0.00836, "twist": 0}, {"position": [-0.91, 0.68, 0.18], "rx": 0.0055, "rz": 0.0055, "twist": 0}], "radialSegments": 10, "capEnds": true}}, "parent": "head", "attachment": {"parentId": "head", "localStart": [0, 0, 0], "localEnd": [-0.91, 0.68, 0.18], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 1, "height": 1, "depth": 1, "units": "relative", "confidence": 0.5}, "transform": {"position": [-0.11, 0.2, 0.13], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "antenna-left", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}}, "material": "limb", "materialLayers": ["limb"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "seams", "type": "linework", "description": "Fine antennal segment rings"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(88, 64, 45, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_antenna_left_12.add(mesh_antenna_left_12);
  meshes["antenna-left"] = mesh_antenna_left_12;
  colliders["antenna-left"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["antenna-left"] ??= [];
  destructionGroups["antenna-left"].push(node_antenna_left_12);

  const endpoint_elytron_left_13 = makeAttachmentEndpoint(null);
  const node_elytron_left_13 = new THREE.Group();
  node_elytron_left_13.name = "elytron-left__pivot";
  node_elytron_left_13.scale.set(1, 1, 1);
  if (endpoint_elytron_left_13) {
    node_elytron_left_13.position.copy(endpoint_elytron_left_13.start);
    node_elytron_left_13.rotation.set(-0.71, 0.0, -0.7);
  } else {
    node_elytron_left_13.position.set(-0.72, -0.135, 0.43);
    node_elytron_left_13.rotation.set(-0.71, 0.0, -0.7);
  }
  node_elytron_left_13.userData.sculptComponent = {"id": "elytron-left", "name": "elytron-left", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.54, "height": 1.83, "depth": 0.176, "units": "relative", "confidence": 0.5}, "transform": {"position": [-0.72, -0.135, 0.43], "rotation": [-0.71, 0, -0.7], "scale": [0.54, 1.83, 0.176]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "elytron-left", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "ridge", "type": "linework", "description": "Lengthwise ridge across the elytron"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_elytron_left_13.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "elytron-left", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}};
  (nodes["root"] ?? root).add(node_elytron_left_13);
  nodes["elytron-left"] = node_elytron_left_13;
  const mesh_elytron_left_13Geometry = endpoint_elytron_left_13
    ? new THREE.CylinderGeometry(endpoint_elytron_left_13.endRadius, endpoint_elytron_left_13.baseRadius, endpoint_elytron_left_13.length, 16, 6)
    : new THREE.SphereGeometry(0.5, 32, 20);
  if (!endpoint_elytron_left_13) {
    mesh_elytron_left_13Geometry.scale(0.54, 1.83, 0.176);
  }
  const mesh_elytron_left_13 = new THREE.Mesh(
    mesh_elytron_left_13Geometry,
    materialMap["shell"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_elytron_left_13.name = "elytron-left";
  if (endpoint_elytron_left_13) {
    mesh_elytron_left_13.position.copy(endpoint_elytron_left_13.midpoint);
    mesh_elytron_left_13.quaternion.copy(endpoint_elytron_left_13.quaternion);
  }
  mesh_elytron_left_13.castShadow = options.castShadow ?? true;
  mesh_elytron_left_13.receiveShadow = options.receiveShadow ?? true;
  mesh_elytron_left_13.userData.sculptComponent = {"id": "elytron-left", "name": "elytron-left", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.54, "height": 1.83, "depth": 0.176, "units": "relative", "confidence": 0.5}, "transform": {"position": [-0.72, -0.135, 0.43], "rotation": [-0.71, 0, -0.7], "scale": [0.54, 1.83, 0.176]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "elytron-left", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "ridge", "type": "linework", "description": "Lengthwise ridge across the elytron"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_elytron_left_13.add(mesh_elytron_left_13);
  meshes["elytron-left"] = mesh_elytron_left_13;
  colliders["elytron-left"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["elytron-left"] ??= [];
  destructionGroups["elytron-left"].push(node_elytron_left_13);

  const endpoint_wing_left_14 = makeAttachmentEndpoint(null);
  const node_wing_left_14 = new THREE.Group();
  node_wing_left_14.name = "wing-left__pivot";
  node_wing_left_14.scale.set(1, 1, 1);
  if (endpoint_wing_left_14) {
    node_wing_left_14.position.copy(endpoint_wing_left_14.start);
    node_wing_left_14.rotation.set(0.17, 0.0, -0.49);
  } else {
    node_wing_left_14.position.set(-0.52, -0.425, 0.02);
    node_wing_left_14.rotation.set(0.17, 0.0, -0.49);
  }
  node_wing_left_14.userData.sculptComponent = {"id": "wing-left", "name": "wing-left", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.47, "height": 1.62, "depth": 0.037, "units": "relative", "confidence": 0.5}, "transform": {"position": [-0.52, -0.425, 0.02], "rotation": [0.17, 0, -0.49], "scale": [0.47, 1.62, 0.037]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "wing-left", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "membrane"}}, "material": "membrane", "materialLayers": ["membrane"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "vein-spine", "type": "linework", "description": "Longitudinal amber vein"}, {"id": "vein-forks", "type": "linework", "description": "Secondary branches to the wing perimeter"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(134, 98, 74, 0.43)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_wing_left_14.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "wing-left", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "membrane"}};
  (nodes["root"] ?? root).add(node_wing_left_14);
  nodes["wing-left"] = node_wing_left_14;
  const mesh_wing_left_14Geometry = endpoint_wing_left_14
    ? new THREE.CylinderGeometry(endpoint_wing_left_14.endRadius, endpoint_wing_left_14.baseRadius, endpoint_wing_left_14.length, 16, 6)
    : new THREE.SphereGeometry(0.5, 32, 20);
  if (!endpoint_wing_left_14) {
    mesh_wing_left_14Geometry.scale(0.47, 1.62, 0.037);
  }
  const mesh_wing_left_14 = new THREE.Mesh(
    mesh_wing_left_14Geometry,
    materialMap["membrane"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_wing_left_14.name = "wing-left";
  if (endpoint_wing_left_14) {
    mesh_wing_left_14.position.copy(endpoint_wing_left_14.midpoint);
    mesh_wing_left_14.quaternion.copy(endpoint_wing_left_14.quaternion);
  }
  mesh_wing_left_14.castShadow = options.castShadow ?? true;
  mesh_wing_left_14.receiveShadow = options.receiveShadow ?? true;
  mesh_wing_left_14.userData.sculptComponent = {"id": "wing-left", "name": "wing-left", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.47, "height": 1.62, "depth": 0.037, "units": "relative", "confidence": 0.5}, "transform": {"position": [-0.52, -0.425, 0.02], "rotation": [0.17, 0, -0.49], "scale": [0.47, 1.62, 0.037]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "wing-left", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "membrane"}}, "material": "membrane", "materialLayers": ["membrane"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "vein-spine", "type": "linework", "description": "Longitudinal amber vein"}, {"id": "vein-forks", "type": "linework", "description": "Secondary branches to the wing perimeter"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(134, 98, 74, 0.43)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_wing_left_14.add(mesh_wing_left_14);
  meshes["wing-left"] = mesh_wing_left_14;
  colliders["wing-left"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["wing-left"] ??= [];
  destructionGroups["wing-left"].push(node_wing_left_14);

  const endpoint_leg_left_0_15 = makeAttachmentEndpoint(null);
  const node_leg_left_0_15 = new THREE.Group();
  node_leg_left_0_15.name = "leg-left-0__pivot";
  node_leg_left_0_15.scale.set(1, 1, 1);
  if (endpoint_leg_left_0_15) {
    node_leg_left_0_15.position.copy(endpoint_leg_left_0_15.start);
    node_leg_left_0_15.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_leg_left_0_15.position.set(-0.22, 0.23, -0.15);
    node_leg_left_0_15.rotation.set(0.0, 0.0, 0.0);
  }
  node_leg_left_0_15.userData.sculptComponent = {"id": "leg-left-0", "name": "leg-left-0", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "fiber-strand", "topologyRationale": "Tubular cuticle follows a curved centerline.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, 0, 0], "rx": 0.032, "rz": 0.032, "twist": 0}, {"position": [-0.39, 0.21, -0.04], "rx": 0.0256, "rz": 0.0256, "twist": 0}, {"position": [-0.67, 0.54, -0.19], "rx": 0.01536, "rz": 0.01536, "twist": 0}, {"position": [-0.79, 0.71, -0.31], "rx": 0.008, "rz": 0.008, "twist": 0}], "radialSegments": 10, "capEnds": true}}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [-0.79, 0.71, -0.31], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 1, "height": 1, "depth": 1, "units": "relative", "confidence": 0.5}, "transform": {"position": [-0.22, 0.23, -0.15], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-left-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}}, "material": "limb", "materialLayers": ["limb"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(88, 64, 45, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_leg_left_0_15.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-left-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}};
  (nodes["root"] ?? root).add(node_leg_left_0_15);
  nodes["leg-left-0"] = node_leg_left_0_15;
  const mesh_leg_left_0_15Geometry = endpoint_leg_left_0_15
    ? new THREE.CylinderGeometry(endpoint_leg_left_0_15.endRadius, endpoint_leg_left_0_15.baseRadius, endpoint_leg_left_0_15.length, 16, 6)
    : buildTaperedSweepGeometry({"stations": [{"position": [0, 0, 0], "rx": 0.032, "rz": 0.032, "twist": 0}, {"position": [-0.39, 0.21, -0.04], "rx": 0.0256, "rz": 0.0256, "twist": 0}, {"position": [-0.67, 0.54, -0.19], "rx": 0.01536, "rz": 0.01536, "twist": 0}, {"position": [-0.79, 0.71, -0.31], "rx": 0.008, "rz": 0.008, "twist": 0}], "radialSegments": 10, "capEnds": true});
  if (!endpoint_leg_left_0_15) {
    mesh_leg_left_0_15Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_leg_left_0_15 = new THREE.Mesh(
    mesh_leg_left_0_15Geometry,
    materialMap["limb"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_leg_left_0_15.name = "leg-left-0";
  if (endpoint_leg_left_0_15) {
    mesh_leg_left_0_15.position.copy(endpoint_leg_left_0_15.midpoint);
    mesh_leg_left_0_15.quaternion.copy(endpoint_leg_left_0_15.quaternion);
  }
  mesh_leg_left_0_15.castShadow = options.castShadow ?? true;
  mesh_leg_left_0_15.receiveShadow = options.receiveShadow ?? true;
  mesh_leg_left_0_15.userData.sculptComponent = {"id": "leg-left-0", "name": "leg-left-0", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "fiber-strand", "topologyRationale": "Tubular cuticle follows a curved centerline.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, 0, 0], "rx": 0.032, "rz": 0.032, "twist": 0}, {"position": [-0.39, 0.21, -0.04], "rx": 0.0256, "rz": 0.0256, "twist": 0}, {"position": [-0.67, 0.54, -0.19], "rx": 0.01536, "rz": 0.01536, "twist": 0}, {"position": [-0.79, 0.71, -0.31], "rx": 0.008, "rz": 0.008, "twist": 0}], "radialSegments": 10, "capEnds": true}}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [-0.79, 0.71, -0.31], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 1, "height": 1, "depth": 1, "units": "relative", "confidence": 0.5}, "transform": {"position": [-0.22, 0.23, -0.15], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-left-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}}, "material": "limb", "materialLayers": ["limb"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(88, 64, 45, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_leg_left_0_15.add(mesh_leg_left_0_15);
  meshes["leg-left-0"] = mesh_leg_left_0_15;
  colliders["leg-left-0"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["leg-left-0"] ??= [];
  destructionGroups["leg-left-0"].push(node_leg_left_0_15);

  const endpoint_leg_left_1_16 = makeAttachmentEndpoint(null);
  const node_leg_left_1_16 = new THREE.Group();
  node_leg_left_1_16.name = "leg-left-1__pivot";
  node_leg_left_1_16.scale.set(1, 1, 1);
  if (endpoint_leg_left_1_16) {
    node_leg_left_1_16.position.copy(endpoint_leg_left_1_16.start);
    node_leg_left_1_16.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_leg_left_1_16.position.set(-0.22, 0.0, -0.15);
    node_leg_left_1_16.rotation.set(0.0, 0.0, 0.0);
  }
  node_leg_left_1_16.userData.sculptComponent = {"id": "leg-left-1", "name": "leg-left-1", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "fiber-strand", "topologyRationale": "Tubular cuticle follows a curved centerline.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, 0, 0], "rx": 0.028, "rz": 0.028, "twist": 0}, {"position": [-0.59, 0.08, -0.02], "rx": 0.022400000000000003, "rz": 0.022400000000000003, "twist": 0}, {"position": [-0.94, -0.19, -0.26], "rx": 0.01344, "rz": 0.01344, "twist": 0}, {"position": [-1.18, -0.29, -0.35], "rx": 0.007, "rz": 0.007, "twist": 0}], "radialSegments": 10, "capEnds": true}}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [-1.18, -0.29, -0.35], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 1, "height": 1, "depth": 1, "units": "relative", "confidence": 0.5}, "transform": {"position": [-0.22, 0.0, -0.15], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-left-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}}, "material": "limb", "materialLayers": ["limb"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(88, 64, 45, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_leg_left_1_16.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-left-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}};
  (nodes["root"] ?? root).add(node_leg_left_1_16);
  nodes["leg-left-1"] = node_leg_left_1_16;
  const mesh_leg_left_1_16Geometry = endpoint_leg_left_1_16
    ? new THREE.CylinderGeometry(endpoint_leg_left_1_16.endRadius, endpoint_leg_left_1_16.baseRadius, endpoint_leg_left_1_16.length, 16, 6)
    : buildTaperedSweepGeometry({"stations": [{"position": [0, 0, 0], "rx": 0.028, "rz": 0.028, "twist": 0}, {"position": [-0.59, 0.08, -0.02], "rx": 0.022400000000000003, "rz": 0.022400000000000003, "twist": 0}, {"position": [-0.94, -0.19, -0.26], "rx": 0.01344, "rz": 0.01344, "twist": 0}, {"position": [-1.18, -0.29, -0.35], "rx": 0.007, "rz": 0.007, "twist": 0}], "radialSegments": 10, "capEnds": true});
  if (!endpoint_leg_left_1_16) {
    mesh_leg_left_1_16Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_leg_left_1_16 = new THREE.Mesh(
    mesh_leg_left_1_16Geometry,
    materialMap["limb"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_leg_left_1_16.name = "leg-left-1";
  if (endpoint_leg_left_1_16) {
    mesh_leg_left_1_16.position.copy(endpoint_leg_left_1_16.midpoint);
    mesh_leg_left_1_16.quaternion.copy(endpoint_leg_left_1_16.quaternion);
  }
  mesh_leg_left_1_16.castShadow = options.castShadow ?? true;
  mesh_leg_left_1_16.receiveShadow = options.receiveShadow ?? true;
  mesh_leg_left_1_16.userData.sculptComponent = {"id": "leg-left-1", "name": "leg-left-1", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "fiber-strand", "topologyRationale": "Tubular cuticle follows a curved centerline.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, 0, 0], "rx": 0.028, "rz": 0.028, "twist": 0}, {"position": [-0.59, 0.08, -0.02], "rx": 0.022400000000000003, "rz": 0.022400000000000003, "twist": 0}, {"position": [-0.94, -0.19, -0.26], "rx": 0.01344, "rz": 0.01344, "twist": 0}, {"position": [-1.18, -0.29, -0.35], "rx": 0.007, "rz": 0.007, "twist": 0}], "radialSegments": 10, "capEnds": true}}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [-1.18, -0.29, -0.35], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 1, "height": 1, "depth": 1, "units": "relative", "confidence": 0.5}, "transform": {"position": [-0.22, 0.0, -0.15], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-left-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}}, "material": "limb", "materialLayers": ["limb"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(88, 64, 45, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_leg_left_1_16.add(mesh_leg_left_1_16);
  meshes["leg-left-1"] = mesh_leg_left_1_16;
  colliders["leg-left-1"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["leg-left-1"] ??= [];
  destructionGroups["leg-left-1"].push(node_leg_left_1_16);

  const endpoint_leg_left_2_17 = makeAttachmentEndpoint(null);
  const node_leg_left_2_17 = new THREE.Group();
  node_leg_left_2_17.name = "leg-left-2__pivot";
  node_leg_left_2_17.scale.set(1, 1, 1);
  if (endpoint_leg_left_2_17) {
    node_leg_left_2_17.position.copy(endpoint_leg_left_2_17.start);
    node_leg_left_2_17.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_leg_left_2_17.position.set(-0.22, -0.25, -0.15);
    node_leg_left_2_17.rotation.set(0.0, 0.0, 0.0);
  }
  node_leg_left_2_17.userData.sculptComponent = {"id": "leg-left-2", "name": "leg-left-2", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "fiber-strand", "topologyRationale": "Tubular cuticle follows a curved centerline.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, 0, 0], "rx": 0.024, "rz": 0.024, "twist": 0}, {"position": [-0.55, -0.24, -0.04], "rx": 0.019200000000000002, "rz": 0.019200000000000002, "twist": 0}, {"position": [-0.76, -0.72, -0.29], "rx": 0.011519999999999999, "rz": 0.011519999999999999, "twist": 0}, {"position": [-0.93, -1.14, -0.45], "rx": 0.006, "rz": 0.006, "twist": 0}], "radialSegments": 10, "capEnds": true}}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [-0.93, -1.14, -0.45], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 1, "height": 1, "depth": 1, "units": "relative", "confidence": 0.5}, "transform": {"position": [-0.22, -0.25, -0.15], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-left-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}}, "material": "limb", "materialLayers": ["limb"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(88, 64, 45, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_leg_left_2_17.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-left-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}};
  (nodes["root"] ?? root).add(node_leg_left_2_17);
  nodes["leg-left-2"] = node_leg_left_2_17;
  const mesh_leg_left_2_17Geometry = endpoint_leg_left_2_17
    ? new THREE.CylinderGeometry(endpoint_leg_left_2_17.endRadius, endpoint_leg_left_2_17.baseRadius, endpoint_leg_left_2_17.length, 16, 6)
    : buildTaperedSweepGeometry({"stations": [{"position": [0, 0, 0], "rx": 0.024, "rz": 0.024, "twist": 0}, {"position": [-0.55, -0.24, -0.04], "rx": 0.019200000000000002, "rz": 0.019200000000000002, "twist": 0}, {"position": [-0.76, -0.72, -0.29], "rx": 0.011519999999999999, "rz": 0.011519999999999999, "twist": 0}, {"position": [-0.93, -1.14, -0.45], "rx": 0.006, "rz": 0.006, "twist": 0}], "radialSegments": 10, "capEnds": true});
  if (!endpoint_leg_left_2_17) {
    mesh_leg_left_2_17Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_leg_left_2_17 = new THREE.Mesh(
    mesh_leg_left_2_17Geometry,
    materialMap["limb"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_leg_left_2_17.name = "leg-left-2";
  if (endpoint_leg_left_2_17) {
    mesh_leg_left_2_17.position.copy(endpoint_leg_left_2_17.midpoint);
    mesh_leg_left_2_17.quaternion.copy(endpoint_leg_left_2_17.quaternion);
  }
  mesh_leg_left_2_17.castShadow = options.castShadow ?? true;
  mesh_leg_left_2_17.receiveShadow = options.receiveShadow ?? true;
  mesh_leg_left_2_17.userData.sculptComponent = {"id": "leg-left-2", "name": "leg-left-2", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "fiber-strand", "topologyRationale": "Tubular cuticle follows a curved centerline.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, 0, 0], "rx": 0.024, "rz": 0.024, "twist": 0}, {"position": [-0.55, -0.24, -0.04], "rx": 0.019200000000000002, "rz": 0.019200000000000002, "twist": 0}, {"position": [-0.76, -0.72, -0.29], "rx": 0.011519999999999999, "rz": 0.011519999999999999, "twist": 0}, {"position": [-0.93, -1.14, -0.45], "rx": 0.006, "rz": 0.006, "twist": 0}], "radialSegments": 10, "capEnds": true}}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [-0.93, -1.14, -0.45], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 1, "height": 1, "depth": 1, "units": "relative", "confidence": 0.5}, "transform": {"position": [-0.22, -0.25, -0.15], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-left-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}}, "material": "limb", "materialLayers": ["limb"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(88, 64, 45, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_leg_left_2_17.add(mesh_leg_left_2_17);
  meshes["leg-left-2"] = mesh_leg_left_2_17;
  colliders["leg-left-2"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["leg-left-2"] ??= [];
  destructionGroups["leg-left-2"].push(node_leg_left_2_17);

  const endpoint_eye_right_18 = makeAttachmentEndpoint(null);
  const node_eye_right_18 = new THREE.Group();
  node_eye_right_18.name = "eye-right__pivot";
  node_eye_right_18.scale.set(1, 1, 1);
  if (endpoint_eye_right_18) {
    node_eye_right_18.position.copy(endpoint_eye_right_18.start);
    node_eye_right_18.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_eye_right_18.position.set(0.25, 0.03, 0.09);
    node_eye_right_18.rotation.set(0.0, 0.0, 0.0);
  }
  node_eye_right_18.userData.sculptComponent = {"id": "eye-right", "name": "eye-right", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "head", "attachment": {"parentId": "head", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.31, "height": 0.39, "depth": 0.33, "units": "relative", "confidence": 0.5}, "transform": {"position": [0.25, 0.03, 0.09], "rotation": [0, 0, 0], "scale": [0.31, 0.39, 0.33]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "eye-right", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "eye"}}, "material": "eye", "materialLayers": ["eye"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(20, 19, 27, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_eye_right_18.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "eye-right", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "eye"}};
  (nodes["head"] ?? root).add(node_eye_right_18);
  nodes["eye-right"] = node_eye_right_18;
  const mesh_eye_right_18Geometry = endpoint_eye_right_18
    ? new THREE.CylinderGeometry(endpoint_eye_right_18.endRadius, endpoint_eye_right_18.baseRadius, endpoint_eye_right_18.length, 16, 6)
    : new THREE.SphereGeometry(0.5, 32, 20);
  if (!endpoint_eye_right_18) {
    mesh_eye_right_18Geometry.scale(0.31, 0.39, 0.33);
  }
  const mesh_eye_right_18 = new THREE.Mesh(
    mesh_eye_right_18Geometry,
    materialMap["eye"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_eye_right_18.name = "eye-right";
  if (endpoint_eye_right_18) {
    mesh_eye_right_18.position.copy(endpoint_eye_right_18.midpoint);
    mesh_eye_right_18.quaternion.copy(endpoint_eye_right_18.quaternion);
  }
  mesh_eye_right_18.castShadow = options.castShadow ?? true;
  mesh_eye_right_18.receiveShadow = options.receiveShadow ?? true;
  mesh_eye_right_18.userData.sculptComponent = {"id": "eye-right", "name": "eye-right", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "head", "attachment": {"parentId": "head", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.31, "height": 0.39, "depth": 0.33, "units": "relative", "confidence": 0.5}, "transform": {"position": [0.25, 0.03, 0.09], "rotation": [0, 0, 0], "scale": [0.31, 0.39, 0.33]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "eye-right", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "eye"}}, "material": "eye", "materialLayers": ["eye"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(20, 19, 27, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_eye_right_18.add(mesh_eye_right_18);
  meshes["eye-right"] = mesh_eye_right_18;
  colliders["eye-right"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["eye-right"] ??= [];
  destructionGroups["eye-right"].push(node_eye_right_18);

  const endpoint_antenna_right_19 = makeAttachmentEndpoint(null);
  const node_antenna_right_19 = new THREE.Group();
  node_antenna_right_19.name = "antenna-right__pivot";
  node_antenna_right_19.scale.set(1, 1, 1);
  if (endpoint_antenna_right_19) {
    node_antenna_right_19.position.copy(endpoint_antenna_right_19.start);
    node_antenna_right_19.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_antenna_right_19.position.set(0.11, 0.2, 0.13);
    node_antenna_right_19.rotation.set(0.0, 0.0, 0.0);
  }
  node_antenna_right_19.userData.sculptComponent = {"id": "antenna-right", "name": "antenna-right", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "fiber-strand", "topologyRationale": "Tubular cuticle follows a curved centerline.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, 0, 0], "rx": 0.022, "rz": 0.022, "twist": 0}, {"position": [0.12, 0.22, 0.03], "rx": 0.018699999999999998, "rz": 0.018699999999999998, "twist": 0}, {"position": [0.34, 0.45, 0.08], "rx": 0.012979999999999998, "rz": 0.012979999999999998, "twist": 0}, {"position": [0.64, 0.63, 0.14], "rx": 0.00836, "rz": 0.00836, "twist": 0}, {"position": [0.91, 0.68, 0.18], "rx": 0.0055, "rz": 0.0055, "twist": 0}], "radialSegments": 10, "capEnds": true}}, "parent": "head", "attachment": {"parentId": "head", "localStart": [0, 0, 0], "localEnd": [0.91, 0.68, 0.18], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 1, "height": 1, "depth": 1, "units": "relative", "confidence": 0.5}, "transform": {"position": [0.11, 0.2, 0.13], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "antenna-right", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}}, "material": "limb", "materialLayers": ["limb"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "seams", "type": "linework", "description": "Fine antennal segment rings"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(88, 64, 45, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_antenna_right_19.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "antenna-right", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}};
  (nodes["head"] ?? root).add(node_antenna_right_19);
  nodes["antenna-right"] = node_antenna_right_19;
  const mesh_antenna_right_19Geometry = endpoint_antenna_right_19
    ? new THREE.CylinderGeometry(endpoint_antenna_right_19.endRadius, endpoint_antenna_right_19.baseRadius, endpoint_antenna_right_19.length, 16, 6)
    : buildTaperedSweepGeometry({"stations": [{"position": [0, 0, 0], "rx": 0.022, "rz": 0.022, "twist": 0}, {"position": [0.12, 0.22, 0.03], "rx": 0.018699999999999998, "rz": 0.018699999999999998, "twist": 0}, {"position": [0.34, 0.45, 0.08], "rx": 0.012979999999999998, "rz": 0.012979999999999998, "twist": 0}, {"position": [0.64, 0.63, 0.14], "rx": 0.00836, "rz": 0.00836, "twist": 0}, {"position": [0.91, 0.68, 0.18], "rx": 0.0055, "rz": 0.0055, "twist": 0}], "radialSegments": 10, "capEnds": true});
  if (!endpoint_antenna_right_19) {
    mesh_antenna_right_19Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_antenna_right_19 = new THREE.Mesh(
    mesh_antenna_right_19Geometry,
    materialMap["limb"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_antenna_right_19.name = "antenna-right";
  if (endpoint_antenna_right_19) {
    mesh_antenna_right_19.position.copy(endpoint_antenna_right_19.midpoint);
    mesh_antenna_right_19.quaternion.copy(endpoint_antenna_right_19.quaternion);
  }
  mesh_antenna_right_19.castShadow = options.castShadow ?? true;
  mesh_antenna_right_19.receiveShadow = options.receiveShadow ?? true;
  mesh_antenna_right_19.userData.sculptComponent = {"id": "antenna-right", "name": "antenna-right", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "fiber-strand", "topologyRationale": "Tubular cuticle follows a curved centerline.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, 0, 0], "rx": 0.022, "rz": 0.022, "twist": 0}, {"position": [0.12, 0.22, 0.03], "rx": 0.018699999999999998, "rz": 0.018699999999999998, "twist": 0}, {"position": [0.34, 0.45, 0.08], "rx": 0.012979999999999998, "rz": 0.012979999999999998, "twist": 0}, {"position": [0.64, 0.63, 0.14], "rx": 0.00836, "rz": 0.00836, "twist": 0}, {"position": [0.91, 0.68, 0.18], "rx": 0.0055, "rz": 0.0055, "twist": 0}], "radialSegments": 10, "capEnds": true}}, "parent": "head", "attachment": {"parentId": "head", "localStart": [0, 0, 0], "localEnd": [0.91, 0.68, 0.18], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 1, "height": 1, "depth": 1, "units": "relative", "confidence": 0.5}, "transform": {"position": [0.11, 0.2, 0.13], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "antenna-right", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}}, "material": "limb", "materialLayers": ["limb"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "seams", "type": "linework", "description": "Fine antennal segment rings"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(88, 64, 45, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_antenna_right_19.add(mesh_antenna_right_19);
  meshes["antenna-right"] = mesh_antenna_right_19;
  colliders["antenna-right"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["antenna-right"] ??= [];
  destructionGroups["antenna-right"].push(node_antenna_right_19);

  const endpoint_elytron_right_20 = makeAttachmentEndpoint(null);
  const node_elytron_right_20 = new THREE.Group();
  node_elytron_right_20.name = "elytron-right__pivot";
  node_elytron_right_20.scale.set(1, 1, 1);
  if (endpoint_elytron_right_20) {
    node_elytron_right_20.position.copy(endpoint_elytron_right_20.start);
    node_elytron_right_20.rotation.set(-0.71, 0.0, 0.7);
  } else {
    node_elytron_right_20.position.set(0.72, -0.135, 0.43);
    node_elytron_right_20.rotation.set(-0.71, 0.0, 0.7);
  }
  node_elytron_right_20.userData.sculptComponent = {"id": "elytron-right", "name": "elytron-right", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.54, "height": 1.83, "depth": 0.176, "units": "relative", "confidence": 0.5}, "transform": {"position": [0.72, -0.135, 0.43], "rotation": [-0.71, 0, 0.7], "scale": [0.54, 1.83, 0.176]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "elytron-right", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "ridge", "type": "linework", "description": "Lengthwise ridge across the elytron"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_elytron_right_20.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "elytron-right", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}};
  (nodes["root"] ?? root).add(node_elytron_right_20);
  nodes["elytron-right"] = node_elytron_right_20;
  const mesh_elytron_right_20Geometry = endpoint_elytron_right_20
    ? new THREE.CylinderGeometry(endpoint_elytron_right_20.endRadius, endpoint_elytron_right_20.baseRadius, endpoint_elytron_right_20.length, 16, 6)
    : new THREE.SphereGeometry(0.5, 32, 20);
  if (!endpoint_elytron_right_20) {
    mesh_elytron_right_20Geometry.scale(0.54, 1.83, 0.176);
  }
  const mesh_elytron_right_20 = new THREE.Mesh(
    mesh_elytron_right_20Geometry,
    materialMap["shell"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_elytron_right_20.name = "elytron-right";
  if (endpoint_elytron_right_20) {
    mesh_elytron_right_20.position.copy(endpoint_elytron_right_20.midpoint);
    mesh_elytron_right_20.quaternion.copy(endpoint_elytron_right_20.quaternion);
  }
  mesh_elytron_right_20.castShadow = options.castShadow ?? true;
  mesh_elytron_right_20.receiveShadow = options.receiveShadow ?? true;
  mesh_elytron_right_20.userData.sculptComponent = {"id": "elytron-right", "name": "elytron-right", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.54, "height": 1.83, "depth": 0.176, "units": "relative", "confidence": 0.5}, "transform": {"position": [0.72, -0.135, 0.43], "rotation": [-0.71, 0, 0.7], "scale": [0.54, 1.83, 0.176]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "elytron-right", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "shell"}}, "material": "shell", "materialLayers": ["shell"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "ridge", "type": "linework", "description": "Lengthwise ridge across the elytron"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(37, 33, 36, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_elytron_right_20.add(mesh_elytron_right_20);
  meshes["elytron-right"] = mesh_elytron_right_20;
  colliders["elytron-right"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["elytron-right"] ??= [];
  destructionGroups["elytron-right"].push(node_elytron_right_20);

  const endpoint_wing_right_21 = makeAttachmentEndpoint(null);
  const node_wing_right_21 = new THREE.Group();
  node_wing_right_21.name = "wing-right__pivot";
  node_wing_right_21.scale.set(1, 1, 1);
  if (endpoint_wing_right_21) {
    node_wing_right_21.position.copy(endpoint_wing_right_21.start);
    node_wing_right_21.rotation.set(0.17, 0.0, 0.49);
  } else {
    node_wing_right_21.position.set(0.52, -0.425, 0.02);
    node_wing_right_21.rotation.set(0.17, 0.0, 0.49);
  }
  node_wing_right_21.userData.sculptComponent = {"id": "wing-right", "name": "wing-right", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.47, "height": 1.62, "depth": 0.037, "units": "relative", "confidence": 0.5}, "transform": {"position": [0.52, -0.425, 0.02], "rotation": [0.17, 0, 0.49], "scale": [0.47, 1.62, 0.037]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "wing-right", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "membrane"}}, "material": "membrane", "materialLayers": ["membrane"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "vein-spine", "type": "linework", "description": "Longitudinal amber vein"}, {"id": "vein-forks", "type": "linework", "description": "Secondary branches to the wing perimeter"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(134, 98, 74, 0.43)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_wing_right_21.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "wing-right", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "membrane"}};
  (nodes["root"] ?? root).add(node_wing_right_21);
  nodes["wing-right"] = node_wing_right_21;
  const mesh_wing_right_21Geometry = endpoint_wing_right_21
    ? new THREE.CylinderGeometry(endpoint_wing_right_21.endRadius, endpoint_wing_right_21.baseRadius, endpoint_wing_right_21.length, 16, 6)
    : new THREE.SphereGeometry(0.5, 32, 20);
  if (!endpoint_wing_right_21) {
    mesh_wing_right_21Geometry.scale(0.47, 1.62, 0.037);
  }
  const mesh_wing_right_21 = new THREE.Mesh(
    mesh_wing_right_21Geometry,
    materialMap["membrane"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_wing_right_21.name = "wing-right";
  if (endpoint_wing_right_21) {
    mesh_wing_right_21.position.copy(endpoint_wing_right_21.midpoint);
    mesh_wing_right_21.quaternion.copy(endpoint_wing_right_21.quaternion);
  }
  mesh_wing_right_21.castShadow = options.castShadow ?? true;
  mesh_wing_right_21.receiveShadow = options.receiveShadow ?? true;
  mesh_wing_right_21.userData.sculptComponent = {"id": "wing-right", "name": "wing-right", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "sphere", "topologyClass": "continuous-sculpt", "topologyRationale": "Smooth organic cuticle volume with a gradual change in cross section.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry"}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0, 0.2, 0], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.47, "height": 1.62, "depth": 0.037, "units": "relative", "confidence": 0.5}, "transform": {"position": [0.52, -0.425, 0.02], "rotation": [0.17, 0, 0.49], "scale": [0.47, 1.62, 0.037]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "wing-right", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "membrane"}}, "material": "membrane", "materialLayers": ["membrane"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "vein-spine", "type": "linework", "description": "Longitudinal amber vein"}, {"id": "vein-forks", "type": "linework", "description": "Secondary branches to the wing perimeter"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(134, 98, 74, 0.43)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_wing_right_21.add(mesh_wing_right_21);
  meshes["wing-right"] = mesh_wing_right_21;
  colliders["wing-right"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["wing-right"] ??= [];
  destructionGroups["wing-right"].push(node_wing_right_21);

  const endpoint_leg_right_0_22 = makeAttachmentEndpoint(null);
  const node_leg_right_0_22 = new THREE.Group();
  node_leg_right_0_22.name = "leg-right-0__pivot";
  node_leg_right_0_22.scale.set(1, 1, 1);
  if (endpoint_leg_right_0_22) {
    node_leg_right_0_22.position.copy(endpoint_leg_right_0_22.start);
    node_leg_right_0_22.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_leg_right_0_22.position.set(0.22, 0.23, -0.15);
    node_leg_right_0_22.rotation.set(0.0, 0.0, 0.0);
  }
  node_leg_right_0_22.userData.sculptComponent = {"id": "leg-right-0", "name": "leg-right-0", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "fiber-strand", "topologyRationale": "Tubular cuticle follows a curved centerline.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, 0, 0], "rx": 0.032, "rz": 0.032, "twist": 0}, {"position": [0.39, 0.21, -0.04], "rx": 0.0256, "rz": 0.0256, "twist": 0}, {"position": [0.67, 0.54, -0.19], "rx": 0.01536, "rz": 0.01536, "twist": 0}, {"position": [0.79, 0.71, -0.31], "rx": 0.008, "rz": 0.008, "twist": 0}], "radialSegments": 10, "capEnds": true}}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0.79, 0.71, -0.31], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 1, "height": 1, "depth": 1, "units": "relative", "confidence": 0.5}, "transform": {"position": [0.22, 0.23, -0.15], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-right-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}}, "material": "limb", "materialLayers": ["limb"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(88, 64, 45, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_leg_right_0_22.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-right-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}};
  (nodes["root"] ?? root).add(node_leg_right_0_22);
  nodes["leg-right-0"] = node_leg_right_0_22;
  const mesh_leg_right_0_22Geometry = endpoint_leg_right_0_22
    ? new THREE.CylinderGeometry(endpoint_leg_right_0_22.endRadius, endpoint_leg_right_0_22.baseRadius, endpoint_leg_right_0_22.length, 16, 6)
    : buildTaperedSweepGeometry({"stations": [{"position": [0, 0, 0], "rx": 0.032, "rz": 0.032, "twist": 0}, {"position": [0.39, 0.21, -0.04], "rx": 0.0256, "rz": 0.0256, "twist": 0}, {"position": [0.67, 0.54, -0.19], "rx": 0.01536, "rz": 0.01536, "twist": 0}, {"position": [0.79, 0.71, -0.31], "rx": 0.008, "rz": 0.008, "twist": 0}], "radialSegments": 10, "capEnds": true});
  if (!endpoint_leg_right_0_22) {
    mesh_leg_right_0_22Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_leg_right_0_22 = new THREE.Mesh(
    mesh_leg_right_0_22Geometry,
    materialMap["limb"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_leg_right_0_22.name = "leg-right-0";
  if (endpoint_leg_right_0_22) {
    mesh_leg_right_0_22.position.copy(endpoint_leg_right_0_22.midpoint);
    mesh_leg_right_0_22.quaternion.copy(endpoint_leg_right_0_22.quaternion);
  }
  mesh_leg_right_0_22.castShadow = options.castShadow ?? true;
  mesh_leg_right_0_22.receiveShadow = options.receiveShadow ?? true;
  mesh_leg_right_0_22.userData.sculptComponent = {"id": "leg-right-0", "name": "leg-right-0", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "fiber-strand", "topologyRationale": "Tubular cuticle follows a curved centerline.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, 0, 0], "rx": 0.032, "rz": 0.032, "twist": 0}, {"position": [0.39, 0.21, -0.04], "rx": 0.0256, "rz": 0.0256, "twist": 0}, {"position": [0.67, 0.54, -0.19], "rx": 0.01536, "rz": 0.01536, "twist": 0}, {"position": [0.79, 0.71, -0.31], "rx": 0.008, "rz": 0.008, "twist": 0}], "radialSegments": 10, "capEnds": true}}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0.79, 0.71, -0.31], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 1, "height": 1, "depth": 1, "units": "relative", "confidence": 0.5}, "transform": {"position": [0.22, 0.23, -0.15], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-right-0", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}}, "material": "limb", "materialLayers": ["limb"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(88, 64, 45, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_leg_right_0_22.add(mesh_leg_right_0_22);
  meshes["leg-right-0"] = mesh_leg_right_0_22;
  colliders["leg-right-0"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["leg-right-0"] ??= [];
  destructionGroups["leg-right-0"].push(node_leg_right_0_22);

  const endpoint_leg_right_1_23 = makeAttachmentEndpoint(null);
  const node_leg_right_1_23 = new THREE.Group();
  node_leg_right_1_23.name = "leg-right-1__pivot";
  node_leg_right_1_23.scale.set(1, 1, 1);
  if (endpoint_leg_right_1_23) {
    node_leg_right_1_23.position.copy(endpoint_leg_right_1_23.start);
    node_leg_right_1_23.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_leg_right_1_23.position.set(0.22, 0.0, -0.15);
    node_leg_right_1_23.rotation.set(0.0, 0.0, 0.0);
  }
  node_leg_right_1_23.userData.sculptComponent = {"id": "leg-right-1", "name": "leg-right-1", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "fiber-strand", "topologyRationale": "Tubular cuticle follows a curved centerline.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, 0, 0], "rx": 0.028, "rz": 0.028, "twist": 0}, {"position": [0.59, 0.08, -0.02], "rx": 0.022400000000000003, "rz": 0.022400000000000003, "twist": 0}, {"position": [0.94, -0.19, -0.26], "rx": 0.01344, "rz": 0.01344, "twist": 0}, {"position": [1.18, -0.29, -0.35], "rx": 0.007, "rz": 0.007, "twist": 0}], "radialSegments": 10, "capEnds": true}}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [1.18, -0.29, -0.35], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 1, "height": 1, "depth": 1, "units": "relative", "confidence": 0.5}, "transform": {"position": [0.22, 0.0, -0.15], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-right-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}}, "material": "limb", "materialLayers": ["limb"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(88, 64, 45, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_leg_right_1_23.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-right-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}};
  (nodes["root"] ?? root).add(node_leg_right_1_23);
  nodes["leg-right-1"] = node_leg_right_1_23;
  const mesh_leg_right_1_23Geometry = endpoint_leg_right_1_23
    ? new THREE.CylinderGeometry(endpoint_leg_right_1_23.endRadius, endpoint_leg_right_1_23.baseRadius, endpoint_leg_right_1_23.length, 16, 6)
    : buildTaperedSweepGeometry({"stations": [{"position": [0, 0, 0], "rx": 0.028, "rz": 0.028, "twist": 0}, {"position": [0.59, 0.08, -0.02], "rx": 0.022400000000000003, "rz": 0.022400000000000003, "twist": 0}, {"position": [0.94, -0.19, -0.26], "rx": 0.01344, "rz": 0.01344, "twist": 0}, {"position": [1.18, -0.29, -0.35], "rx": 0.007, "rz": 0.007, "twist": 0}], "radialSegments": 10, "capEnds": true});
  if (!endpoint_leg_right_1_23) {
    mesh_leg_right_1_23Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_leg_right_1_23 = new THREE.Mesh(
    mesh_leg_right_1_23Geometry,
    materialMap["limb"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_leg_right_1_23.name = "leg-right-1";
  if (endpoint_leg_right_1_23) {
    mesh_leg_right_1_23.position.copy(endpoint_leg_right_1_23.midpoint);
    mesh_leg_right_1_23.quaternion.copy(endpoint_leg_right_1_23.quaternion);
  }
  mesh_leg_right_1_23.castShadow = options.castShadow ?? true;
  mesh_leg_right_1_23.receiveShadow = options.receiveShadow ?? true;
  mesh_leg_right_1_23.userData.sculptComponent = {"id": "leg-right-1", "name": "leg-right-1", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "fiber-strand", "topologyRationale": "Tubular cuticle follows a curved centerline.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, 0, 0], "rx": 0.028, "rz": 0.028, "twist": 0}, {"position": [0.59, 0.08, -0.02], "rx": 0.022400000000000003, "rz": 0.022400000000000003, "twist": 0}, {"position": [0.94, -0.19, -0.26], "rx": 0.01344, "rz": 0.01344, "twist": 0}, {"position": [1.18, -0.29, -0.35], "rx": 0.007, "rz": 0.007, "twist": 0}], "radialSegments": 10, "capEnds": true}}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [1.18, -0.29, -0.35], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 1, "height": 1, "depth": 1, "units": "relative", "confidence": 0.5}, "transform": {"position": [0.22, 0.0, -0.15], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-right-1", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}}, "material": "limb", "materialLayers": ["limb"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(88, 64, 45, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_leg_right_1_23.add(mesh_leg_right_1_23);
  meshes["leg-right-1"] = mesh_leg_right_1_23;
  colliders["leg-right-1"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["leg-right-1"] ??= [];
  destructionGroups["leg-right-1"].push(node_leg_right_1_23);

  const endpoint_leg_right_2_24 = makeAttachmentEndpoint(null);
  const node_leg_right_2_24 = new THREE.Group();
  node_leg_right_2_24.name = "leg-right-2__pivot";
  node_leg_right_2_24.scale.set(1, 1, 1);
  if (endpoint_leg_right_2_24) {
    node_leg_right_2_24.position.copy(endpoint_leg_right_2_24.start);
    node_leg_right_2_24.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_leg_right_2_24.position.set(0.22, -0.25, -0.15);
    node_leg_right_2_24.rotation.set(0.0, 0.0, 0.0);
  }
  node_leg_right_2_24.userData.sculptComponent = {"id": "leg-right-2", "name": "leg-right-2", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "fiber-strand", "topologyRationale": "Tubular cuticle follows a curved centerline.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, 0, 0], "rx": 0.024, "rz": 0.024, "twist": 0}, {"position": [0.55, -0.24, -0.04], "rx": 0.019200000000000002, "rz": 0.019200000000000002, "twist": 0}, {"position": [0.76, -0.72, -0.29], "rx": 0.011519999999999999, "rz": 0.011519999999999999, "twist": 0}, {"position": [0.93, -1.14, -0.45], "rx": 0.006, "rz": 0.006, "twist": 0}], "radialSegments": 10, "capEnds": true}}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0.93, -1.14, -0.45], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 1, "height": 1, "depth": 1, "units": "relative", "confidence": 0.5}, "transform": {"position": [0.22, -0.25, -0.15], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-right-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}}, "material": "limb", "materialLayers": ["limb"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(88, 64, 45, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_leg_right_2_24.userData.actionProfile = {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-right-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}};
  (nodes["root"] ?? root).add(node_leg_right_2_24);
  nodes["leg-right-2"] = node_leg_right_2_24;
  const mesh_leg_right_2_24Geometry = endpoint_leg_right_2_24
    ? new THREE.CylinderGeometry(endpoint_leg_right_2_24.endRadius, endpoint_leg_right_2_24.baseRadius, endpoint_leg_right_2_24.length, 16, 6)
    : buildTaperedSweepGeometry({"stations": [{"position": [0, 0, 0], "rx": 0.024, "rz": 0.024, "twist": 0}, {"position": [0.55, -0.24, -0.04], "rx": 0.019200000000000002, "rz": 0.019200000000000002, "twist": 0}, {"position": [0.76, -0.72, -0.29], "rx": 0.011519999999999999, "rz": 0.011519999999999999, "twist": 0}, {"position": [0.93, -1.14, -0.45], "rx": 0.006, "rz": 0.006, "twist": 0}], "radialSegments": 10, "capEnds": true});
  if (!endpoint_leg_right_2_24) {
    mesh_leg_right_2_24Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_leg_right_2_24 = new THREE.Mesh(
    mesh_leg_right_2_24Geometry,
    materialMap["limb"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_leg_right_2_24.name = "leg-right-2";
  if (endpoint_leg_right_2_24) {
    mesh_leg_right_2_24.position.copy(endpoint_leg_right_2_24.midpoint);
    mesh_leg_right_2_24.quaternion.copy(endpoint_leg_right_2_24.quaternion);
  }
  mesh_leg_right_2_24.castShadow = options.castShadow ?? true;
  mesh_leg_right_2_24.receiveShadow = options.receiveShadow ?? true;
  mesh_leg_right_2_24.userData.sculptComponent = {"id": "leg-right-2", "name": "leg-right-2", "level": "meso", "role": "body", "importance": 1.0, "confidence": 0.85, "primitive": "tapered-sweep", "topologyClass": "fiber-strand", "topologyRationale": "Tubular cuticle follows a curved centerline.", "geometryDescriptor": {"topologyIntent": "low-poly blockout with bevel-ready edges", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "vertex normals from generated geometry", "taperedSweep": {"stations": [{"position": [0, 0, 0], "rx": 0.024, "rz": 0.024, "twist": 0}, {"position": [0.55, -0.24, -0.04], "rx": 0.019200000000000002, "rz": 0.019200000000000002, "twist": 0}, {"position": [0.76, -0.72, -0.29], "rx": 0.011519999999999999, "rz": 0.011519999999999999, "twist": 0}, {"position": [0.93, -1.14, -0.45], "rx": 0.006, "rz": 0.006, "twist": 0}], "radialSegments": 10, "capEnds": true}}, "parent": "root", "attachment": {"parentId": "root", "localStart": [0, 0, 0], "localEnd": [0.93, -1.14, -0.45], "contactType": "overlap", "embedDepth": 0.04, "gapTolerance": 0.02, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 1, "height": 1, "depth": 1, "units": "relative", "confidence": 0.5}, "transform": {"position": [0.22, -0.25, -0.15], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "part", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.5}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": true}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "leg-right-2", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "limb"}}, "material": "limb", "materialLayers": ["limb"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(88, 64, 45, 1)", "secondaryAlbedo": "rgba(54, 36, 27, 1)", "materialClass": "skin", "materialClassConfidence": 0.85, "evidenceRefs": ["full-object"]}};
  node_leg_right_2_24.add(mesh_leg_right_2_24);
  meshes["leg-right-2"] = mesh_leg_right_2_24;
  colliders["leg-right-2"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "Replace with sphere/capsule/compound proxy when the object shape demands it."};
  destructionGroups["leg-right-2"] ??= [];
  destructionGroups["leg-right-2"].push(node_leg_right_2_24);

  root.userData.sculptRuntime = { nodes, meshes, sockets, colliders, destructionGroups } satisfies ProceduralModelRuntime;
  root.userData.lookDevTargets = {"qualityPriority": "reference-fidelity", "materialPass": {"albedoPaletteRequired": true, "roughnessVariationRequired": true, "normalOrBumpRequired": true, "localOverridesRequired": true, "minimumTextureResolution": 1024, "preferredTextureResolution": 2048, "independentMapChannels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "requiredSurfaceFrequencyBands": ["macro", "meso", "micro"], "geometryReliefRequiredWhenSilhouetteAffected": true, "referencePbrExtraction": {"requiredWhenSourceImagePresent": true, "targetThreshold": 0.7, "stopOnLowConfidence": true, "script": "forge/stage1_intake/extract_pbr_evidence.py", "acceptedLimitation": "single-image extraction is reference-derived inference, not exact photogrammetry"}, "mustAvoid": ["single flat albedo per material", "uniform roughness", "albedo texture reused as roughness/height/normal/AO", "single-frequency random noise", "plastic-looking smooth bark, stone, cloth, foliage, or aged material", "local color/detail described only in prose without material masks", "claiming exact PBR recovery when confidence is below the target threshold"]}, "lightingPass": {"requiredTerms": ["key light", "fill light", "rim or environment light", "exposure", "tone mapping", "background", "contact shadow"], "mustAvoid": ["ambient-only lighting", "flat value range", "missing contact shadow", "reference lighting copied without separating material readability"]}, "screenshotReview": ["Compare albedo palette and local color zones.", "Compare roughness/normal/bump response under light.", "Compare cavity dirt, edge wear, stains, moss, scratches, or other local masks.", "Compare key/fill/rim structure, exposure, tone mapping, background, and contact shadows.", "Capture a neutral-light render to verify material readability without reference lighting.", "Capture a grazing-light close-up to expose flat normals, uniform roughness, tiling, and plastic highlights.", "Capture a reference-matched render from the same camera framing as the source."]};
  root.userData.actionReadiness = {
    note: 'Use root.userData.sculptRuntime.nodes for transforms, sockets for attachments, colliders for physics proxies, and destructionGroups for breakable sets.',
  };
  return root;
}

export function createVagaLumeSalociLookDevLights(
  mode: 'neutral' | 'grazing' | 'reference' = 'neutral',
): THREE.Group {
  const lights = new THREE.Group();
  lights.name = "Vaga-lume Saloci look-dev lights";
  const hemi = new THREE.HemisphereLight(
    mode === 'reference' ? 0xfff0d6 : 0xf2f4ff,
    0x363b42,
    mode === 'grazing' ? 0.28 : mode === 'reference' ? 0.72 : 0.85,
  );
  lights.add(hemi);
  const key = new THREE.DirectionalLight(
    mode === 'reference' ? 0xffcf8a : 0xfff4e8,
    mode === 'grazing' ? 4.2 : mode === 'reference' ? 2.6 : 2.15,
  );
  if (mode === 'grazing') key.position.set(7.5, 1.1, 4.0);
  else if (mode === 'reference') key.position.set(-4.5, 7.5, 5.0);
  else key.position.set(-4.0, 6.0, 5.5);
  key.castShadow = true;
  key.shadow.mapSize.set(4096, 4096);
  key.shadow.bias = -0.00025;
  key.shadow.normalBias = 0.018;
  key.shadow.radius = 7;
  key.shadow.blurSamples = 24;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 30;
  key.shadow.camera.left = -2.6;
  key.shadow.camera.right = 2.6;
  key.shadow.camera.top = 2.6;
  key.shadow.camera.bottom = -2.6;
  key.shadow.camera.updateProjectionMatrix();
  lights.add(key);
  const fill = new THREE.DirectionalLight(0xa8c4ff, mode === 'grazing' ? 0.12 : 0.42);
  fill.position.set(4.0, 3.0, 3.5);
  lights.add(fill);
  const rim = new THREE.DirectionalLight(0xfff1c4, mode === 'grazing' ? 0.28 : 0.85);
  rim.position.set(0.5, 4.5, -6.0);
  lights.add(rim);
  lights.userData.reviewMode = mode;
  lights.userData.lightingFromPhoto = [{"role": "key", "position": [-3, 4, 5], "color": "#fff0db", "intensity": 3.1, "notes": "Neutral warm exposure and ACES tone mapping."}, {"role": "fill", "position": [3, 0, 3], "color": "#a9baff", "intensity": 1.5, "notes": "Low-intensity cool fill leaves ambient occlusion around cuticle joints."}, {"role": "rim", "position": [1, 0, -4], "color": "#ffae57", "intensity": 3.3, "notes": "Grazing amber wing-edge highlight. Airborne subject has no ground shadow."}];
  lights.userData.lookDevTargets = {"qualityPriority": "reference-fidelity", "materialPass": {"albedoPaletteRequired": true, "roughnessVariationRequired": true, "normalOrBumpRequired": true, "localOverridesRequired": true, "minimumTextureResolution": 1024, "preferredTextureResolution": 2048, "independentMapChannels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "requiredSurfaceFrequencyBands": ["macro", "meso", "micro"], "geometryReliefRequiredWhenSilhouetteAffected": true, "referencePbrExtraction": {"requiredWhenSourceImagePresent": true, "targetThreshold": 0.7, "stopOnLowConfidence": true, "script": "forge/stage1_intake/extract_pbr_evidence.py", "acceptedLimitation": "single-image extraction is reference-derived inference, not exact photogrammetry"}, "mustAvoid": ["single flat albedo per material", "uniform roughness", "albedo texture reused as roughness/height/normal/AO", "single-frequency random noise", "plastic-looking smooth bark, stone, cloth, foliage, or aged material", "local color/detail described only in prose without material masks", "claiming exact PBR recovery when confidence is below the target threshold"]}, "lightingPass": {"requiredTerms": ["key light", "fill light", "rim or environment light", "exposure", "tone mapping", "background", "contact shadow"], "mustAvoid": ["ambient-only lighting", "flat value range", "missing contact shadow", "reference lighting copied without separating material readability"]}, "screenshotReview": ["Compare albedo palette and local color zones.", "Compare roughness/normal/bump response under light.", "Compare cavity dirt, edge wear, stains, moss, scratches, or other local masks.", "Compare key/fill/rim structure, exposure, tone mapping, background, and contact shadows.", "Capture a neutral-light render to verify material readability without reference lighting.", "Capture a grazing-light close-up to expose flat normals, uniform roughness, tiling, and plastic highlights.", "Capture a reference-matched render from the same camera framing as the source."]};
  return lights;
}

// PBR materials (clearcoat/iridescence/transmission/anisotropy) need an environment
// map to visually behave as intended — call this once per renderer and assign the
// result to scene.environment before rendering. No external HDR asset required.
export function createVagaLumeSalociEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const texture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  return texture;
}

// Plan 1.3 §3.2 — auto-framing by bounding box. The Divine Eye can only compare a
// render to the reference if the object is FRAMED consistently (an object framed
// differently scores as wrong even when its shape is right). This positions the camera
// deterministically from the object's bounding box so it fills the frame at a stable
// margin, and sets near/far to the object scale. Call after adding the model to the
// scene, and again on resize (after updating camera.aspect).
export function frameVagaLumeSalociCamera(
  camera: THREE.PerspectiveCamera,
  object: THREE.Object3D,
  options: { margin?: number; azimuthDeg?: number; elevationDeg?: number } = {},
): void {
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const margin = options.margin ?? 1.15;
  const maxDim = Math.max(size.x, size.y, size.z) * margin;
  const fov = (camera.fov * Math.PI) / 180;
  // distance so the largest object dimension fits vertically in the frame
  const distance = (maxDim / 2) / Math.tan(fov / 2);
  const az = ((options.azimuthDeg ?? 0) * Math.PI) / 180;
  const el = ((options.elevationDeg ?? 0) * Math.PI) / 180;
  const dir = new THREE.Vector3(
    Math.sin(az) * Math.cos(el),
    Math.sin(el),
    Math.cos(az) * Math.cos(el),
  );
  camera.position.copy(center).addScaledVector(dir, distance);
  camera.near = Math.max(0.01, distance - maxDim);
  camera.far = distance + maxDim * 2;
  camera.lookAt(center);
  camera.updateProjectionMatrix();
}

// Plan 1.3 §3.2c — PRESENTATION composer (DOF + bloom). CRITICAL (R-POSTFX): this is
// for the showcase/hero render ONLY. The Divine Eye's EVALUATION render MUST use a
// plain renderer with NO composer — bloom blows highlights and DOF blurs edges, which
// would corrupt the deterministic IoU/DCD/edge/blowout signals. Enable dof/bloom ONLY
// when the reference photo actually exhibits them (detect_reference_effects.py authorizes).
export function createVagaLumeSalociPresentationComposer(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  options: { dof?: boolean; bloom?: boolean; bloomStrength?: number; dofFocus?: number; dofAperture?: number } = {},
): EffectComposer {
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  if (options.dof) {
    composer.addPass(new BokehPass(scene, camera, {
      focus: options.dofFocus ?? 10.0,
      aperture: options.dofAperture ?? 0.0002,
      maxblur: 0.01,
    }));
  }
  if (options.bloom) {
    const size = new THREE.Vector2();
    renderer.getSize(size);
    composer.addPass(new UnrealBloomPass(size, options.bloomStrength ?? 0.4, 0.4, 0.85));
  }
  return composer;
}

export function configureVagaLumeSalociRenderer(renderer: THREE.WebGLRenderer): void {
  // Load-bearing for view-dependent finishes (anodized / Doppler): without ACES + sRGB
  // the environment reflection reads flat/washed instead of a believable metal response.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
}

export function createVagaLumeSalociInspectControls(
  camera: THREE.Camera,
  domElement: HTMLElement,
): OrbitControls {
  // View-dependent finishes only read correctly once the user orbits — their color
  // comes from the environment reflection, not albedo, so free rotation matters here.
  const controls = new OrbitControls(camera, domElement);
  controls.enableDamping = true;
  controls.minDistance = 1.0;
  controls.maxDistance = 8.0;
  controls.autoRotate = false;
  return controls;
}


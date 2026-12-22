/**
 * 3D graphics support (#865): a small software renderer that outputs SVG.
 *
 * Covers the three things the issue asks for:
 * - **Scene setup**: {@link Scene} holds meshes, a camera and lights.
 * - **Model loading**: {@link parseObj} reads Wavefront OBJ text into a {@link Mesh}.
 * - **Lighting**: faces are flat-shaded with Lambert diffuse lighting from
 *   directional lights plus an ambient term.
 *
 * `scene.renderSvg()` projects faces with a perspective camera, sorts them
 * back-to-front (painter's algorithm), culls back faces and returns an SVG
 * string. It needs no WebGL, so it also works in Node and in tests.
 */

export type Vec3 = readonly [number, number, number];

export interface Mesh {
  vertices: Vec3[];
  /** Faces as vertex indices (triangles or polygons). */
  faces: number[][];
  color: string;
  /** Translation applied to every vertex. */
  position: Vec3;
  /** Uniform scale. */
  scale: number;
  /** Rotation in radians around X, Y, Z (applied in that order). */
  rotation: Vec3;
}

export interface DirectionalLight {
  /** Direction the light travels in (need not be normalised). */
  direction: Vec3;
  intensity: number;
}

export interface Camera {
  position: Vec3;
  /** Point the camera looks at. */
  target: Vec3;
  /** Vertical field of view in degrees. */
  fov: number;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => {
  const len = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / len, a[1] / len, a[2] / len];
};

/** Parses Wavefront OBJ text (`v` and `f` records; `f` may use `v/vt/vn` and negative indices). */
export function parseObj(text: string, color = '#9ca3af'): Mesh {
  const vertices: Vec3[] = [];
  const faces: number[][] = [];
  for (const raw of text.split(/\r?\n/)) {
    const parts = raw.trim().split(/\s+/);
    if (parts[0] === 'v' && parts.length >= 4) {
      vertices.push([Number(parts[1]), Number(parts[2]), Number(parts[3])]);
    } else if (parts[0] === 'f' && parts.length >= 4) {
      const face = parts.slice(1).map((token) => {
        const index = Number.parseInt(token.split('/')[0] as string, 10);
        return index < 0 ? vertices.length + index : index - 1;
      });
      if (face.some((i) => !Number.isInteger(i) || i < 0 || i >= vertices.length)) {
        throw new Error(`OBJ face references a missing vertex: "${raw.trim()}"`);
      }
      faces.push(face);
    }
  }
  return { vertices, faces, color, position: [0, 0, 0], scale: 1, rotation: [0, 0, 0] };
}

/** A unit cube centred on the origin. */
export function createCube(color = '#2563eb'): Mesh {
  const h = 0.5;
  return {
    vertices: [[-h, -h, -h], [h, -h, -h], [h, h, -h], [-h, h, -h], [-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]],
    faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [0, 4, 7, 3]],
    color,
    position: [0, 0, 0],
    scale: 1,
    rotation: [0, 0, 0],
  };
}

function transform(mesh: Mesh): Vec3[] {
  const [rx, ry, rz] = mesh.rotation;
  return mesh.vertices.map(([x0, y0, z0]) => {
    let x = x0 * mesh.scale;
    let y = y0 * mesh.scale;
    let z = z0 * mesh.scale;
    [y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
    [x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
    [x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)];
    return [x + mesh.position[0], y + mesh.position[1], z + mesh.position[2]] as Vec3;
  });
}

function shade(hex: string, factor: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = Number.parseInt(m[1] as string, 16);
  const ch = (shift: number): number => Math.max(0, Math.min(255, Math.round(((n >> shift) & 255) * factor)));
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

export class Scene {
  readonly meshes: Mesh[] = [];
  readonly lights: DirectionalLight[] = [];
  camera: Camera = { position: [0, 0, 5], target: [0, 0, 0], fov: 60 };
  ambient = 0.25;
  background = '#ffffff';

  constructor(readonly width = 480, readonly height = 320) {}

  add(mesh: Mesh): this {
    this.meshes.push(mesh);
    return this;
  }

  addLight(light: DirectionalLight): this {
    this.lights.push(light);
    return this;
  }

  /** Diffuse brightness (0..1) for a face with unit normal `n`. */
  lightingFor(n: Vec3): number {
    const lit = this.lights.reduce((sum, l) => sum + l.intensity * Math.max(0, -dot(n, norm(l.direction))), 0);
    return Math.min(1, this.ambient + lit);
  }

  renderSvg(): string {
    const { position: eye, target, fov } = this.camera;
    const forward = norm(sub(target, eye));
    const right = norm(cross(forward, [0, 1, 0]));
    const up = cross(right, forward);
    const focal = 1 / Math.tan((fov * Math.PI) / 360);
    const aspect = this.width / this.height;

    const polys: Array<{ depth: number; points: string; fill: string }> = [];
    for (const mesh of this.meshes) {
      const world = transform(mesh);
      const view = world.map((v) => {
        const d = sub(v, eye);
        return [dot(d, right), dot(d, up), dot(d, forward)] as Vec3;
      });
      for (const face of mesh.faces) {
        const wv = face.map((i) => world[i] as Vec3);
        const cv = face.map((i) => view[i] as Vec3);
        if (cv.some((p) => p[2] <= 0.01)) continue; // behind the camera
        const normal = norm(cross(sub(wv[1] as Vec3, wv[0] as Vec3), sub(wv[2] as Vec3, wv[0] as Vec3)));
        const toEye = sub(eye, wv[0] as Vec3);
        if (dot(normal, toEye) <= 0) continue; // back face
        const points = cv
          .map(([x, y, z]) => `${Math.round(((x * focal) / (z * aspect) + 1) * 0.5 * this.width * 100) / 100},${Math.round((1 - (y * focal) / z) * 0.5 * this.height * 100) / 100}`)
          .join(' ');
        const depth = cv.reduce((s, p) => s + p[2], 0) / cv.length;
        polys.push({ depth, points, fill: shade(mesh.color, this.lightingFor(normal)) });
      }
    }
    polys.sort((a, b) => b.depth - a.depth);
    const body = polys.map((p) => `<polygon points="${p.points}" fill="${p.fill}" stroke="#111827" stroke-width="0.5"/>`).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.width} ${this.height}" width="${this.width}" height="${this.height}"><rect width="100%" height="100%" fill="${this.background}"/>${body}</svg>`;
  }
}

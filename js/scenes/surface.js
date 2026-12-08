// 2-D Partial Dependence as a 3D terrain: two features span the floor, and height (and colour) is
// the model's average predicted house value with those two features forced to each grid value.
// The floor tilts toward you so the terrain rises out of the glass; it sways slowly, and dragging
// turns it.

import { label, ramp, disposeTree } from './common.js';
import { fmtValue } from '../data.js';

const SIZE = 0.084;    // floor edge, metres
const HEIGHT = 0.032;  // full value range
const TILT = 0.62;     // rad, top edge away from the viewer

export class SurfaceScene {
  constructor(THREE, pd, FEATURES) {
    this.T = THREE;
    this.pd = pd;
    this.group = new THREE.Group();
    this.group.position.set(0.004, -0.014, -0.024);
    this.group.rotation.x = TILT;
    this.yawG = new THREE.Group();
    this.group.add(this.yawG);
    this.pickables = [];
    this.userYaw = 0;
    this.t = 0;
    this.grow = 0;

    const { xs, ys, z, min, max } = pd, nx = xs.length, ny = ys.length;
    const span = Math.max(1e-6, max - min);
    const pos = new Float32Array(nx * ny * 3), col = new Float32Array(nx * ny * 3), uv = new Float32Array(nx * ny * 2);
    const c = new THREE.Color();
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i, t = (z[k] - min) / span;
      pos[k * 3] = (i / (nx - 1) - 0.5) * SIZE;
      pos[k * 3 + 1] = t * HEIGHT;
      pos[k * 3 + 2] = (0.5 - j / (ny - 1)) * SIZE;  // first y value at the front
      ramp(THREE, t, c); col.set([c.r, c.g, c.b], k * 3);
      uv[k * 2] = i / (nx - 1); uv[k * 2 + 1] = j / (ny - 1);
    }
    const idx = [];
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, d = a + nx, e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    this.heights = Float32Array.from({ length: nx * ny }, (_, k) => pos[k * 3 + 1]);
    this.geo = geo;
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.0, side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0.0 }));
    mesh.userData.kind = 'surface';
    this.mesh = mesh;
    this.yawG.add(mesh);
    this.pickables.push(mesh);

    // Grid lines on the surface (every grid line for small grids, every 3rd for the 24×24).
    const lp = [], stepI = nx > 8 ? 3 : 1, stepJ = ny > 8 ? 3 : 1;
    const P = (i, j) => [pos[(j * nx + i) * 3], pos[(j * nx + i) * 3 + 1] + 0.0002, pos[(j * nx + i) * 3 + 2]];
    for (let j = 0; j < ny; j += stepJ) for (let i = 0; i < nx - 1; i++) lp.push(...P(i, j), ...P(i + 1, j));
    for (let i = 0; i < nx; i += stepI) for (let j = 0; j < ny - 1; j++) lp.push(...P(i, j), ...P(i, j + 1));
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
    this.lineGeo = lg; this.linePos = Float32Array.from(lp);
    this.yawG.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x0a1020, transparent: true, opacity: 0.45 })));

    // Floor outline and its shadow footprint.
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE), new THREE.MeshBasicMaterial({ color: 0x0b111d, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -0.0006;
    this.yawG.add(floor);
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(SIZE, SIZE)), new THREE.LineBasicMaterial({ color: 0x33496e }));
    edge.rotation.x = -Math.PI / 2; edge.position.y = -0.0004;
    this.yawG.add(edge);

    // Axis labels: feature X along the front edge, feature Y along the left edge.
    const fx = FEATURES[pd.fx], fy = FEATURES[pd.fy];
    const ax = label(THREE, fx.name + ' →', { height: 0.0042, color: '#c9d4e8' });
    ax.position.set(0, -0.001, SIZE / 2 + 0.008);
    this.yawG.add(ax);
    for (const [i, a] of [[0, 'left'], [nx - 1, 'right']]) {
      const s = label(THREE, fx.fmt(xs[i]), { height: 0.0033, color: '#8d9bb5', align: a });
      s.position.set((i / (nx - 1) - 0.5) * SIZE, -0.001, SIZE / 2 + 0.0035);
      this.yawG.add(s);
    }
    const ay = label(THREE, fy.name + ' →', { height: 0.0042, color: '#c9d4e8', align: 'right' });
    ay.position.set(-SIZE / 2 - 0.004, -0.001, 0);
    this.yawG.add(ay);
    for (const j of [0, ny - 1]) {
      const s = label(THREE, fy.fmt(ys[j]), { height: 0.0033, color: '#8d9bb5', align: 'right' });
      s.position.set(-SIZE / 2 - 0.004, -0.001, (0.5 - j / (ny - 1)) * SIZE);
      this.yawG.add(s);
    }
    // Title floats above the back edge, facing the viewer (sprites always face the camera).
    const title = label(THREE, 'Partial Dependence', { height: 0.0062, weight: 750, sub: `Predicted value ${fmtValue(min)} → ${fmtValue(max)} as ${fx.name.toLowerCase()} and ${fy.name.toLowerCase()} change` });
    title.position.set(0, HEIGHT + 0.012, -SIZE / 2);
    this.yawG.add(title);
  }

  update(dt, swayDt = dt) {
    this.t += dt;
    this.grow = Math.min(1, this.grow + dt * 1.4);
    const e = 1 - Math.pow(1 - this.grow, 3);
    this.mesh.scale.y = Math.max(0.001, e);
    this.yawG.children[1].scale.y = Math.max(0.001, e);
    this.sw = (this.sw || 0) + swayDt;
    this.yawG.rotation.y = 0.32 * Math.sin(this.sw * 0.22) + this.userYaw;
  }

  /** Feature values and predicted value at a raycast hit on the terrain. */
  valueAt(hit) {
    const { xs, ys, z } = this.pd, nx = xs.length, ny = ys.length;
    const u = hit.uv.x * (nx - 1), v = hit.uv.y * (ny - 1);
    const i = Math.min(nx - 2, Math.floor(u)), j = Math.min(ny - 2, Math.floor(v)), a = u - i, b = v - j;
    const q = (ii, jj) => z[jj * nx + ii];
    const val = (1 - a) * (1 - b) * q(i, j) + a * (1 - b) * q(i + 1, j) + (1 - a) * b * q(i, j + 1) + a * b * q(i + 1, j + 1);
    const lerp = (arr, t) => { const k = Math.min(arr.length - 2, Math.floor(t)); return arr[k] + (arr[k + 1] - arr[k]) * (t - k); };
    return { x: lerp(xs, u), y: lerp(ys, v), value: val };
  }

  setHovered(obj) { this.mesh.material.emissiveIntensity = obj ? 0.06 : 0; }

  dispose() { disposeTree(this.group); }
}

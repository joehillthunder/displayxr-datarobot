// The opening scene: the whole pipeline as an "AI factory" stack in depth. Data at the bottom and
// furthest behind the glass, then compute, model and governance, and on top, nearest to you, the
// layer where a person sees the decision. Particles flow up through the stack. Every number on a
// layer is live from this page's own run (rows loaded, training time, holdout R²), and tapping a
// layer opens the insight that shows it.
//
// The framing echoes the enterprise "AI factory" approach (your data, your infrastructure,
// governed and explainable) in generic words; it names no vendor's product.

import { label, ramp, disposeTree } from './common.js';

const W = 0.112, H = 0.0075, D = 0.034;   // slab size, metres
const PITCH = 0.0175;                      // vertical spacing
const Z_BACK = -0.034, Z_STEP = 0.0095;    // bottom layer furthest back; each layer steps forward

export class FactoryScene {
  constructor(THREE, result, data) {
    this.T = THREE;
    this.group = new THREE.Group();
    this.group.position.set(0.018, -0.006, 0);
    this.inner = new THREE.Group();
    this.inner.rotation.x = 0.38;           // tip the stack so the slab tops show
    this.group.add(this.inner);
    this.pickables = [];
    this.slabs = [];
    this.t = 0; this.sw = 0; this.userYaw = 0; this.grow = 0;
    const m = result.metrics;
    this.layers = [
      { name: 'Your data', sub: `${data.n.toLocaleString('en-US')} rows · ${data.X.length} features · never left this device`, goto: 'predictions' },
      { name: 'Your compute', sub: `Trained right here in ${(m.trainMs / 1000).toFixed(1)} s · no cloud round-trip`, goto: 'impact' },
      { name: 'The model', sub: `${m.trees} boosted trees · holdout R² ${m.r2.toFixed(3)}`, goto: 'predictions' },
      { name: 'Governance', sub: 'What it relies on · why each decision', goto: 'impact' },
      { name: 'See the decision', sub: 'Glasses-free 3D · DisplayXR on Leia', goto: 'surface' },
    ];
    const N = this.layers.length, y0 = -((N - 1) * PITCH) / 2;
    this.layers.forEach((L, i) => {
      const y = y0 + i * PITCH, z = Z_BACK + i * Z_STEP;
      const col = ramp(THREE, 0.08 + 0.92 * i / (N - 1));
      const slab = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.25, roughness: 0.5, transparent: true, opacity: 0.6, depthWrite: false }));
      slab.position.set(0, y, z);
      slab.userData = { kind: 'layer', i, goto: L.goto, name: L.name, sub: L.sub };
      this.inner.add(slab);
      this.slabs.push(slab);
      this.pickables.push(slab);
      // Edge glow on the top face.
      const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(W, H, D)), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25 }));
      slab.add(edge);
      // Labels all sit at the glass, in a column left of the stack, so the far layers' text is as
      // readable as the near ones'. They live in the untilted group at the slab's on-screen height.
      const lb = label(THREE, L.name, { height: 0.005, weight: 750, sub: L.sub, align: 'right', color: i === N - 1 ? '#ffffff' : '#dfe7f5' });
      const ty = y * Math.cos(0.38) - z * Math.sin(0.38);
      lb.position.set(-W / 2 - 0.011, ty, 0);
      this.group.add(lb);
      slab.userData.label = lb;
    });
    // Particles rising through the stack: data on its way to becoming a decision.
    const P = 260;
    this.P = P;
    this.pPhase = new Float32Array(P); this.pX = new Float32Array(P); this.pZ = new Float32Array(P);
    const pos = new Float32Array(P * 3), colr = new Float32Array(P * 3);
    for (let k = 0; k < P; k++) { this.pPhase[k] = Math.random(); this.pX[k] = (Math.random() - 0.5) * W * 0.85; this.pZ[k] = (Math.random() - 0.5) * D * 0.7; }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    pg.setAttribute('color', new THREE.BufferAttribute(colr, 3));
    this.pts = new THREE.Points(pg, new THREE.PointsMaterial({ size: 0.0017, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false }));
    this.inner.add(this.pts);
    this.y0 = y0; this.N = N;
    this._c = new THREE.Color();
    const title = label(THREE, 'From your data to a decision you can see', { height: 0.0058, weight: 750, sub: 'Every layer runs in this page. Tap a layer to open it.', align: 'left' });
    title.position.set(-0.096, 0.05, 0.004);
    this.group.add(title);
  }

  update(dt, swayDt = dt) {
    this.t += dt; this.sw += swayDt;
    this.grow = Math.min(1, this.grow + dt * 0.9);
    // Layers rise into place one after another.
    this.slabs.forEach((s, i) => {
      const p = Math.min(1, Math.max(0, this.grow * 1.6 - i * 0.15));
      const e = 1 - Math.pow(1 - p, 3);
      s.scale.set(Math.max(0.001, e), 1, 1);
      s.userData.label.material.opacity = e;
    });
    const pos = this.pts.geometry.attributes.position, col = this.pts.geometry.attributes.color;
    const span = (this.N - 1) * PITCH + 0.01;
    for (let k = 0; k < this.P; k++) {
      const ph = (this.pPhase[k] + this.t * 0.06) % 1;
      const y = this.y0 - 0.005 + ph * span;
      const li = Math.min(this.N - 1, Math.max(0, (y - this.y0) / PITCH));
      // Particles follow the stack's forward step and converge toward the centre as they rise.
      const conv = 1 - 0.6 * ph;
      pos.setXYZ(k, this.pX[k] * conv, y, Z_BACK + li * Z_STEP + this.pZ[k] * conv);
      ramp(this.T, 0.1 + 0.9 * ph, this._c);
      col.setXYZ(k, this._c.r, this._c.g, this._c.b);
    }
    pos.needsUpdate = true; col.needsUpdate = true;
    this.inner.rotation.y = 0.18 * Math.sin(this.sw * 0.25) + this.userYaw;
  }

  setHovered(obj) {
    for (const s of this.slabs) s.material.emissiveIntensity = s === obj ? 0.7 : 0.25;
  }

  dispose() { disposeTree(this.group); }
}

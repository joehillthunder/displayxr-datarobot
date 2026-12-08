// Feature Impact in depth: one bar per feature, ranked top to bottom, and each rank a step further
// behind the glass, so the feature that matters most is literally nearest to you. Bar length is the
// normalised permutation impact (top feature = 100%).

import { label, ramp, rule, disposeTree } from './common.js';

const X0 = -0.028;      // where bars start
const LEN = 0.092;      // length of a 100% bar
const ROW = 0.0094;     // vertical pitch
const STEP_Z = 0.0042;  // depth step per rank
const Z0 = 0.006;       // rank 1 sits 6 mm in front of the glass

export class ImpactScene {
  constructor(THREE, result, FEATURES) {
    this.T = THREE;
    this.group = new THREE.Group();
    this.pickables = [];
    this.bars = [];
    const g = this.group, items = result.impact, K = items.length;
    const top = ((K - 1) * ROW) / 2;
    const unit = new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0, 0);
    items.forEach((it, k) => {
      const f = FEATURES[it.f];
      const y = top - k * ROW, z = Z0 - k * STEP_Z;
      const col = ramp(THREE, 0.15 + 0.85 * it.norm);
      const mat = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.35, roughness: 0.45, metalness: 0.05 });
      const bar = new THREE.Mesh(unit, mat);
      bar.position.set(X0, y, z);
      bar.scale.set(Math.max(0.0015, it.norm * LEN), ROW * 0.62, 0.006);
      bar.userData = { kind: 'impact', f: it.f, norm: it.norm, rmseIncrease: it.rmseIncrease, rank: k + 1, full: bar.scale.x };
      bar.scale.x = 0.0001;
      g.add(bar);
      this.bars.push(bar);
      this.pickables.push(bar);
      // A faint track behind each bar shows the 100% length.
      const track = rule(THREE, LEN, ROW * 0.62, 0.0004, 0x1f2c44, 0.8);
      track.position.set(X0 + LEN / 2, y, z - 0.0034);
      g.add(track);
      const name = label(THREE, f.name, { align: 'right', height: 0.0042, color: k < 3 ? '#ffffff' : '#c9d4e8' });
      name.position.set(X0 - 0.003, y, z);
      g.add(name);
      const pct = label(THREE, `${Math.round(it.norm * 100)}%`, { align: 'left', height: 0.0036, color: '#8ef0d0', weight: 700 });
      pct.position.set(X0 + bar.userData.full + 0.0025, y, z + 0.001);
      pct.userData.bar = bar;
      g.add(pct);
      bar.userData.pct = pct;
    });
    const title = label(THREE, 'Feature Impact', { height: 0.0062, weight: 750, sub: 'How much worse the model gets when each feature is shuffled', align: 'left' });
    title.position.set(-0.085, top + 0.013, Z0);
    g.add(title);
    this.t = 0;
  }

  update(dt, swayDt = dt) {
    this.t += dt;
    this.bars.forEach((b, k) => {
      const p = Math.min(1, Math.max(0, (this.t - 0.08 * k) / 0.7));
      const e = 1 - Math.pow(1 - p, 3);
      b.scale.x = Math.max(0.0001, b.userData.full * e);
      b.userData.pct.material.opacity = e;
      b.userData.pct.position.x = X0 + b.scale.x + 0.0025;
    });
  }

  setHovered(obj) {
    for (const b of this.bars) b.material.emissiveIntensity = b === obj ? 0.9 : 0.35;
  }

  dispose() { disposeTree(this.group); }
}

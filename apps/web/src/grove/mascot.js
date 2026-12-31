// @ts-nocheck: this is drawing code around three.js, checked by eye and by check:ui.
// The coconut ninja, rebuilt in 3D from the group's mascot art. About 1.75 m tall, faces +z.
import * as THREE from 'three';
import { canvas } from './world.js';

const M = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...o });
export const cloudPath = (x, cx, cy, s) => {
  x.beginPath();
  x.moveTo(cx - 1.0 * s, cy + 0.55 * s);
  x.bezierCurveTo(
    cx - 1.55 * s,
    cy + 0.5 * s,
    cx - 1.5 * s,
    cy - 0.25 * s,
    cx - 0.92 * s,
    cy - 0.2 * s,
  );
  x.bezierCurveTo(
    cx - 0.95 * s,
    cy - 0.62 * s,
    cx - 0.5 * s,
    cy - 0.66 * s,
    cx - 0.38 * s,
    cy - 0.42 * s,
  );
  x.bezierCurveTo(
    cx - 0.2 * s,
    cy - 1.05 * s,
    cx + 0.62 * s,
    cy - 0.95 * s,
    cx + 0.6 * s,
    cy - 0.28 * s,
  );
  x.bezierCurveTo(
    cx + 1.35 * s,
    cy - 0.42 * s,
    cx + 1.5 * s,
    cy + 0.5 * s,
    cx + 0.95 * s,
    cy + 0.55 * s,
  );
  x.closePath();
};

export function huskTex() {
  const mk = (bump) =>
    canvas(1024, 512, (x, w, h) => {
      x.fillStyle = bump ? '#777' : '#8a5428';
      x.fillRect(0, 0, w, h);
      for (let i = 0; i < 1500; i++) {
        const X = Math.random() * w,
          Y = Math.random() * h * 1.1 - 30,
          L = 40 + Math.random() * 190,
          r = Math.random();
        x.strokeStyle = bump
          ? r > 0.5
            ? 'rgba(255,255,255,.35)'
            : 'rgba(0,0,0,.4)'
          : r > 0.62
            ? 'rgba(181,122,64,.5)'
            : r > 0.3
              ? 'rgba(92,52,22,.45)'
              : 'rgba(58,32,14,.5)';
        x.lineWidth = 1 + Math.random() * 3;
        x.beginPath();
        x.moveTo(X, Y);
        x.quadraticCurveTo(
          X + (Math.random() - 0.5) * 14,
          Y + L / 2,
          X + (Math.random() - 0.5) * 8,
          Y + L,
        );
        x.stroke();
      }
    });
  const a = mk(false),
    b = mk(true);
  b.colorSpace = THREE.NoColorSpace;
  a.wrapS = b.wrapS = THREE.RepeatWrapping;
  return [a, b];
}
function faceTex(open) {
  return canvas(1024, 768, (x, w, h) => {
    x.lineCap = 'round';
    for (const s of [-1, 1]) {
      const cx = w / 2 + s * 232,
        cy = 320;
      if (!open) {
        x.strokeStyle = '#17122a';
        x.lineWidth = 20;
        x.beginPath();
        x.arc(cx, cy - 30, 100, 0.25 * Math.PI, 0.75 * Math.PI);
        x.stroke();
        continue;
      }
      const el = (rx, ry, f, dx = 0, dy = 0) => {
        x.fillStyle = f;
        x.beginPath();
        x.ellipse(cx + dx, cy + dy, rx, ry, 0, 0, 7);
        x.fill();
      };
      el(136, 150, '#17122a');
      el(124, 138, '#ffffff');
      el(94, 110, '#17122a', -s * 6, 6);
      x.save();
      x.beginPath();
      x.ellipse(cx - s * 6, cy + 6, 86, 102, 0, 0, 7);
      x.clip();
      const g = x.createLinearGradient(0, cy - 90, 0, cy + 110);
      g.addColorStop(0.3, '#17122a');
      g.addColorStop(0.62, '#3d2470');
      g.addColorStop(1, '#8b62cf');
      x.fillStyle = g;
      x.fillRect(cx - 130, cy - 130, 260, 270);
      el(46, 56, '#120d22', -s * 6, 8);
      x.restore();
      el(31, 34, '#fff', 34, -44);
      el(13, 14, 'rgba(255,255,255,.85)', -40, 52);
    }
    x.strokeStyle = '#17122a';
    x.lineWidth = 17;
    x.beginPath();
    x.moveTo(w / 2 - 74, 500);
    x.bezierCurveTo(w / 2 - 66, 572, w / 2 + 66, 572, w / 2 + 74, 500);
    x.stroke();
  });
}
const leafBlade = (len, wid) => {
  const g = new THREE.PlaneGeometry(1, 1, 4, 10),
    p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) * 2,
      s = p.getY(i) + 0.5,
      a = 1.35 - 1.7 * s,
      w = wid * Math.pow(Math.sin(Math.PI * Math.min(1, 0.16 + s * 0.84)), 0.8);
    let x = 0,
      y = 0;
    for (let k = 0; k < 12; k++) {
      const t = ((k + 0.5) / 12) * s,
        b = 1.4 - 1.75 * t;
      x += (Math.cos(b) * len * s) / 12;
      y += (Math.sin(b) * len * s) / 12;
    }
    p.setXYZ(i, x, y - Math.abs(u) * w * 0.35, u * w);
  }
  g.computeVertexNormals();
  return g;
};

export function buildMascot() {
  const root = new THREE.Group(),
    body = new THREE.Group(),
    head = new THREE.Group();
  root.add(body);
  body.add(head);
  const cloth = M('#343b50', { roughness: 0.88 }),
    cloth2 = M('#242a3a', { roughness: 0.9 }),
    skin = M('#8a5428', { roughness: 0.85 }),
    purple = M('#56309c', { roughness: 0.75, side: THREE.DoubleSide }),
    grey = M('#6d6d6c', { roughness: 0.85 }),
    boot = M('#20232f', { roughness: 0.7 }),
    leaf = M('#4d9a2a', { side: THREE.DoubleSide, roughness: 0.55 });
  leaf.emissive = new THREE.Color('#1f4a0c');
  leaf.emissiveIntensity = 0.35;
  const add = (p, g, m, x = 0, y = 0, z = 0) => {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    o.castShadow = o.receiveShadow = true;
    p.add(o);
    return o;
  };
  const [ht, hb] = huskTex(),
    R = 0.43;
  // head
  head.position.y = 0.83;
  const skull = new THREE.Group();
  skull.position.y = 0.34;
  head.add(skull);
  add(
    skull,
    new THREE.SphereGeometry(R, 64, 48),
    new THREE.MeshStandardMaterial({ map: ht, bumpMap: hb, bumpScale: 3, roughness: 0.88 }),
  ).scale.set(1.04, 0.97, 1);
  const band = add(
    skull,
    new THREE.SphereGeometry(R * 1.035, 64, 10, 0, 6.2832, 1.0, 0.36),
    new THREE.MeshStandardMaterial({ color: '#2b3145', roughness: 0.9, side: THREE.DoubleSide }),
  );
  band.scale.set(1.04, 0.97, 1);
  for (const y of [1.0, 1.36]) {
    const t = add(skull, new THREE.TorusGeometry(Math.sin(y) * R * 1.035, 0.011, 8, 64), cloth2);
    t.rotation.x = Math.PI / 2;
    t.position.y = Math.cos(y) * R * 1.035 * 0.97;
    t.scale.set(1.04, 1, 1);
  }
  const plateT = canvas(1024, 512, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#f1f1f6');
    g.addColorStop(0.45, '#c2c3cf');
    g.addColorStop(0.55, '#dfe0e8');
    g.addColorStop(1, '#a5a6b5');
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
    x.strokeStyle = '#5c5d6c';
    x.lineWidth = 16;
    x.strokeRect(8, 8, w - 16, h - 16);
    for (const X of [105, w - 105])
      for (const Y of [130, h - 130]) {
        x.fillStyle = '#565766';
        x.beginPath();
        x.arc(X, Y, 36, 0, 7);
        x.fill();
        x.fillStyle = '#a9aab8';
        x.beginPath();
        x.arc(X - 9, Y - 9, 15, 0, 7);
        x.fill();
      }
    cloudPath(x, w / 2, h / 2 + 35, 152);
    x.lineWidth = 30;
    x.lineJoin = 'round';
    x.strokeStyle = '#ff9900';
    x.stroke();
  });
  const plate = add(
    skull,
    new THREE.SphereGeometry(R * 1.065, 32, 10, Math.PI / 2 - 0.5, 1.0, 0.985, 0.39),
    new THREE.MeshStandardMaterial({
      map: plateT,
      metalness: 0.35,
      roughness: 0.34,
      side: THREE.DoubleSide,
    }),
  );
  plate.scale.set(1.04, 0.97, 1);
  const fo = faceTex(true),
    fc = faceTex(false),
    face = add(
      skull,
      new THREE.SphereGeometry(R * 1.014, 48, 32, Math.PI / 2 - 0.82, 1.64, 1.33, 1.08),
      new THREE.MeshStandardMaterial({
        map: fo,
        transparent: true,
        roughness: 0.28,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    );
  face.scale.set(1.04, 0.97, 1);
  face.castShadow = false;
  face.material.emissive = new THREE.Color('#fff');
  face.material.emissiveMap = fo;
  face.material.emissiveIntensity = 0.22;
  const tuft = new THREE.Group();
  tuft.position.y = R * 0.93;
  skull.add(tuft);
  const lv = [];
  for (let i = 0; i < 6; i++) {
    const l = add(tuft, leafBlade(i % 2 ? 0.3 : 0.25, 0.058), leaf);
    l.rotation.y = (i / 6) * 6.283 + 0.3;
    lv.push(l);
  }
  // knot and tails
  const tails = [];
  add(skull, new THREE.SphereGeometry(0.055, 16, 12), cloth, 0, 0.165, -R * 0.98);
  for (const s of [-1, 1]) {
    const g = new THREE.PlaneGeometry(0.085, 0.46, 2, 10);
    g.translate(0, -0.23, 0);
    const m = add(
      skull,
      g,
      new THREE.MeshStandardMaterial({ color: '#2b3145', side: THREE.DoubleSide, roughness: 0.9 }),
      s * 0.035,
      0.165,
      -R - 0.015,
    );
    m.userData = { base: g.attributes.position.array.slice(), s };
    tails.push(m);
  }
  // body
  add(
    body,
    new THREE.LatheGeometry(
      [
        [0, 0.36],
        [0.17, 0.36],
        [0.205, 0.4],
        [0.215, 0.5],
        [0.2, 0.64],
        [0.165, 0.78],
        [0.1, 0.85],
        [0, 0.86],
      ].map((p) => new THREE.Vector2(...p)),
      40,
    ),
    cloth,
  ).scale.z = 0.84;
  const hem = add(body, new THREE.TorusGeometry(0.206, 0.02, 10, 40), cloth2, 0, 0.4, 0);
  hem.rotation.x = Math.PI / 2;
  hem.scale.y = 0.84;
  const sash = add(body, new THREE.TorusGeometry(0.232, 0.03, 8, 56), grey, 0, 0.6, 0);
  sash.rotation.set(Math.PI / 2, 0.64, 0);
  sash.scale.set(1.0, 0.86, 0.95);
  const sc = add(body, new THREE.TorusGeometry(0.155, 0.055, 12, 40), purple, 0, 0.8, 0);
  sc.rotation.x = Math.PI / 2 + 0.1;
  sc.scale.set(1.12, 1.0, 0.9);
  {
    const g = new THREE.BufferGeometry(),
      P = [],
      I = [],
      n = 12;
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= n; j++) {
        const v = i / n,
          u = ((j / n) * 2 - 1) * (1 - v * 0.96),
          a = u * 0.95,
          r = 0.205 + 0.02 * Math.sin(v * 3) + 0.008 * Math.cos(u * 14);
        P.push(Math.sin(a) * r * 1.08, 0.82 - v * 0.25, Math.cos(a) * r * 0.95 + 0.012);
        if (i < n && j < n) {
          const k = i * (n + 1) + j;
          I.push(k, k + n + 1, k + 1, k + 1, k + n + 1, k + n + 2);
        }
      }
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setIndex(I);
    g.computeVertexNormals();
    add(body, g, purple);
  }
  // limbs with two joints
  const arm = (s) => {
    const sh = new THREE.Group();
    sh.position.set(s * 0.17, 0.76, 0);
    body.add(sh);
    add(sh, new THREE.CapsuleGeometry(0.066, 0.15, 6, 16), cloth, 0, -0.1, 0);
    const el = new THREE.Group();
    el.position.y = -0.21;
    sh.add(el);
    add(el, new THREE.CapsuleGeometry(0.062, 0.1, 6, 16), cloth, 0, -0.06, 0);
    const cuff = add(el, new THREE.TorusGeometry(0.052, 0.018, 8, 20), cloth2, 0, -0.15, 0);
    cuff.rotation.x = Math.PI / 2;
    const hand = new THREE.Group();
    hand.position.y = -0.2;
    el.add(hand);
    add(hand, new THREE.SphereGeometry(0.066, 20, 16), skin).scale.set(1, 1, 0.72);
    for (let i = 0; i < 4; i++) {
      const f = add(
        hand,
        new THREE.CapsuleGeometry(0.02, 0.05, 4, 10),
        skin,
        (i - 1.5) * 0.034,
        -0.074 + Math.abs(i - 1.5) * 0.008,
        0,
      );
      f.rotation.z = (i - 1.5) * 0.17;
    }
    const th = add(
      hand,
      new THREE.CapsuleGeometry(0.021, 0.04, 4, 10),
      skin,
      -s * 0.068,
      -0.012,
      0.012,
    );
    th.rotation.z = -s * 0.95;
    return { sh, el, hand };
  };
  const leg = (s) => {
    const hp = new THREE.Group();
    hp.position.set(s * 0.1, 0.4, 0);
    body.add(hp);
    add(hp, new THREE.CapsuleGeometry(0.092, 0.06, 6, 18), cloth, 0, -0.06, 0);
    const kn = new THREE.Group();
    kn.position.y = -0.14;
    hp.add(kn);
    add(kn, new THREE.CapsuleGeometry(0.08, 0.05, 6, 18), cloth, 0, -0.04, 0);
    const c = add(kn, new THREE.CylinderGeometry(0.07, 0.074, 0.07, 20), grey, 0, -0.13, 0);
    const b = add(kn, new THREE.SphereGeometry(0.088, 20, 14), boot, 0, -0.2, 0.035);
    b.scale.set(0.95, 0.66, 1.35);
    const so = add(
      kn,
      new THREE.CylinderGeometry(0.088, 0.09, 0.022, 24),
      M('#4a4c58'),
      0,
      -0.248,
      0.035,
    );
    so.scale.set(0.95, 1, 1.33);
    return { hp, kn };
  };
  const A = [arm(-1), arm(1)],
    L = [leg(-1), leg(1)];
  // Pose arrays: aL aR = [shoulder x, shoulder z, elbow x, elbow z], lL lR = [hip x, hip z, knee]
  const Z = {
    aL: [0, -0.35, 0, 0],
    aR: [0, 0.35, 0, 0],
    lL: [0, 0, 0],
    lR: [0, 0, 0],
    tilt: [0, 0, 0],
    head: [0, 0, 0],
    y: 0,
  };
  const mk = (o) => ({ ...Z, ...o }),
    sin = Math.sin;
  const poses = {
    // His right hand is at -x, which is screen left when he faces us, as in the art
    wave: (t) =>
      mk({
        aL: [-0.12, -1.74, 0.1, -0.85 + 0.4 * sin(t * 6.5)],
        aR: [-0.1, 0.85, 0, -1.75],
        head: [0, 0, 0.07 * sin(t * 3.2)],
        y: 0.014 * sin(t * 3.2),
        tilt: [0, 0, 0.025 * sin(t * 3.2)],
      }),
    ready: () =>
      mk({
        aL: [-0.4, -0.5, -0.9, 0],
        aR: [0.5, 0.5, -0.7, 0],
        lL: [-0.55, 0, 0.7],
        lR: [0.35, 0, 0.55],
        y: -0.05,
        head: [-0.15, 0, 0],
      }),
    run: (t, k) => {
      const s = sin(k),
        c = Math.cos(k);
      return mk({
        aL: [1.15 + 0.12 * s, -0.22, -0.12, 0],
        aR: [1.15 - 0.12 * s, 0.22, -0.12, 0],
        lL: [-1.15 * s - 0.15, 0, 0.55 + 0.75 * Math.max(0, c)],
        lR: [1.15 * s - 0.15, 0, 0.55 + 0.75 * Math.max(0, -c)],
        tilt: [0.42, 0, 0.05 * s],
        head: [-0.4, 0, 0],
        y: 0.05 * Math.abs(c),
      });
    },
    tuck: () =>
      mk({
        aL: [-1.1, -0.3, -1.3, 0],
        aR: [-1.1, 0.3, -1.3, 0],
        lL: [-1.7, 0, 2.0],
        lR: [-1.7, 0, 2.0],
        head: [0.35, 0, 0],
      }),
    ride: (t) =>
      mk({
        aL: [-0.1, -1.35 + 0.12 * sin(t * 2.1), 0, -0.25],
        aR: [-0.1, 1.35 + 0.12 * sin(t * 2.1 + 1), 0, 0.25],
        lL: [-0.45, -0.28, 0.75],
        lR: [-0.35, 0.28, 0.75],
        y: -0.06 + 0.012 * sin(t * 2.6),
        tilt: [0.05, 0, 0.05 * sin(t * 1.7)],
        head: [-0.08, 0, -0.04 * sin(t * 1.7)],
      }),
    dive: (t) =>
      mk({
        aL: [-0.5, -1.9 + 0.1 * sin(t * 13), 0, -0.5],
        aR: [-0.5, 1.9 + 0.1 * sin(t * 13 + 1), 0, 0.5],
        lL: [0.35 + 0.1 * sin(t * 11), -0.35, 0.9],
        lR: [0.35 + 0.1 * sin(t * 11 + 2), 0.35, 0.9],
        head: [-0.35, 0, 0],
      }),
    slash: (t) =>
      mk({
        aL: [-1.9, -0.5, -0.1, 0],
        aR: [0.9, 1.0, 0, 0.2],
        lL: [-0.9, -0.2, 1.3],
        lR: [0.5, 0.3, 0.6],
        head: [-0.2, 0.3, 0],
        tilt: [0.2, -0.5, 0],
      }),
    sit: (t) =>
      mk({
        aL: [0.45, -0.5, 0, 0],
        aR: [0.45, 0.5, 0, 0],
        lL: [-1.5, -0.14, 0.75],
        lR: [-1.5, 0.14, 0.75],
        y: -0.27,
        tilt: [-0.14, 0, 0],
        head: [-0.18 + 0.02 * sin(t), 0.05 * sin(t * 0.6), 0.03 * sin(t * 0.8)],
      }),
    cheer: (t) =>
      mk({
        aL: [0, -2.45 + 0.1 * sin(t * 5), 0, -0.3],
        aR: [0, 2.45 + 0.1 * sin(t * 5 + 0.6), 0, 0.3],
        head: [-0.12, 0, 0.05 * sin(t * 2.5)],
        y: 0.03 * Math.abs(sin(t * 4)),
      }),
  };
  const mix = (a, b, k) => {
    const o = {};
    for (const n in a)
      o[n] = Array.isArray(a[n])
        ? a[n].map((v, i) => v + (b[n][i] - v) * k)
        : a[n] + (b[n] - a[n]) * k;
    return o;
  };
  function apply(p, t, wind = 0.25) {
    body.position.y = p.y;
    body.rotation.set(...p.tilt);
    head.rotation.set(...p.head);
    [p.aL, p.aR].forEach((a, i) => {
      A[i].sh.rotation.set(a[0], 0, a[1]);
      A[i].el.rotation.set(a[2], 0, a[3]);
    });
    [p.lL, p.lR].forEach((a, i) => {
      L[i].hp.rotation.set(a[0], 0, a[1]);
      L[i].kn.rotation.x = a[2];
    });
    const blink = t % 3.7 < 0.13;
    face.material.map = face.material.emissiveMap = blink ? fc : fo;
    lv.forEach((l, i) => {
      l.rotation.z = 0.07 * sin(t * 3 + i) - wind * 0.12;
    });
    tails.forEach((m) => {
      const { base, s } = m.userData,
        P = m.geometry.attributes.position;
      for (let i = 0; i < P.count; i++) {
        const l = -base[i * 3 + 1],
          f = l / 0.46;
        P.setXYZ(
          i,
          base[i * 3] + s * f * 0.1 + 0.035 * sin(t * 7 + f * 4 + s) * f * (0.3 + wind),
          -l * (1 - 0.8 * wind),
          -l * 0.95 * wind - 0.05 * f + 0.05 * sin(t * 9 + f * 5 + s * 2) * f * (0.2 + wind),
        );
      }
      P.needsUpdate = true;
      m.geometry.computeVertexNormals();
    });
  }
  return { root, poses, mix, apply };
}

// Ride cloud: a cluster of soft-shaded lobes in the mascot's cartoon style
export function buildRideCloud() {
  const g = new THREE.Group(),
    m = new THREE.MeshStandardMaterial({
      color: '#fffaf2',
      roughness: 1,
      emissive: '#b9a4ea',
      emissiveIntensity: 0.28,
    });
  [
    [0, 0, 0, 0.62],
    [0.6, -0.04, 0.06, 0.46],
    [-0.6, -0.03, -0.04, 0.48],
    [1.05, -0.1, 0, 0.3],
    [-1.06, -0.1, 0.05, 0.32],
    [0.3, -0.02, 0.42, 0.42],
    [-0.33, -0.04, 0.44, 0.4],
    [0.28, 0, -0.42, 0.42],
    [-0.3, 0, -0.42, 0.42],
    [0.8, -0.1, 0.36, 0.28],
    [-0.82, -0.1, -0.34, 0.3],
  ].forEach(([x, y, z, r]) => {
    const s = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 20), m);
    s.scale.y = 0.66;
    s.position.set(x, y, z);
    s.castShadow = s.receiveShadow = true;
    g.add(s);
  });
  return g;
}

// A coconut in two halves. Each half opens towards +z.
export function buildCoconut() {
  const g = new THREE.Group(),
    [t, b] = huskTex(),
    husk = new THREE.MeshStandardMaterial({ map: t, bumpMap: b, bumpScale: 3, roughness: 0.9 }),
    halves = [];
  for (const s of [1, -1]) {
    const h = new THREE.Group();
    g.add(h);
    halves.push(h);
    const inner = new THREE.Group();
    h.add(inner);
    inner.rotation.y = s > 0 ? 0 : Math.PI;
    const o = new THREE.Mesh(new THREE.SphereGeometry(1, 56, 28, 0, 6.2832, 0, Math.PI / 2), husk);
    o.rotation.x = -Math.PI / 2;
    inner.add(o); // dome towards -z
    const ring = (a, c, m, z) => {
      const r = new THREE.Mesh(new THREE.RingGeometry(a, c, 72), m);
      r.position.z = z;
      inner.add(r);
    };
    ring(0.9, 1, M('#6b3f1c'), 0.001);
    ring(0.865, 0.905, M('#38200f'), 0.003);
    ring(
      0.64,
      0.87,
      M('#fbf5e9', { roughness: 0.5, emissive: '#fbf5e9', emissiveIntensity: 0.35 }),
      0.004,
    );
    const bowl = new THREE.Mesh(
      new THREE.SphereGeometry(0.645, 48, 24, 0, 6.2832, 0, Math.PI / 2),
      M('#fbf5e9', {
        side: THREE.BackSide,
        roughness: 0.4,
        emissive: '#fbf5e9',
        emissiveIntensity: 0.3,
      }),
    );
    bowl.rotation.x = -Math.PI / 2;
    bowl.scale.y = 0.8;
    inner.add(bowl);
  }
  return { g, halves, husk };
}

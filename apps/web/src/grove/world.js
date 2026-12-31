// @ts-nocheck: this is drawing code around three.js, checked by eye and by check:ui.
// The grove: palms, ground, grass, sky, sea, clouds. Everything is generated, no model files.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const U = {
  time: { value: 0 },
  sunDir: { value: new THREE.Vector3(0, 1, 0) },
  sunCol: { value: new THREE.Color(1, 1, 1) },
  trans: { value: 1 },
  gust: { value: 1 },
};
let seed = 7;
export const rnd = (a = 1, b) => {
  seed = (seed * 16807) % 2147483647;
  const r = (seed - 1) / 2147483646;
  return b === undefined ? r * a : a + r * (b - a);
};
const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const pathX = (z) => 1.5 * Math.sin(z * 0.055) * Math.min(1, Math.abs(z - 8) / 22);
export const T0 = V(3.1, 0, -4); // the palm the ninja climbs
export const FIELD = V(0, 0, -270); // clearing where the palms spell the date
export const SHORE = V(0, 0, 470); // beach for the night and sunrise
const NOISE = `
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.03+17.1;a*=.5;}return s;}`;

function canvas(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
export { canvas };

/* ---------- palm fronds ---------- */
// Centre line of a frond: leaves the crown at `elev`, then bends down under its own weight.
function rachis(len, elev, droop, steps) {
  const pts = [],
    tan = [];
  let p = V(0, 0, 0);
  for (let i = 0; i <= steps; i++) {
    const s = i / steps,
      a = elev - droop * Math.pow(s, 1.25);
    const t = V(Math.cos(a), Math.sin(a), 0);
    pts.push(p.clone());
    tan.push(t);
    p = p.clone().addScaledVector(t, len / steps);
  }
  return { pts, tan };
}
function frondDetailed(len, elev, droop, hue, n = 40, wide = 1) {
  const { pts, tan } = rachis(len, elev, droop, n),
    P = [],
    N = [],
    C = [],
    W = [],
    I = [];
  const c0 = new THREE.Color().setHSL(0.27 + hue, 0.62, 0.115),
    c1 = new THREE.Color().setHSL(0.232 + hue, 0.7, 0.27),
    cs = new THREE.Color('#8a8a3c');
  const push = (p, nn, c, w) => {
    P.push(p.x, p.y, p.z);
    N.push(nn.x, nn.y, nn.z);
    C.push(c.r, c.g, c.b);
    W.push(w);
    return P.length / 3 - 1;
  };
  for (let i = 0; i < n; i++) {
    // stem
    const r0 = 0.05 * (1 - i / n) + 0.008,
      r1 = 0.05 * (1 - (i + 1) / n) + 0.008,
      up = V(-tan[i].y, tan[i].x, 0),
      w = (i / n) ** 2;
    const a = push(pts[i].clone().add(V(0, 0, r0)), up, cs, w),
      b = push(pts[i].clone().add(V(0, 0, -r0)), up, cs, w),
      k = push(pts[i + 1].clone().add(V(0, 0, r1)), up, cs, w),
      d = push(pts[i + 1].clone().add(V(0, 0, -r1)), up, cs, w);
    I.push(a, k, b, b, k, d);
  }
  for (let i = Math.floor(n * 0.13); i <= n; i++)
    for (const side of [-1, 1]) {
      const s = i / n,
        t = tan[i],
        up = V(-t.y, t.x, 0),
        L = len * 0.27 * Math.pow(Math.sin(Math.PI * (0.12 + 0.82 * s)), 0.75) * rnd(0.88, 1.1);
      const fwd = 0.45 + 0.75 * s,
        dir = V(0, 0, side)
          .addScaledVector(t, fwd)
          .addScaledVector(up, 0.22 - 0.1 * rnd())
          .normalize();
      const wd = t.clone().multiplyScalar((0.034 * wide * len) / 4),
        p0 = pts[i].clone();
      const p1 = p0.clone().addScaledVector(dir, L * 0.5),
        p2 = p0
          .clone()
          .addScaledVector(dir, L)
          .add(V(0, -L * rnd(0.3, 0.52), 0));
      const nn = V().crossVectors(dir, t).multiplyScalar(-side).normalize().multiplyScalar(-1);
      if (nn.dot(up) < 0) nn.negate();
      nn.addScaledVector(up, 0.3).normalize();
      const w = s * s,
        cm = c0.clone().lerp(c1, 0.25 + 0.55 * s + rnd(-0.12, 0.12)),
        ct = c1.clone().lerp(cs, rnd(0.35));
      const a = push(p0.clone().sub(wd), nn, cm, w),
        b = push(p0.clone().add(wd), nn, cm, w),
        c = push(p1.clone().sub(wd), nn, cm, w + 0.04),
        d = push(p1.clone().add(wd), nn, ct, w + 0.04),
        e = push(p2, nn, ct, w + 0.1);
      I.push(a, b, c, b, d, c, c, d, e);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setAttribute('sway', new THREE.Float32BufferAttribute(W, 1));
  g.setIndex(I);
  return g;
}
function frondCard(len, elev, droop, hue, seg) {
  const { pts, tan } = rachis(len, elev, droop, seg),
    P = [],
    N = [],
    C = [],
    W = [],
    T = [],
    I = [];
  const c = new THREE.Color().setHSL(0.25 + hue, 0.5, 0.74);
  for (let i = 0; i <= seg; i++) {
    const up = V(-tan[i].y, tan[i].x, 0),
      s = i / seg,
      hw = len * 0.19;
    [
      [-1, -0.28],
      [0, 0],
      [1, -0.28],
    ].forEach(([z, d]) => {
      P.push(pts[i].x, pts[i].y + d * hw, z * hw);
      const nn = up
        .clone()
        .add(V(0, 0.4, z * 0.5))
        .normalize();
      N.push(nn.x, nn.y, nn.z);
      C.push(c.r, c.g, c.b);
      W.push(s * s);
      T.push(s, z * 0.5 + 0.5);
    });
  }
  for (let i = 0; i < seg; i++)
    for (let k = 0; k < 2; k++) {
      const a = i * 3 + k;
      I.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setAttribute('sway', new THREE.Float32BufferAttribute(W, 1));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2));
  g.setIndex(I);
  return g;
}
export function crown(kind, count, len = 4.3) {
  const parts = [];
  for (let i = 0; i < count; i++) {
    const k = i / (count - 1),
      elev = THREE.MathUtils.lerp(1.35, -0.55, Math.pow(k, 0.85)) + rnd(-0.1, 0.1),
      L = len * rnd(0.88, 1.08) * (k < 0.12 ? 0.75 : 1),
      droop = THREE.MathUtils.lerp(1.0, 1.05, k) + rnd(-0.1, 0.25),
      hue = k > 0.9 ? -0.08 : rnd(-0.015, 0.015);
    const g =
      kind === 'near'
        ? frondDetailed(L, elev, droop, hue)
        : kind === 'lite'
          ? frondDetailed(L, elev, droop, hue, 17, 2.1)
          : frondCard(L, elev, droop, hue, kind === 'mid' ? 5 : 3);
    g.rotateX(rnd(-0.35, 0.35));
    g.rotateY(i * 2.39996 + rnd(-0.15, 0.15));
    parts.push(g);
  }
  return mergeGeometries(parts);
}
const frondTex = () => {
  const t = canvas(1024, 512, (x, w, h) => {
    x.fillStyle = '#5c7a2c';
    x.globalAlpha = 0.004;
    x.fillRect(0, 0, w, h);
    x.globalAlpha = 1;
    x.lineCap = 'round';
    for (let i = 0; i < 50; i++)
      for (const s of [-1, 1]) {
        const u = 0.1 + (0.9 * i) / 50,
          L = h * 0.49 * Math.pow(Math.sin(Math.PI * (0.12 + 0.82 * u)), 0.75),
          x0 = u * w * 0.93,
          l = 40 + ((i * 37) % 26);
        x.fillStyle = `hsl(${76 + ((i * 13) % 14)} 45% ${l + 10}%)`;
        x.beginPath();
        x.moveTo(x0 - 5, h / 2);
        x.lineTo(x0 + 5, h / 2);
        x.lineTo(x0 + L * 0.32 + 5, h / 2 + s * L * 0.6);
        x.lineTo(x0 + L * 0.5, h / 2 + s * L);
        x.lineTo(x0 + L * 0.32 - 6, h / 2 + s * L * 0.55);
        x.fill();
      }
    x.fillStyle = '#b3a860';
    x.fillRect(0, h / 2 - 4, w * 0.95, 8);
  });
  return t;
};

function foliage(opts, swayAmp = 0.32) {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.62,
    metalness: 0,
    ...opts,
  });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, {
      uT: U.time,
      uSun: U.sunDir,
      uSunC: U.sunCol,
      uTr: U.trans,
      uGust: U.gust,
    });
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float sway;uniform float uT,uGust;varying vec3 vWN;varying vec3 vWP;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
        vec2 ph=instanceMatrix[3].xz; mat3 swM=mat3(instanceMatrix);
        #else
        vec2 ph=modelMatrix[3].xz; mat3 swM=mat3(modelMatrix);
        #endif
        float w1=sin(uT*1.1+ph.x*.21+ph.y*.17+position.x*.35), w2=sin(uT*2.3+ph.x+position.z*1.1);
        transformed+=vec3(w1*.8+w2*.2,w2*.35-abs(w1)*.2,w1*.35)*sway*uGust*${swayAmp.toFixed(2)};
        vWN=normalize(swM*objectNormal); vWP=swM*transformed;`,
      );
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform vec3 uSun,uSunC;uniform float uTr;varying vec3 vWN;varying vec3 vWP;',
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        { vec3 nv=normalize(vNormal); normal=dot(nv,normalize(vViewPosition))<0.?-nv:nv; nonPerturbedNormal=normal; }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        { vec3 V0=normalize((vec4(vViewPosition,0.)*viewMatrix).xyz); vec3 n0=normalize(vWN)*sign(dot(normalize(vWN),V0)+1e-4);
          float back=max(0.,-dot(n0,uSun)); float through=pow(max(0.,dot(-V0,uSun)),5.);
          totalEmissiveRadiance+=diffuseColor.rgb*vec3(.95,1.15,.4)*uSunC*uTr*(back*.5+through*.75); }`,
      );
  };
  return m;
}

/* ---------- trunks ---------- */
export const TH = 17; // trunk height at scale 1
export const bend = (v, y) => {
  const s = y / TH;
  return [v[0] * s * s * TH + v[2] * Math.sin(s * 3.1), v[1] * s * s * TH];
};
const BENDS = [
  [0.12, 0.03, 0.25],
  [-0.09, 0.08, -0.3],
  [0.02, -0.11, 0.35],
  [0, 0, 0],
];
function trunkGeo(v, rs, hs) {
  const g = new THREE.CylinderGeometry(1, 1, TH, rs, hs, true);
  g.translate(0, TH / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i),
      s = y / TH,
      r = 0.165 + 0.06 * (1 - s) + 0.2 * Math.exp(-y * 1.6) + (s > 0.97 ? 0.05 : 0),
      [bx, bz] = bend(v, y);
    p.setXYZ(i, p.getX(i) * r + bx, y, p.getZ(i) * r + bz);
  }
  g.computeVertexNormals();
  return g;
}
function trunkTex() {
  const draw = (bump) => (x, w, h) => {
    x.fillStyle = bump ? '#888' : '#8f8069';
    x.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      const g = Math.random();
      x.fillStyle = bump
        ? `rgba(${g > 0.5 ? 255 : 0},${g > 0.5 ? 255 : 0},${g > 0.5 ? 255 : 0},.12)`
        : ['rgba(60,46,32,.25)', 'rgba(190,178,150,.28)', 'rgba(110,120,80,.22)'][i % 3];
      x.fillRect(
        Math.random() * w,
        Math.random() * h,
        2 + Math.random() * 5,
        8 + Math.random() * 34,
      );
    }
    for (let y = 0; y < h; y += h / 9) {
      let d = Math.random() * 6;
      x.beginPath();
      x.moveTo(0, y);
      for (let k = 0; k <= w; k += 16) x.lineTo(k, y + Math.sin((k / w) * 6.283) * 7 + d);
      x.lineWidth = 9;
      x.strokeStyle = bump ? '#111' : 'rgba(48,36,24,.75)';
      x.stroke();
      x.translate(0, 9);
      x.lineWidth = 6;
      x.strokeStyle = bump ? '#fff' : 'rgba(205,194,168,.45)';
      x.stroke();
      x.translate(0, -9);
    }
  };
  const a = canvas(256, 512, draw(false)),
    b = canvas(256, 512, draw(true));
  b.colorSpace = THREE.NoColorSpace;
  for (const t of [a, b]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1, 7);
  }
  return [a, b];
}
function nutsGeo() {
  const parts = [];
  for (let i = 0; i < 11; i++) {
    const g = new THREE.SphereGeometry(0.19, 10, 8);
    g.scale(1, 1.2, 1);
    const a = i * 2.4,
      r = 0.34 + 0.12 * (i % 3);
    g.translate(Math.cos(a) * r, -0.32 - 0.16 * (i % 4), Math.sin(a) * r);
    const c = new THREE.Color(['#5d8a2a', '#7c9a34', '#a5752c'][i % 3]),
      n = g.attributes.position.count,
      arr = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) c.toArray(arr, k * 3);
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    parts.push(g);
  }
  return mergeGeometries(parts);
}

/* ---------- world ---------- */
const FONT = {
  J: ['..111', '...1.', '...1.', '...1.', '...1.', '1..1.', '.11..'],
  A: ['.111.', '1...1', '1...1', '11111', '1...1', '1...1', '1...1'],
  N: ['1...1', '11..1', '11..1', '1.1.1', '1..11', '1..11', '1...1'],
  2: ['.111.', '1...1', '....1', '...1.', '..1..', '.1...', '11111'],
  ' ': ['..', '..', '..', '..', '..', '..', '..'],
};
function dateTrees() {
  const out = [],
    S = 5.3;
  let cx = 0;
  const cells = [];
  for (const ch of 'JAN 22') {
    const g = FONT[ch],
      w = g[0].length;
    for (let r = 0; r < 7; r++)
      for (let c = 0; c < w; c++)
        if (g[r][c] === '1') {
          cells.push([cx + c, r]);
          for (const [dc, dr] of [
            [1, 0],
            [0, 1],
            [1, 1],
            [-1, 1],
          ])
            if (g[r + dr]?.[c + dc] === '1') {
              if (dc && dr && (g[r][c + dc] === '1' || g[r + dr][c] === '1')) continue;
              cells.push([cx + c + dc / 2, r + dr / 2]);
            }
        }
    cx += w + 1;
  }
  const W = cx - 2;
  for (const [c, r] of cells) out.push([FIELD.x + (c - W / 2) * S, FIELD.z + (r - 3) * S * 1.12]);
  return out;
}

export function buildWorld(scene, q) {
  const near = [],
    mid = [],
    far = [],
    date = dateTrees();
  // Rows on both sides of the path, like the reference photo
  for (let z = 15; z > -78; z -= 5.4)
    for (const s of [-1, 1])
      for (let k = 0; k < 5; k++) {
        const x = pathX(z) + s * (3.4 + k * 5.6 + rnd(-1, 1.4)),
          zz = z + rnd(-2, 2) + k * 0.8;
        if (Math.hypot(x - T0.x, zz - T0.z) < 9.5) continue;
        if (zz > -7 && Math.abs(x) < 5.4 + (13.6 - zz) * 0.3) continue;
        (zz > -36 && k < 3 ? near : mid).push([x, zz, rnd(0.86, 1.2), rnd(6.28), s < 0 ? 0 : 1]);
      }
  const inHero = (x, z) => Math.abs(x) < 31 && z > -82 && z < 18;
  for (let x = -430; x < 430; x += 7.6)
    for (let z = 80; z > -690; z -= 7.6) {
      const X = x + rnd(-2.8, 2.8),
        Z = z + rnd(-2.8, 2.8),
        sup =
          Math.pow(Math.abs((X - FIELD.x) / 101), 4) + Math.pow(Math.abs((Z - FIELD.z) / 37), 4);
      if (inHero(X, Z) || sup < 1 || (Z > 16 && Math.abs(X) < 4.5)) continue;
      const dc = Math.max(Math.abs(X) - 125, 0) + Math.max(Math.abs(Z - FIELD.z) - 88, 0),
        dh = Math.hypot(X, Z + 10);
      if (dc === 0 || dh < 75) mid.push([X, Z, rnd(0.8, 1.22), rnd(6.28), (rnd() * 3) | 0]);
      else if (rnd() < (Z < -480 || Math.abs(X) > 260 ? 0.72 : 0.92))
        far.push([X, Z, rnd(0.9, 1.3), rnd(6.28), (rnd() * 3) | 0]);
    }
  // Beach palms, leaning to the sea
  const beach = [
    [-13, -4, 1.0],
    [-17, 3, 0.85],
    [-22, -2, 1.1],
    [15.5, 1, 1.05],
    [19, -5, 0.9],
    [25, 3, 1.1],
    [-30, 4, 1],
    [33, -2, 0.95],
    [-9.5, -13, 0.9],
  ].map(([x, z, s]) => [SHORE.x + x, SHORE.z + z, s, x < 0 ? -0.2 : 3.0, x < 0 ? 0 : 1]);

  const [tm, tb] = trunkTex(),
    trunkMat = new THREE.MeshStandardMaterial({
      map: tm,
      bumpMap: tb,
      bumpScale: 2.2,
      roughness: 0.93,
    });
  const leafNear = foliage({}),
    leafCard = foliage({ map: frondTex(), alphaTest: 0.32 }),
    nutMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 });
  const nearCrowns = [0, 1, 2].map(() => crown('near', q.near)),
    midCrowns = [0, 1, 2].map(() => crown('lite', 19)),
    farCrowns = [0, 1].map(() => crown('far', 15, 4.9)),
    nuts = nutsGeo();
  const O = new THREE.Object3D(),
    col = new THREE.Color(),
    group = {};
  const plant = (name, list, crowns, tg, tint, withNuts, mat, shadow = true) => {
    const G = new THREE.Group();
    group[name] = G;
    scene.add(G);
    for (let v = 0; v < 3; v++) {
      const L = list.filter((t) => t[4] === v);
      if (!L.length) continue;
      const T = new THREE.InstancedMesh(tg[v], trunkMat, L.length),
        C = new THREE.InstancedMesh(crowns[v % crowns.length], mat, L.length),
        K = withNuts && new THREE.InstancedMesh(nuts, nutMat, L.length),
        [bx, bz] = bend(BENDS[v], TH);
      L.forEach(([x, z, s, r], i) => {
        O.position.set(x, -0.05, z);
        O.rotation.set(0, r, 0);
        O.scale.setScalar(s);
        O.updateMatrix();
        T.setMatrixAt(i, O.matrix);
        col.setScalar(rnd(0.8, 1.1));
        T.setColorAt(i, col);
        const M = O.matrix.clone().multiply(new THREE.Matrix4().makeTranslation(bx, TH, bz));
        C.setMatrixAt(i, M);
        if (K) K.setMatrixAt(i, M);
        tint(col, x, z);
        C.setColorAt(i, col);
      });
      for (const m of [T, C, K])
        if (m) {
          m.castShadow = shadow;
          m.receiveShadow = shadow;
          m.computeBoundingSphere();
          G.add(m);
        }
    }
  };
  const tN = BENDS.slice(0, 3).map((b) => trunkGeo(b, 14, 26)),
    tM = BENDS.slice(0, 3).map((b) => trunkGeo(b, 6, 7)),
    tF = BENDS.slice(0, 3).map((b) => trunkGeo(b, 4, 2));
  const tint = (c) => {
    const k = rnd(0.78, 1.12);
    c.setRGB(k * rnd(0.9, 1.1), k, k * 0.9);
  };
  plant('near', near, nearCrowns, tN, tint, true, leafNear);
  plant(
    'mid',
    mid.filter((t) => t[1] > -95),
    midCrowns,
    tM,
    tint,
    false,
    leafNear,
  );
  plant(
    'midField',
    mid.filter((t) => t[1] <= -95),
    farCrowns,
    tF,
    (c) => {
      const k = rnd(0.5, 0.85);
      c.setRGB(k * 0.75, k, k * 0.85);
    },
    false,
    leafCard,
  );
  plant(
    'far',
    far,
    farCrowns,
    tF,
    (c) => {
      const k = rnd(0.55, 0.95);
      c.setRGB(k * 0.85, k, k * 0.9);
    },
    false,
    leafCard,
    false,
  );
  plant(
    'date',
    date.map(([x, z]) => [
      x + rnd(-0.25, 0.25),
      z + rnd(-0.25, 0.25),
      rnd(0.86, 0.98),
      rnd(6.28),
      2,
    ]),
    midCrowns,
    [tF[0], tF[1], trunkGeo(BENDS[3], 5, 2)],
    (c) => {
      const k = rnd(0.72, 1.02);
      c.setRGB(k * 0.92, k * 1.06, k * 0.8);
    },
    false,
    leafNear,
  );
  plant('beach', beach, nearCrowns, tN, (c) => c.setScalar(0.8), true, leafNear);
  // date palms stand straight, so undo the bend offset
  group.date.children.forEach((m) => {
    if (m.geometry !== undefined && midCrowns.includes(m.geometry)) {
      const [bx, bz] = bend(BENDS[2], TH),
        t = new THREE.Matrix4().makeTranslation(-bx, 0, -bz),
        a = new THREE.Matrix4();
      for (let i = 0; i < m.count; i++) {
        m.getMatrixAt(i, a);
        m.setMatrixAt(i, a.multiply(t));
      }
    }
  });
  // The climbing palm
  {
    const G = new THREE.Group(),
      s = 1.12,
      t = new THREE.Mesh(trunkGeo(BENDS[3], 26, 60), trunkMat),
      c = new THREE.Mesh(crown('near', 26, 4.6), leafNear),
      n = new THREE.Mesh(nuts, nutMat);
    c.position.y = n.position.y = TH;
    G.add(t, c, n);
    G.position.copy(T0);
    G.scale.setScalar(s);
    G.traverse((o) => (o.castShadow = o.receiveShadow = true));
    scene.add(G);
    group.hero = G;
  }
  // Young palms growing at ground level
  {
    const L = [];
    for (let i = 0; i < 46; i++) {
      const s = i % 2 ? 1 : -1,
        z = rnd(11, -62),
        x = pathX(z) + s * rnd(4.6, 17);
      if (Math.hypot(x - T0.x, z - T0.z) < 6.6) continue;
      L.push([x, z, rnd(0.28, 0.62)]);
    }
    L.push([-7.4, 8.4, 0.62], [7.6, 8.8, 0.6], [-5.7, 2.5, 0.42]);
    const m = new THREE.InstancedMesh(crown('near', 11, 4.4), leafNear, L.length);
    L.forEach(([x, z, s], i) => {
      O.position.set(x, 0.05, z);
      O.rotation.set(0, rnd(6.28), 0);
      O.scale.setScalar(s);
      O.updateMatrix();
      m.setMatrixAt(i, O.matrix);
      tint(col);
      m.setColorAt(i, col);
    });
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    scene.add(m);
    group.young = m;
  }

  /* ground */
  const gmat = new THREE.MeshStandardMaterial({ roughness: 0.96 });
  gmat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vG;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvG=(modelMatrix*vec4(position,1.)).xz;',
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vG;' + NOISE)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
      { vec2 p=vG; float n=fbm(p*.35), f=fbm(p*2.6+9.), g=vn(p*14.);
        vec3 c=mix(vec3(.06,.13,.022),vec3(.17,.29,.05),smoothstep(.25,.75,n)); c=mix(c,vec3(.22,.30,.07),smoothstep(.5,.85,f)*.6); c*=.75+.5*g;
        if(p.y>-90.&&p.y<30.){ float px=1.5*sin(p.y*.055)*min(1.,abs(p.y-8.)/22.); float d=abs(abs(p.x-px)-.72)+ (f-.45)*.42+(g-.5)*.1; float r=1.-smoothstep(.26,.5,d);
          vec3 dirt=mix(vec3(.23,.165,.105),vec3(.42,.33,.22),f)*(.8+.4*g); c=mix(c,dirt,r); }
        vec2 e=(p-vec2(${FIELD.x.toFixed(1)},${FIELD.z.toFixed(1)}))/vec2(103.,39.); float sup=pow(abs(e.x),4.)+pow(abs(e.y),4.); float cl=1.-smoothstep(.8,1.25,sup+(n-.5)*.5);
        float rows=.5+.5*sin((p.x*.25+p.y)*2.4); vec3 straw=mix(vec3(.62,.53,.27),vec3(.80,.72,.44),n)*(.9+.14*rows)*(.9+.2*f); c=mix(c,straw,cl);
        float canopy=smoothstep(-640.,-720.,p.y)+smoothstep(400.,470.,abs(p.x)); c=mix(c,vec3(.05,.10,.03)*(.5+1.2*vn(p*.16)),clamp(canopy,0.,1.));
        float sand=smoothstep(${(SHORE.z - 9).toFixed(1)},${(SHORE.z + 5).toFixed(1)},p.y+(n-.5)*9.); c=mix(c,mix(vec3(.50,.40,.27),vec3(.66,.55,.39),f)*(.9+.2*g),sand);
        c*=mix(1.,.62,smoothstep(${(SHORE.z + 9).toFixed(1)},${(SHORE.z + 15).toFixed(1)},p.y));
        diffuseColor.rgb=c; }`,
      );
  };
  const gg = new THREE.PlaneGeometry(3200, 2300, 1, 1);
  gg.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(gg, gmat);
  ground.position.z = SHORE.z + 30 - 1150;
  ground.receiveShadow = true;
  scene.add(ground);

  /* grass tufts */
  {
    const P = [],
      N = [],
      C = [],
      W = [],
      I = [];
    for (let b = 0; b < 7; b++) {
      const a = rnd(6.28),
        r = rnd(0.13),
        h = rnd(0.13, 0.3),
        l = rnd(0.05, 0.17),
        w = 0.011,
        dx = Math.cos(a),
        dz = Math.sin(a),
        k = P.length / 3;
      P.push(
        dx * r - dz * w,
        0,
        dz * r + dx * w,
        dx * r + dz * w,
        0,
        dz * r - dx * w,
        dx * (r + l * 0.4) - dz * w * 0.7,
        h * 0.6,
        dz * (r + l * 0.4) + dx * w * 0.7,
        dx * (r + l * 0.4) + dz * w * 0.7,
        h * 0.6,
        dz * (r + l * 0.4) - dx * w * 0.7,
        dx * (r + l),
        h,
        dz * (r + l),
      );
      for (let i = 0; i < 5; i++) {
        N.push(dx * 0.3, 1, dz * 0.3);
        W.push([0, 0, 0.1, 0.1, 0.25][i]);
        const t = [0, 0, 0.6, 0.6, 1][i];
        C.push(0.05 + 0.16 * t, 0.12 + 0.24 * t, 0.02 + 0.04 * t);
      }
      I.push(k, k + 1, k + 2, k + 1, k + 3, k + 2, k + 2, k + 3, k + 4);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    g.setAttribute('sway', new THREE.Float32BufferAttribute(W, 1));
    g.setIndex(I);
    const gm = foliage({}, 0.5);
    const field = (name, n, f) => {
      const m = new THREE.InstancedMesh(g, gm, n);
      for (let i = 0; i < n; i++) {
        const [x, z, s] = f();
        O.position.set(x, 0, z);
        O.rotation.set(0, rnd(6.28), 0);
        O.scale.set(s, s * rnd(0.7, 1.3), s);
        O.updateMatrix();
        m.setMatrixAt(i, O.matrix);
        const k = rnd(0.7, 1.2);
        col.setRGB(k * rnd(0.9, 1.25), k, k * 0.8);
        m.setColorAt(i, col);
      }
      m.receiveShadow = true;
      m.frustumCulled = false;
      scene.add(m);
      group[name] = m;
    };
    field('grass', q.grass, () => {
      for (;;) {
        const z = 13.5 - 48 * Math.pow(rnd(), 1.7),
          x = pathX(z) + rnd(-1, 1) * (5 + (14 - z) * 0.55),
          d = Math.abs(Math.abs(x - pathX(z)) - 0.72);
        if (d < 0.34 && rnd() < 0.95) continue;
        return [x, z, rnd(0.7, 1.35) * (Math.abs(x - pathX(z)) < 0.5 ? 0.6 : 1)];
      }
    });
    field('shoreGrass', (q.grass * 0.28) | 0, () => {
      const z = SHORE.z - 14 + 13 * Math.pow(rnd(), 0.8),
        x = rnd(-24, 24);
      return [x, z, rnd(0.8, 1.7)];
    });
  }

  /* mountain line behind the grove */
  {
    const layers = [
      [-1120, 300, 560, '#8574cf'],
      [-1000, 95, 900, '#7d8bb8'],
    ];
    group.mount = new THREE.Group();
    scene.add(group.mount);
    layers.forEach(([z, H, , c], li) => {
      const g = new THREE.PlaneGeometry(3000, 1, 260, 14),
        p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i),
          k = p.getY(i) + 0.5,
          a = x + 90,
          n =
            Math.sin(x * 0.011 + li * 2) * 14 +
            Math.sin(x * 0.031 + li) * 8 +
            Math.sin(x * 0.083) * 3.5,
          peak = li
            ? 0
            : H *
              (Math.exp(-(a * a) / (2 * 185 * 185)) +
                0.5 * Math.exp(-((a - 330) ** 2) / (2 * 130 * 130)) -
                0.08 * Math.exp(-(a * a) / 1200));
        p.setXYZ(
          i,
          x,
          (40 + (li ? H * (0.6 + 0.25 * Math.sin(x * 0.004)) : peak) + n) * k,
          (1 - k) * 260 + Math.sin(x * 0.05 + k * 9) * 22 * (1 - k),
        );
      }
      g.computeVertexNormals();
      const m = new THREE.Mesh(
        g,
        new THREE.MeshStandardMaterial({ color: c, roughness: 1, fog: false, transparent: true }),
      );
      m.position.z = z;
      group.mount.add(m);
    });
  }

  /* sky */
  const sky = {
    top: { value: new THREE.Color() },
    hor: { value: new THREE.Color() },
    sunC: { value: new THREE.Color() },
    dir: { value: V(0, 1, 0) },
    stars: { value: 0 },
    cl: { value: 1 },
    glow: { value: 1 },
    disc: { value: 1 },
    uT: U.time,
  };
  const skyM = new THREE.Mesh(
    new THREE.SphereGeometry(1900, 40, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: sky,
      vertexShader:
        'varying vec3 d;void main(){d=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec3 d;uniform vec3 top,hor,sunC,dir;uniform float stars,cl,glow,disc,uT;${NOISE}
    void main(){vec3 n=normalize(d);float y=max(n.y,0.);vec3 c=mix(hor,top,pow(smoothstep(0.,.72,y),.62));float s=max(dot(n,dir),0.);
      c+=sunC*glow*(pow(s,60.)*.32+pow(s,8.)*.2);
      vec2 q=n.xz/(y+.22)*1.5+vec2(uT*.006,0.);float f=smoothstep(.46,.86,fbm(q+fbm(q*1.7)*.6));c=mix(c,mix(vec3(1.),hor,.35)*(.85+.5*pow(s,6.)),f*cl*smoothstep(.02,.22,y));c+=sunC*disc*pow(s,420.)*.7;c=mix(c,vec3(1.7,1.45,1.05),disc*smoothstep(.99935,.9995,s));
      if(stars>.01){vec2 g=vec2(atan(n.x,n.z)*58.,n.y*74.);vec2 id=floor(g);float r=h21(id);vec2 o=fract(g)-.5-(vec2(h21(id+3.),h21(id+7.))-.5)*.7;c+=vec3(.95,.92,1.)*stars*step(.86,r)*smoothstep(.11,.0,length(o)*(1.4-r*.6))*(.55+.45*sin(uT*2.+r*90.))*smoothstep(.02,.2,y);}
      gl_FragColor=vec4(c,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
    }),
  );
  skyM.renderOrder = -10;
  skyM.frustumCulled = false;
  scene.add(skyM);

  /* sea */
  const sea = {
    ...sky,
    lit: { value: V(0, 0.2, 1) },
    litC: { value: new THREE.Color() },
    foam: { value: new THREE.Color('#fff') },
  };
  {
    const g = new THREE.PlaneGeometry(4200, 2000);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        uniforms: sea,
        vertexShader:
          'varying vec3 w;void main(){w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}',
        fragmentShader: `varying vec3 w;uniform vec3 top,hor,lit,litC,foam;uniform float uT;${NOISE}
    void main(){vec3 v=normalize(cameraPosition-w);float D=length(cameraPosition-w);vec2 p=w.xz;float a=1./(1.+D*.012);
      float e=.35;vec2 q=p*vec2(.55,1.1);float t=uT*.5;
      #define HH(x) (fbm((x)*.55+vec2(t*.5,-t))+.5*vn((x)*1.9+vec2(-t,t*1.3)))
      float h0=HH(q);vec3 n=normalize(vec3((h0-HH(q+vec2(e,0.)))*1.1*(a*1.15+.05),1.,(h0-HH(q+vec2(0.,e)))*1.1*(a*1.15+.05)));
      vec3 r=reflect(-v,n);float F=.04+.96*pow(1.-max(dot(n,v),0.),4.);
      vec3 sk=mix(hor,top,pow(smoothstep(0.,.72,max(r.y,0.)),.62));vec3 c=mix(top*.22+vec3(.005,.02,.03),sk,clamp(F,0.,.92));
      float g=max(dot(r,normalize(lit)),0.);c+=litC*(pow(g,340.)*5.+pow(g,40.)*.5);
      float sh=${(SHORE.z + 11).toFixed(1)}+sin(p.x*.13)*1.6+vn(p*vec2(.4,.1))*2.2+sin(uT*.55)*1.3;float fo=smoothstep(1.5,0.,abs(p.y-sh-.9-vn(p*1.7)*1.3))*.75+smoothstep(.6,0.,abs(p.y-sh-6.-sin(uT*.4)*1.5-vn(p*.7)*2.5))*.35;
      c=mix(c,foam,clamp(fo,0.,1.));float al=smoothstep(sh-.4,sh+.5,p.y);
      c=mix(c,hor,smoothstep(500.,1500.,D)*.75);gl_FragColor=vec4(c,al);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
      }),
    );
    m.position.set(0, 0.06, SHORE.z + 3 + 1000);
    scene.add(m);
    group.sea = m;
  }

  /* soft clouds */
  const puff = canvas(256, 256, (x, w) => {
    for (let i = 0; i < 46; i++) {
      const a = i * 2.4,
        r = Math.sqrt(i / 46) * w * 0.27,
        X = w / 2 + Math.cos(a) * r,
        Y = w / 2 + Math.sin(a) * r * 0.72,
        R = w * (0.17 - (0.07 * i) / 46),
        g = x.createRadialGradient(X, Y - R * 0.2, 0, X, Y, R);
      const k = Math.max(0, Math.min(1, (Y - w * 0.36) / (w * 0.34))),
        C = [255 - 62 * k, 255 - 82 * k, 255 - 22 * k].map(Math.round).join(',');
      g.addColorStop(0, `rgba(${C},.36)`);
      g.addColorStop(1, `rgba(${C},0)`);
      x.fillStyle = g;
      x.fillRect(0, 0, w, w);
    }
  });
  const cloudMat = new THREE.SpriteMaterial({
      map: puff,
      transparent: true,
      depthWrite: false,
      opacity: 0.9,
      fog: false,
    }),
    clouds = new THREE.Group();
  scene.add(clouds);
  group.clouds = clouds;
  const addCloud = (x, y, z, s, n = 5) => {
    for (let i = 0; i < n; i++) {
      const m = new THREE.Sprite(cloudMat);
      m.position.set(x + rnd(-0.8, 0.8) * s, y + rnd(-0.18, 0.2) * s, z + rnd(-0.4, 0.4) * s);
      const k = s * rnd(0.8, 1.35);
      m.scale.set(k * 1.35, k, 1);
      m.material = cloudMat;
      clouds.add(m);
    }
  };
  [
    [-30, 34, -52, 20],
    [34, 40, -74, 24],
    [-88, 62, -150, 30],
    [84, 58, -160, 34],
    [-150, 74, -330, 70],
    [150, 80, -360, 80],
    [20, 92, -520, 90],
    [-260, 100, -560, 110],
    [270, 96, -600, 110],
  ].forEach((c) => addCloud(...c));
  const high = new THREE.Group();
  scene.add(high);
  group.high = high; // drift past the lens from above
  [
    [-105, 128, -315, 26],
    [100, 122, -222, 28],
    [-96, 118, -214, 22],
    [88, 130, -330, 24],
  ].forEach(([x, y, z, s]) => {
    for (let i = 0; i < 5; i++) {
      const m = new THREE.Sprite(cloudMat);
      m.position.set(x + rnd(-0.8, 0.8) * s, y + rnd(-3, 3), z + rnd(-0.5, 0.5) * s);
      m.scale.set(s * 1.4, s, 1);
      high.add(m);
    }
  });

  /* white egrets crossing the field, the way they do over Quezon's rice land; none close to the lens */
  {
    const n = 34,
      g = new THREE.BufferGeometry(),
      P = [],
      F = []; // body, then two wings that fold at the shoulder
    P.push(0, 0, 1.1, -0.16, 0, -0.5, 0.16, 0, -0.5);
    F.push(0, 0, 0);
    for (const s of [-1, 1]) {
      P.push(
        0,
        0,
        0.3,
        0,
        0,
        -0.22,
        s * 1.15,
        0,
        -0.05,
        0,
        0,
        0.3,
        s * 1.15,
        0,
        -0.05,
        s * 2.3,
        0,
        -0.75,
      );
      F.push(0, 0, 0.55, 0, 0.55, 1.2);
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('flap', new THREE.Float32BufferAttribute(F, 1));
    const mat = new THREE.MeshBasicMaterial({
      color: '#fffdf6',
      side: THREE.DoubleSide,
      fog: false,
    });
    mat.onBeforeCompile = (s) => {
      s.uniforms.uT = U.time;
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float flap;uniform float uT;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nfloat bp=instanceMatrix[3].x*.37+instanceMatrix[3].z*.21; float glide=smoothstep(-.2,.5,sin(uT*.45+bp)); transformed.y+=flap*sin(uT*5.2+bp)*(.25+.75*glide); transformed*=smoothstep(48.,85.,-(modelViewMatrix*instanceMatrix*vec4(0.,0.,0.,1.)).z);',
        );
    };
    const m = new THREE.InstancedMesh(g, mat, n);
    for (let i = 0; i < n; i++) {
      const row = Math.ceil(i / 2),
        side = i % 2 ? 1 : -1;
      O.position.set(side * row * 3.1 + rnd(-1.2, 1.2), rnd(-1.6, 1.6), -row * 2.5 + rnd(-1, 1));
      O.rotation.set(0, rnd(-0.08, 0.08), 0);
      O.scale.setScalar(rnd(0.8, 1.1));
      O.updateMatrix();
      m.setMatrixAt(i, O.matrix);
    }
    m.frustumCulled = false;
    const f = new THREE.Group();
    f.add(m);
    scene.add(f);
    group.egrets = f;
  }

  /* bangkas: outrigger boats fishing by lamplight */
  {
    const G = new THREE.Group(),
      wood = new THREE.MeshStandardMaterial({ color: '#2a2230', roughness: 0.9 });
    const glow = canvas(128, 128, (x, s) => {
      const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, 'rgba(255,244,214,1)');
      g.addColorStop(0.12, 'rgba(255,196,110,.85)');
      g.addColorStop(1, 'rgba(255,150,50,0)');
      x.fillStyle = g;
      x.fillRect(0, 0, s, s);
    });
    const trail = canvas(64, 256, (x, w0, h0) => {
      for (let i = 0; i < 46; i++) {
        const k = i / 46,
          W0 = w0 * (0.16 + 0.5 * k) * rnd(0.4, 1);
        x.fillStyle = `rgba(255,186,96,${(0.62 * (1 - k)).toFixed(3)})`;
        x.fillRect(w0 / 2 - W0 / 2 + rnd(-6, 6), k * h0, W0, 2.4);
      }
    });
    const boats = [];
    for (const [x, z, s, r] of [
      [-27, 74, 1, 0.5],
      [21, 104, 1.05, -0.35],
      [44, 152, 1.1, 0.2],
    ]) {
      const b = new THREE.Group();
      b.position.set(SHORE.x + x, 0.1, SHORE.z + z);
      b.scale.setScalar(s);
      G.add(b);
      const hullG = new THREE.Group();
      hullG.rotation.y = r;
      b.add(hullG);
      const h = new THREE.SphereGeometry(1, 28, 10, 0, 6.2832, Math.PI / 2, Math.PI / 2),
        p = h.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const X = p.getX(i);
        p.setXYZ(
          i,
          X * 4.6,
          p.getY(i) * 0.62 + 0.62 + Math.pow(Math.abs(X), 4) * 0.85,
          p.getZ(i) * 0.55,
        );
      }
      h.computeVertexNormals();
      wood.side = THREE.DoubleSide;
      hullG.add(new THREE.Mesh(h, wood));
      const rod = (len, rad, px, py, pz, rx, rz) => {
        const o = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, len, 6), wood);
        o.position.set(px, py, pz);
        o.rotation.set(rx, 0, rz);
        hullG.add(o);
      };
      for (const q0 of [-1, 1]) {
        rod(7, 0.07, 0, 0.12, q0 * 2.7, 0, Math.PI / 2);
        rod(2.9, 0.05, -1.5, 0.62, q0 * 1.4, Math.PI / 2 + q0 * 0.2, 0);
        rod(2.9, 0.05, 1.5, 0.62, q0 * 1.4, Math.PI / 2 + q0 * 0.2, 0);
      }
      rod(2.5, 0.05, 0.4, 1.8, 0, 0, 0);
      const man = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.55, 4, 10), wood);
      man.position.set(-1.4, 1.15, 0);
      hullG.add(man);
      const hd = new THREE.Mesh(new THREE.SphereGeometry(0.19, 12, 10), wood);
      hd.position.set(-1.4, 1.78, 0);
      hullG.add(hd);
      const hat = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.22, 16), wood);
      hat.position.set(-1.4, 1.95, 0);
      hullG.add(hat);
      const L = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glow,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          fog: false,
        }),
      );
      L.position.set(0, 2.6, 0);
      L.scale.setScalar(5);
      b.add(L);
      const T = new THREE.Mesh(
        new THREE.PlaneGeometry(2.6, 26),
        new THREE.MeshBasicMaterial({
          map: trail,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          fog: false,
        }),
      );
      T.rotation.x = -Math.PI / 2;
      T.rotation.z = Math.PI;
      T.position.set(0, 0.12, -13);
      b.add(T);
      boats.push({ b, hullG, L, T, r });
    }
    scene.add(G);
    group.bangka = G;
    G.userData.boats = boats;
  }

  /* light shafts */
  const shaftTex = canvas(128, 512, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
    x.globalCompositeOperation = 'destination-in';
    const v = x.createLinearGradient(0, 0, 0, h);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(0.3, 'rgba(0,0,0,1)');
    v.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = v;
    x.fillRect(0, 0, w, h);
  });
  const shaftMat = new THREE.MeshBasicMaterial({
    map: shaftTex,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    opacity: 0.1,
    fog: false,
    color: '#ffe9b8',
  });
  const shafts = new THREE.Group();
  scene.add(shafts);
  group.shafts = shafts;
  for (let i = 0; i < 11; i++) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(rnd(1.2, 3.6), 30), shaftMat);
    m.position.set(rnd(-15, 13), 10, rnd(-34, 1));
    m.rotation.z = -0.5 + rnd(-0.04, 0.04);
    shafts.add(m);
  }

  /* drifting motes and fireflies */
  const dot = canvas(64, 64, (x, w) => {
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, w, w);
  });
  const points = (n, f, size, color) => {
    const g = new THREE.BufferGeometry(),
      a = [];
    for (let i = 0; i < n; i++) a.push(...f());
    g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3));
    const m = new THREE.PointsMaterial({
      map: dot,
      size,
      color,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    m.onBeforeCompile = (s) => {
      s.uniforms.uT = U.time;
      s.vertexShader =
        'uniform float uT;\n' +
        s.vertexShader
          .replace(
            '#include <begin_vertex>',
            'vec3 transformed=position+vec3(sin(uT*.5+position.z*3.),sin(uT*.7+position.x*5.)*.6,cos(uT*.4+position.x*2.))*.5;',
          )
          .replace(
            'gl_PointSize = size;',
            'gl_PointSize = size*(.35+.65*pow(.5+.5*sin(uT*1.6+position.x*41.),2.));',
          );
    };
    const p = new THREE.Points(g, m);
    p.frustumCulled = false;
    scene.add(p);
    return p;
  };
  group.motes = points(240, () => [rnd(-9, 9), rnd(0.2, 9), rnd(-16, 11)], 0.075, '#ffe9bd');
  group.fire = points(
    130,
    () => [SHORE.x + rnd(-15, 15), rnd(0.25, 3.6), SHORE.z + rnd(-11, 7)],
    0.17,
    '#ffb648',
  );

  return { group, sky, sea, shaftMat, cloudMat, ground, nearCrowns, leafNear, trunkMat };
}

// Splits a triangle soup (like an STL) into connected pieces.
// Two triangles belong to the same piece if they share a vertex position.
import * as THREE from 'three';

export function splitGeometry(geometry, { minTriangles = 4 } = {}) {
  const pos = geometry.getAttribute('position');
  const nrm = geometry.getAttribute('normal');
  const triCount = Math.floor(pos.count / 3);
  if (triCount === 0) return [];

  geometry.computeBoundingBox();
  const size = new THREE.Vector3();
  geometry.boundingBox.getSize(size);
  const tol = Math.max(size.length() * 1e-6, 1e-9);
  const inv = 1 / tol;

  // Merge vertices that sit at the same position.
  const keyToId = new Map();
  const vertId = new Uint32Array(pos.count);
  let next = 0;
  for (let i = 0; i < pos.count; i++) {
    const key = Math.round(pos.getX(i) * inv) + ',' + Math.round(pos.getY(i) * inv) + ',' + Math.round(pos.getZ(i) * inv);
    let id = keyToId.get(key);
    if (id === undefined) { id = next++; keyToId.set(key, id); }
    vertId[i] = id;
  }

  // Union-find over merged vertices.
  const parent = new Uint32Array(next);
  for (let i = 0; i < next; i++) parent[i] = i;
  const find = (x) => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
    return x;
  };
  const union = (a, b) => {
    a = find(a); b = find(b);
    if (a !== b) parent[b] = a;
  };
  for (let t = 0; t < triCount; t++) {
    const a = vertId[t * 3], b = vertId[t * 3 + 1], c = vertId[t * 3 + 2];
    union(a, b); union(a, c);
  }

  // Group triangles by root.
  const groups = new Map();
  for (let t = 0; t < triCount; t++) {
    const r = find(vertId[t * 3]);
    let g = groups.get(r);
    if (!g) { g = []; groups.set(r, g); }
    g.push(t);
  }

  let lists = [...groups.values()].sort((a, b) => b.length - a.length);

  // Fold tiny fragments into one piece so the parts list stays usable.
  const big = lists.filter((l) => l.length >= minTriangles);
  const small = lists.filter((l) => l.length < minTriangles);
  if (big.length === 0) return [geometry];
  lists = big;
  let fragments = null;
  if (small.length) fragments = small.flat();

  const build = (tris) => {
    const p = new Float32Array(tris.length * 9);
    const n = nrm ? new Float32Array(tris.length * 9) : null;
    let o = 0;
    for (const t of tris) {
      for (let k = 0; k < 3; k++) {
        const v = t * 3 + k;
        p[o] = pos.getX(v); p[o + 1] = pos.getY(v); p[o + 2] = pos.getZ(v);
        if (n) { n[o] = nrm.getX(v); n[o + 1] = nrm.getY(v); n[o + 2] = nrm.getZ(v); }
        o += 3;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    if (n) g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
    else g.computeVertexNormals();
    return g;
  };

  const out = lists.map(build);
  if (fragments) {
    const g = build(fragments);
    g.userData.isFragments = true;
    out.push(g);
  }
  return out;
}

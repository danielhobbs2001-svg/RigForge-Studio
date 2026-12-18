import * as THREE from 'three';
import type { ModelPartSpec, PbrSurfaceType } from '../types/rig';

export interface UdimSlot {
  partId: string;
  partName: string;
  boneHint: string;
  shape: ModelPartSpec['shape'];
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  padUV: number;
  material: ModelPartSpec['material'];
  surfaceType: PbrSurfaceType;
}

export interface PbrTextureCanvases {
  resolution: number;
  paddingPx: number;
  albedo: HTMLCanvasElement;
  normal: HTMLCanvasElement;
  roughness: HTMLCanvasElement;
  metallic: HTMLCanvasElement;
  ao: HTMLCanvasElement;
}

export interface PbrThreeTextures {
  albedoMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap: THREE.CanvasTexture;
  aoMap: THREE.CanvasTexture;
  dispose: () => void;
}

export function inferSurfaceType(part: ModelPartSpec): PbrSurfaceType {
  if (part.material.surfaceType) return part.material.surfaceType;
  const text = `${part.name} ${part.id} ${part.boneHint}`.toLowerCase();
  if (/chainmail|maille|ringmail|hauberk/.test(text)) return 'chainmail';
  if (/scale|lamellar|dragon|reptil/.test(text)) return 'scale_armor';
  if (/hair|beard|brow|mane|fur|goatee|mustache/.test(text)) return 'hair';
  if (/face|head|skin|hand|finger|thumb|index|middle|ring|pinky|neck|ear|palm/.test(text)) {
    if (part.material.metalness < 0.25 && !/helm|visor|mask|crown|gauntlet/.test(text)) {
      return 'human_skin';
    }
  }
  if (/leather|belt|strap|boot|scabbard|pouch|jerkin|bracer|quiver|glove|saddle/.test(text)) {
    return 'leather';
  }
  if (/cloth|tunic|gambeson|robe|cloak|cape|shirt|pants|trouser|hood|skirt|tabard|linen|wool|fabric/.test(text)) {
    return 'woven_cloth';
  }
  if (/wood|shaft|bow|shield|haft|staff/.test(text)) return 'wood';
  if (/gold|brass|bronze|trim|crown|buckle|medallion|filigree/.test(text)) return 'gold_trim';
  if (/bone|skull|horn|tusk|ivory/.test(text)) return 'bone';
  if (/stone|rock|granite|slate/.test(text)) return 'stone';
  if (part.material.metalness >= 0.65) {
    if (/mech|reactor|thruster|cyber|servo|visor|alloy/.test(text)) return 'brushed_alloy';
    return 'hammered_steel';
  }
  if (/steel|iron|plate|armor|helm|greave|pauldron|cuirass|sabaton|gauntlet|sword|blade/.test(text)) {
    return 'hammered_steel';
  }
  return part.material.roughness > 0.62 ? 'woven_cloth' : 'brushed_alloy';
}

export function computeUdimPacking(parts: ModelPartSpec[], paddingPxAt4K = 12): UdimSlot[] {
  const count = Math.max(1, parts.length);
  const cols = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  const cellW = 1 / cols;
  const cellH = 1 / rows;
  const padUV = paddingPxAt4K / 4096;

  return parts.map((part, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const u0 = col * cellW + padUV;
    const v0 = row * cellH + padUV;
    const u1 = (col + 1) * cellW - padUV;
    const v1 = (row + 1) * cellH - padUV;
    return {
      partId: part.id,
      partName: part.name,
      boneHint: part.boneHint,
      shape: part.shape,
      u0,
      v0,
      u1,
      v1,
      padUV,
      material: part.material,
      surfaceType: inferSurfaceType(part),
    };
  });
}

function normalizeHex(raw: string | undefined, fallback: string): string {
  if (!raw || typeof raw !== 'string') return fallback;
  let s = raw.trim();
  if (/^0x[0-9a-fA-F]{3,8}$/.test(s)) s = '#' + s.slice(2);
  else if (/^[0-9a-fA-F]{6}$/.test(s) || /^[0-9a-fA-F]{3}$/.test(s)) s = '#' + s;
  return /^#[0-9a-fA-F]{3,8}$/.test(s) ? s : fallback;
}

function hexToRgb(hex: string): [number, number, number] {
  const c = new THREE.Color(normalizeHex(hex, '#cbd5e1'));
  return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)];
}

// Fast deterministic periodic 2D value noise (seamlessly wraps on [0, period))
function hash2(ix: number, iy: number, seed: number): number {
  let n = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function periodicNoise(u: number, v: number, freq: number, seed: number): number {
  const fx = u * freq;
  const fy = v * freq;
  const ix0 = Math.floor(fx) % freq;
  const iy0 = Math.floor(fy) % freq;
  const ix1 = (ix0 + 1) % freq;
  const iy1 = (iy0 + 1) % freq;
  const tx = fx - Math.floor(fx);
  const ty = fy - Math.floor(fy);
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);

  const v00 = hash2(ix0 < 0 ? ix0 + freq : ix0, iy0 < 0 ? iy0 + freq : iy0, seed);
  const v10 = hash2(ix1 < 0 ? ix1 + freq : ix1, iy0 < 0 ? iy0 + freq : iy0, seed);
  const v01 = hash2(ix0 < 0 ? ix0 + freq : ix0, iy1 < 0 ? iy1 + freq : iy1, seed);
  const v11 = hash2(ix1 < 0 ? ix1 + freq : ix1, iy1 < 0 ? iy1 + freq : iy1, seed);

  const a = v00 + (v10 - v00) * sx;
  const b = v01 + (v11 - v01) * sx;
  return a + (b - a) * sy;
}

function periodicFbm(u: number, v: number, baseFreq: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    sum += periodicNoise(u, v, freq, seed + o * 17) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

// Fast periodic Voronoi cell distance for hammered dents, pebbles, and scales
function periodicCellular(u: number, v: number, cells: number, seed: number): { d1: number; d2: number; cellId: number } {
  const gx = u * cells;
  const gy = v * cells;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  let d1 = 99;
  let d2 = 99;
  let bestId = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ((ix + dx) % cells + cells) % cells;
      const cy = ((iy + dy) % cells + cells) % cells;
      const px = ix + dx + 0.15 + 0.7 * hash2(cx, cy, seed);
      const py = iy + dy + 0.15 + 0.7 * hash2(cx, cy, seed + 53);
      const dist = Math.hypot(gx - px, gy - py);
      if (dist < d1) {
        d2 = d1;
        d1 = dist;
        bestId = hash2(cx, cy, seed + 101);
      } else if (dist < d2) {
        d2 = dist;
      }
    }
  }
  return { d1, d2, cellId: bestId };
}

interface MaterialTilePack {
  albedoTile: HTMLCanvasElement;
  normalTile: HTMLCanvasElement;
  roughnessTile: HTMLCanvasElement;
  metallicTile: HTMLCanvasElement;
  aoTile: HTMLCanvasElement;
}

function generateSurfaceTilePack(
  surface: PbrSurfaceType,
  baseRgb: [number, number, number],
  baseRoughness: number,
  baseMetalness: number,
  wearLevel: number,
  tileSize = 256,
): MaterialTilePack {
  const heightField = new Float32Array(tileSize * tileSize);
  const albedoBuf = new Uint8ClampedArray(tileSize * tileSize * 4);
  const roughBuf = new Uint8ClampedArray(tileSize * tileSize * 4);
  const metalBuf = new Uint8ClampedArray(tileSize * tileSize * 4);
  const aoBuf = new Uint8ClampedArray(tileSize * tileSize * 4);

  const [br, bg, bb] = baseRgb;
  const wear = THREE.MathUtils.clamp(wearLevel, 0, 1);

  for (let y = 0; y < tileSize; y++) {
    const v = y / tileSize;
    for (let x = 0; x < tileSize; x++) {
      const u = x / tileSize;
      const idx = y * tileSize + x;
      const p4 = idx * 4;

      let r = br;
      let g = bg;
      let b = bb;
      let h = 0.5;
      let rough = baseRoughness;
      let metal = baseMetalness;
      let ao = 1.0;

      switch (surface) {
        case 'human_skin': {
          // Multi-frequency dermal tone variation, hemoglobin warmth + fine pores
          const macroTone = periodicFbm(u, v, 4, 3, 11);
          const mottling = periodicFbm(u, v, 10, 3, 29);
          const poreNoise = periodicCellular(u, v, 36, 47);
          const fineWrinkle = periodicNoise(u, v * 0.45, 24, 71);
          const porePit = poreNoise.d1 < 0.24 ? (0.24 - poreNoise.d1) * 1.4 : 0;

          const warmShift = (mottling - 0.5) * 26;
          const toneShift = (macroTone - 0.5) * 18 - porePit * 18;
          r = br + warmShift * 1.15 + toneShift;
          g = bg + warmShift * 0.45 + toneShift * 0.95;
          b = bb + warmShift * 0.3 + toneShift * 0.9;

          h = 0.55 - porePit * 0.45 + (fineWrinkle - 0.5) * 0.16;
          rough = THREE.MathUtils.clamp(baseRoughness + (macroTone - 0.5) * 0.16 - porePit * 0.08, 0.35, 0.72);
          metal = 0;
          ao = THREE.MathUtils.clamp(1.0 - porePit * 0.45 - (0.5 - macroTone) * 0.12, 0.65, 1.0);
          break;
        }

        case 'chainmail': {
          // Interlocking 4-in-1 medieval steel ring lattice
          const rings = 22;
          const rx = u * rings;
          const ry = v * rings;
          const row = Math.floor(ry);
          const rowOff = (row % 2) * 0.5;
          const lx = ((rx + rowOff) % 1) - 0.5;
          const ly = (ry % 1) - 0.5;
          const dRing1 = Math.abs(Math.hypot(lx, ly) - 0.34);

          const row2 = Math.floor(ry + 0.5);
          const rowOff2 = (row2 % 2) * 0.5 + 0.5;
          const lx2 = ((rx + rowOff2) % 1) - 0.5;
          const ly2 = ((ry + 0.5) % 1) - 0.5;
          const dRing2 = Math.abs(Math.hypot(lx2, ly2) - 0.34);

          const d = Math.min(dRing1, dRing2);
          const ringMask = THREE.MathUtils.clamp(1.0 - d / 0.12, 0, 1);
          const dome = Math.sqrt(Math.max(0, 1 - Math.pow(d / 0.12, 2)));
          const grime = periodicFbm(u, v, 8, 3, 91);
          const rust = wear > 0.2 ? Math.max(0, grime - 0.62) * 2.2 * wear : 0;

          // Dark chain gaps vs polished steel wire rings
          const steelR = br * 0.92 + 38 * dome + rust * 55;
          const steelG = bg * 0.92 + 38 * dome + rust * 20;
          const steelB = bb * 0.92 + 42 * dome - rust * 15;
          const gap = 0.16;

          r = THREE.MathUtils.lerp(br * gap, steelR, ringMask);
          g = THREE.MathUtils.lerp(bg * gap, steelG, ringMask);
          b = THREE.MathUtils.lerp(bb * gap, steelB, ringMask);
          h = ringMask * (0.35 + 0.65 * dome);
          rough = THREE.MathUtils.lerp(0.88, THREE.MathUtils.clamp(baseRoughness + grime * 0.22 + rust * 0.35, 0.18, 0.68), ringMask);
          metal = THREE.MathUtils.lerp(0.15, Math.max(0.75, baseMetalness) * (1 - rust * 0.5), ringMask);
          ao = 0.22 + 0.78 * ringMask;
          break;
        }

        case 'hammered_steel':
        case 'gold_trim': {
          // Hand-forged anvil hammer dimples + brushed directional scratches + crevice grime
          const dents = periodicCellular(u, v, 14, 105);
          const brush = periodicNoise(u * 4, v * 0.35, 32, 131);
          const scratch = periodicNoise(u * 0.5, v * 5, 24, 149);
          const patina = periodicFbm(u, v, 6, 3, 173);

          const dentDepth = THREE.MathUtils.clamp(1.0 - dents.d1 * 1.15, 0, 1);
          const edgeHighlight = THREE.MathUtils.clamp(1.0 - Math.abs(dents.d2 - dents.d1) * 5.0, 0, 1);
          const grime = Math.max(0, patina - 0.55) * wear * 1.8;

          const mod = (dentDepth * 0.14 - 0.06) + edgeHighlight * 22 + (brush - 0.5) * 18 - grime * 65;
          r = br + mod;
          g = bg + mod - grime * 12;
          b = bb + mod - grime * 18;
          h = 0.52 - dentDepth * 0.28 + edgeHighlight * 0.22 + (brush - 0.5) * 0.08 + (scratch - 0.5) * 0.06;
          rough = THREE.MathUtils.clamp(baseRoughness + (brush - 0.5) * 0.16 + grime * 0.32 - edgeHighlight * 0.1, 0.14, 0.78);
          metal = THREE.MathUtils.clamp(Math.max(0.82, baseMetalness) - grime * 0.45, 0.35, 1.0);
          ao = THREE.MathUtils.clamp(1.0 - dentDepth * 0.18 - grime * 0.35, 0.45, 1.0);
          break;
        }

        case 'brushed_alloy': {
          const streaks = periodicNoise(u * 0.5, v * 8, 28, 201);
          const micro = periodicFbm(u, v, 12, 2, 211);
          const mod = (streaks - 0.5) * 20 + (micro - 0.5) * 12;
          r = br + mod;
          g = bg + mod;
          b = bb + mod;
          h = 0.5 + (streaks - 0.5) * 0.22 + (micro - 0.5) * 0.1;
          rough = THREE.MathUtils.clamp(baseRoughness + (streaks - 0.5) * 0.14, 0.12, 0.65);
          metal = baseMetalness;
          ao = 0.9 + 0.1 * micro;
          break;
        }

        case 'leather': {
          // Pebble-grain tanned hide + natural crease patina
          const grain = periodicCellular(u, v, 32, 241);
          const crease = periodicFbm(u, v, 6, 3, 257);
          const pebble = THREE.MathUtils.clamp(1.0 - grain.d1 * 1.35, 0, 1);
          const creaseDark = Math.max(0, 0.48 - crease) * 65 * (0.5 + wear);
          const mod = (pebble - 0.45) * 24 + (grain.cellId - 0.5) * 14 - creaseDark;
          r = br + mod * 1.05;
          g = bg + mod * 0.92;
          b = bb + mod * 0.8;
          h = 0.42 + pebble * 0.45 - (0.5 - crease) * 0.25;
          rough = THREE.MathUtils.clamp(baseRoughness + (0.5 - pebble) * 0.2 + (0.5 - crease) * 0.15, 0.35, 0.88);
          metal = 0.02;
          ao = THREE.MathUtils.clamp(0.72 + pebble * 0.28 - creaseDark * 0.004, 0.48, 1.0);
          break;
        }

        case 'woven_cloth': {
          // Medieval coarse linen / wool warp-and-weft weave
          const threads = 44;
          const tx = Math.sin(u * Math.PI * 2 * threads);
          const ty = Math.sin(v * Math.PI * 2 * threads);
          const checker = (Math.floor(u * threads) + Math.floor(v * threads)) & 1;
          const weaveH = checker ? tx * 0.5 + 0.5 : ty * 0.5 + 0.5;
          const slub = periodicFbm(u, v, 8, 3, 307);
          const mod = (weaveH - 0.5) * 26 + (slub - 0.5) * 24;
          r = br + mod;
          g = bg + mod * 0.98;
          b = bb + mod * 0.95;
          h = 0.3 + weaveH * 0.55 + (slub - 0.5) * 0.18;
          rough = THREE.MathUtils.clamp(Math.max(0.72, baseRoughness) + (0.5 - weaveH) * 0.14, 0.68, 0.96);
          metal = 0;
          ao = THREE.MathUtils.clamp(0.68 + weaveH * 0.32, 0.52, 1.0);
          break;
        }

        case 'hair': {
          // Anisotropic hair strand bundles
          const strand = periodicNoise(u * 12, v * 0.4, 36, 353);
          const micro = periodicNoise(u * 24, v * 0.2, 48, 367);
          const band = periodicFbm(u, v * 0.4, 8, 2, 389);
          const shade = (strand * 0.55 + micro * 0.45 - 0.5) * 42 + (band - 0.5) * 26;
          r = br + shade;
          g = bg + shade * 0.92;
          b = bb + shade * 0.85;
          h = 0.3 + strand * 0.5 + micro * 0.2;
          rough = THREE.MathUtils.clamp(baseRoughness + (0.5 - band) * 0.22, 0.38, 0.82);
          metal = 0.04;
          ao = THREE.MathUtils.clamp(0.6 + strand * 0.4, 0.45, 1.0);
          break;
        }

        case 'scale_armor': {
          const sx = u * 16;
          const sy = v * 20;
          const row = Math.floor(sy);
          const lx = ((sx + (row % 2) * 0.5) % 1) - 0.5;
          const ly = (sy % 1) - 0.3;
          const dist = Math.hypot(lx * 1.1, ly * 0.9);
          const ridge = THREE.MathUtils.clamp(1.0 - Math.abs(dist - 0.46) / 0.1, 0, 1);
          const scaleDome = THREE.MathUtils.clamp(1.0 - dist * 1.2, 0, 1);
          const mod = scaleDome * 22 - ridge * 30;
          r = br + mod;
          g = bg + mod;
          b = bb + mod;
          h = 0.3 + scaleDome * 0.65 - ridge * 0.35;
          rough = THREE.MathUtils.clamp(baseRoughness + ridge * 0.25, 0.2, 0.8);
          metal = baseMetalness;
          ao = THREE.MathUtils.clamp(0.95 - ridge * 0.45, 0.4, 1.0);
          break;
        }

        case 'wood': {
          const ring = Math.sin((u * 14 + periodicFbm(u, v * 0.25, 6, 3, 401) * 4.5) * Math.PI);
          const fiber = periodicNoise(u * 6, v * 0.3, 32, 419);
          const grain = ring * 0.5 + 0.5;
          const mod = (grain - 0.5) * 32 + (fiber - 0.5) * 14;
          r = br + mod * 1.05;
          g = bg + mod * 0.88;
          b = bb + mod * 0.7;
          h = 0.35 + grain * 0.45 + fiber * 0.2;
          rough = THREE.MathUtils.clamp(baseRoughness + (0.5 - grain) * 0.2, 0.45, 0.9);
          metal = 0;
          ao = 0.72 + grain * 0.28;
          break;
        }

        default: {
          const grit = periodicFbm(u, v, 12, 3, 503);
          const mod = (grit - 0.5) * 28;
          r = br + mod;
          g = bg + mod;
          b = bb + mod;
          h = 0.3 + grit * 0.6;
          rough = THREE.MathUtils.clamp(baseRoughness + (grit - 0.5) * 0.16, 0.2, 0.95);
          metal = baseMetalness;
          ao = 0.76 + grit * 0.24;
          break;
        }
      }

      heightField[idx] = h;
      albedoBuf[p4] = THREE.MathUtils.clamp(Math.round(r), 0, 255);
      albedoBuf[p4 + 1] = THREE.MathUtils.clamp(Math.round(g), 0, 255);
      albedoBuf[p4 + 2] = THREE.MathUtils.clamp(Math.round(b), 0, 255);
      albedoBuf[p4 + 3] = 255;

      const rByte = THREE.MathUtils.clamp(Math.round(rough * 255), 0, 255);
      roughBuf[p4] = rByte;
      roughBuf[p4 + 1] = rByte;
      roughBuf[p4 + 2] = rByte;
      roughBuf[p4 + 3] = 255;

      const mByte = THREE.MathUtils.clamp(Math.round(metal * 255), 0, 255);
      metalBuf[p4] = mByte;
      metalBuf[p4 + 1] = mByte;
      metalBuf[p4 + 2] = mByte;
      metalBuf[p4 + 3] = 255;

      const aByte = THREE.MathUtils.clamp(Math.round(ao * 255), 0, 255);
      aoBuf[p4] = aByte;
      aoBuf[p4 + 1] = aByte;
      aoBuf[p4 + 2] = aByte;
      aoBuf[p4 + 3] = 255;
    }
  }

  // Sobel 3x3 Tangent-Space Normal Map derivation from heightfield
  const normBuf = new Uint8ClampedArray(tileSize * tileSize * 4);
  const strength = surface === 'chainmail' ? 4.2 : surface === 'human_skin' ? 1.8 : 3.2;

  for (let y = 0; y < tileSize; y++) {
    const ym = (y - 1 + tileSize) % tileSize;
    const yp = (y + 1) % tileSize;
    for (let x = 0; x < tileSize; x++) {
      const xm = (x - 1 + tileSize) % tileSize;
      const xp = (x + 1) % tileSize;

      const hTL = heightField[ym * tileSize + xm];
      const hT = heightField[ym * tileSize + x];
      const hTR = heightField[ym * tileSize + xp];
      const hL = heightField[y * tileSize + xm];
      const hR = heightField[y * tileSize + xp];
      const hBL = heightField[yp * tileSize + xm];
      const hB = heightField[yp * tileSize + x];
      const hBR = heightField[yp * tileSize + xp];

      const dX = (hTR + 2 * hR + hBR) - (hTL + 2 * hL + hBL);
      const dY = (hBL + 2 * hB + hBR) - (hTL + 2 * hT + hTR);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const p4 = (y * tileSize + x) * 4;
      normBuf[p4] = Math.round((nx * 0.5 + 0.5) * 255);
      normBuf[p4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normBuf[p4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normBuf[p4 + 3] = 255;
    }
  }

  const bufToCanvas = (buf: Uint8ClampedArray) => {
    const c = document.createElement('canvas');
    c.width = tileSize;
    c.height = tileSize;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(tileSize, tileSize);
    img.data.set(buf);
    ctx.putImageData(img, 0, 0);
    return c;
  };

  return {
    albedoTile: bufToCanvas(albedoBuf),
    normalTile: bufToCanvas(normBuf),
    roughnessTile: bufToCanvas(roughBuf),
    metallicTile: bufToCanvas(metalBuf),
    aoTile: bufToCanvas(aoBuf),
  };
}

/**
 * Paints realistic anatomical facial features (irises, sclera, brows, lips, stubble/blush)
 * aligned to the `human_head` UV shells in the UDIM slot.
 * Front shell spans u = [0.02..0.48] (face center at u = 0.25),
 * upper front spans v = [0.52..0.84], lower front spans v = [0.16..0.50].
 */
function paintFacialDetailsInSlot(
  ctxA: CanvasRenderingContext2D,
  ctxR: CanvasRenderingContext2D,
  ctxN: CanvasRenderingContext2D,
  slotX: number,
  slotY: number,
  slotW: number,
  slotH: number,
  baseRgb: [number, number, number],
  hasFacialHair: boolean,
) {
  const toCanvasXY = (uLocal: number, vLocal: number): [number, number] => [
    slotX + uLocal * slotW,
    slotY + (1 - vLocal) * slotH,
  ];

  // Center of +Z face is uLocal = 0.25; eye socket centers sit at cos=+/-0.36 (uOffset=0.054)
  const faceCx = slotX + 0.25 * slotW;
  const eyeOffset = 0.054 * slotW;
  const [, eyeY] = toCanvasXY(0.25, 0.608);
  const [, browY] = toCanvasXY(0.25, 0.664);
  const [, noseTipY] = toCanvasXY(0.25, 0.44);
  const [, mouthY] = toCanvasXY(0.25, 0.338);
  const [, chinY] = toCanvasXY(0.25, 0.21);

  // Subtle cheekbone warmth & under-eye/nose cavity shadow
  const cheekG = ctxA.createRadialGradient(faceCx, noseTipY, slotW * 0.02, faceCx, noseTipY, slotW * 0.14);
  cheekG.addColorStop(0, 'rgba(195, 95, 78, 0.16)');
  cheekG.addColorStop(1, 'rgba(195, 95, 78, 0)');
  ctxA.fillStyle = cheekG;
  ctxA.fillRect(slotX, slotY, slotW * 0.5, slotH);

  // Eye sockets & eyes
  const eyeW = slotW * 0.038;
  const eyeH = slotH * 0.022;
  for (const dir of [-1, 1]) {
    const ex = faceCx + dir * eyeOffset;
    // Orbital shadow
    const sock = ctxA.createRadialGradient(ex, eyeY, eyeW * 0.2, ex, eyeY, eyeW * 1.8);
    sock.addColorStop(0, 'rgba(72, 42, 34, 0.36)');
    sock.addColorStop(1, 'rgba(72, 42, 34, 0)');
    ctxA.fillStyle = sock;
    ctxA.beginPath();
    ctxA.ellipse(ex, eyeY, eyeW * 1.7, eyeH * 2.1, 0, 0, Math.PI * 2);
    ctxA.fill();

    // Sclera
    ctxA.fillStyle = '#d8d4cf';
    ctxA.beginPath();
    ctxA.ellipse(ex, eyeY, eyeW, eyeH * 0.72, 0, 0, Math.PI * 2);
    ctxA.fill();

    // Realistic hazel/amber iris + pupil + specular catchlight
    ctxA.fillStyle = '#4a3723';
    ctxA.beginPath();
    ctxA.arc(ex, eyeY, eyeH * 0.62, 0, Math.PI * 2);
    ctxA.fill();

    ctxA.fillStyle = '#111215';
    ctxA.beginPath();
    ctxA.arc(ex, eyeY, eyeH * 0.31, 0, Math.PI * 2);
    ctxA.fill();

    // Wet eye gloss in roughness map
    ctxR.fillStyle = 'rgb(22, 22, 22)';
    ctxR.beginPath();
    ctxR.ellipse(ex, eyeY, eyeW, eyeH * 0.72, 0, 0, Math.PI * 2);
    ctxR.fill();

    // Upper lash line & Eyebrow
    ctxA.strokeStyle = '#241a14';
    ctxA.lineWidth = Math.max(1.5, slotH * 0.006);
    ctxA.beginPath();
    ctxA.moveTo(ex - eyeW * 1.15, browY + eyeH * 0.25);
    ctxA.quadraticCurveTo(ex, browY - eyeH * 0.45, ex + eyeW * 1.15, browY + eyeH * 0.15);
    ctxA.stroke();
  }

  // Nostrils
  ctxA.fillStyle = 'rgba(78, 42, 34, 0.55)';
  ctxA.beginPath();
  ctxA.ellipse(faceCx - slotW * 0.014, noseTipY + slotH * 0.012, slotW * 0.009, slotH * 0.006, 0, 0, Math.PI * 2);
  ctxA.ellipse(faceCx + slotW * 0.014, noseTipY + slotH * 0.012, slotW * 0.009, slotH * 0.006, 0, 0, Math.PI * 2);
  ctxA.fill();

  // Lips
  const lipR = Math.max(0, baseRgb[0] - 28);
  const lipG = Math.max(0, baseRgb[1] - 48);
  const lipB = Math.max(0, baseRgb[2] - 44);
  ctxA.fillStyle = `rgba(${lipR}, ${lipG}, ${lipB}, 0.85)`;
  ctxA.beginPath();
  ctxA.ellipse(faceCx, mouthY, slotW * 0.044, slotH * 0.013, 0, 0, Math.PI * 2);
  ctxA.fill();

  ctxA.strokeStyle = 'rgba(65, 28, 24, 0.72)';
  ctxA.lineWidth = Math.max(1, slotH * 0.004);
  ctxA.beginPath();
  ctxA.moveTo(faceCx - slotW * 0.042, mouthY);
  ctxA.lineTo(faceCx + slotW * 0.042, mouthY);
  ctxA.stroke();

  // Optional stubble / weathered beard shadow on jawline
  if (hasFacialHair) {
    const stubbleGrad = ctxA.createRadialGradient(faceCx, chinY - slotH * 0.03, slotW * 0.03, faceCx, chinY - slotH * 0.03, slotW * 0.17);
    stubbleGrad.addColorStop(0, 'rgba(38, 28, 22, 0.68)');
    stubbleGrad.addColorStop(0.6, 'rgba(42, 32, 26, 0.35)');
    stubbleGrad.addColorStop(1, 'rgba(42, 32, 26, 0)');
    ctxA.fillStyle = stubbleGrad;
    ctxA.fillRect(slotX + slotW * 0.04, mouthY - slotH * 0.01, slotW * 0.42, slotH * 0.24);
  }

  // Subtle normal relief on brows/lips
  ctxN.strokeStyle = 'rgb(128, 175, 235)';
  ctxN.lineWidth = Math.max(1, slotH * 0.007);
  ctxN.beginPath();
  ctxN.moveTo(faceCx - slotW * 0.04, mouthY);
  ctxN.lineTo(faceCx + slotW * 0.04, mouthY);
  ctxN.stroke();
}

/**
 * Generates a realistic 5-map PBR Metallic/Roughness texture stack (Albedo, Normal, Roughness, Metallic, AO)
 * into a single UDIM 0-1 atlas at the requested resolution (4096, 2048, 1024, or 512).
 */
export function bakePbrTextureCanvases(
  slots: UdimSlot[],
  resolution: number,
  paddingPxAt4K = 12,
): PbrTextureCanvases {
  const makeCanvas = () => {
    const c = document.createElement('canvas');
    c.width = resolution;
    c.height = resolution;
    return c;
  };

  const albedo = makeCanvas();
  const normal = makeCanvas();
  const roughness = makeCanvas();
  const metallic = makeCanvas();
  const ao = makeCanvas();

  const ctxA = albedo.getContext('2d')!;
  const ctxN = normal.getContext('2d')!;
  const ctxR = roughness.getContext('2d')!;
  const ctxM = metallic.getContext('2d')!;
  const ctxAO = ao.getContext('2d')!;

  // Base gutter fills (mip-safe neutral values)
  ctxA.fillStyle = '#242933';
  ctxA.fillRect(0, 0, resolution, resolution);
  ctxN.fillStyle = 'rgb(128, 128, 255)';
  ctxN.fillRect(0, 0, resolution, resolution);
  ctxR.fillStyle = 'rgb(168, 168, 168)';
  ctxR.fillRect(0, 0, resolution, resolution);
  ctxM.fillStyle = 'rgb(0, 0, 0)';
  ctxM.fillRect(0, 0, resolution, resolution);
  ctxAO.fillStyle = 'rgb(255, 255, 255)';
  ctxAO.fillRect(0, 0, resolution, resolution);

  const gutterPx = Math.max(2, Math.round((paddingPxAt4K * resolution) / 4096));
  const tileCache = new Map<string, MaterialTilePack>();

  for (const slot of slots) {
    const dilate = Math.floor(gutterPx * 0.5);
    const x = Math.max(0, Math.floor(slot.u0 * resolution) - dilate);
    const y = Math.max(0, Math.floor((1 - slot.v1) * resolution) - dilate);
    const w = Math.min(resolution - x, Math.ceil((slot.u1 - slot.u0) * resolution) + dilate * 2);
    const h = Math.min(resolution - y, Math.ceil((slot.v1 - slot.v0) * resolution) + dilate * 2);

    const baseHex = normalizeHex(slot.material.color, '#cbd5e1');
    const baseRgb = hexToRgb(baseHex);
    const wear = slot.material.wearLevel ?? (slot.surfaceType === 'hammered_steel' || slot.surfaceType === 'leather' ? 0.45 : 0.25);

    const cacheKey = `${slot.surfaceType}:${baseHex}:${slot.material.roughness.toFixed(2)}:${slot.material.metalness.toFixed(2)}:${wear.toFixed(2)}`;
    let tilePack = tileCache.get(cacheKey);
    if (!tilePack) {
      tilePack = generateSurfaceTilePack(
        slot.surfaceType,
        baseRgb,
        slot.material.roughness,
        slot.material.metalness,
        wear,
        256,
      );
      tileCache.set(cacheKey, tilePack);
    }

    const paintTiled = (ctx: CanvasRenderingContext2D, tile: HTMLCanvasElement, scaleMul = 1) => {
      const pat = ctx.createPattern(tile, 'repeat');
      if (!pat) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      const targetRepeatPx = Math.max(64, (resolution / 16) * scaleMul);
      const s = targetRepeatPx / tile.width;
      ctx.translate(x, y);
      ctx.scale(s, s);
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, w / s + 2, h / s + 2);
      ctx.restore();
    };

    const repeatMul = slot.surfaceType === 'chainmail' ? 0.85 : slot.surfaceType === 'woven_cloth' ? 0.9 : 1.1;
    paintTiled(ctxA, tilePack.albedoTile, repeatMul);
    paintTiled(ctxN, tilePack.normalTile, repeatMul);
    paintTiled(ctxR, tilePack.roughnessTile, repeatMul);
    paintTiled(ctxM, tilePack.metallicTile, repeatMul);
    paintTiled(ctxAO, tilePack.aoTile, repeatMul);

    // Macro anatomical / garment weathering gradient across the part height
    const macroGrad = ctxA.createLinearGradient(x, y, x, y + h);
    macroGrad.addColorStop(0, 'rgba(255, 255, 255, 0.05)');
    macroGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.0)');
    macroGrad.addColorStop(1, 'rgba(0, 0, 0, 0.16)');
    ctxA.fillStyle = macroGrad;
    ctxA.fillRect(x, y, w, h);

    // Leather stitching or forged plate border trim
    if (slot.surfaceType === 'leather' || slot.surfaceType === 'hammered_steel') {
      ctxA.save();
      ctxA.strokeStyle =
        slot.surfaceType === 'leather' ? 'rgba(210, 185, 145, 0.48)' : 'rgba(225, 232, 240, 0.32)';
      ctxA.lineWidth = Math.max(1, Math.round(resolution / 1024));
      if (slot.surfaceType === 'leather') {
        const dash = Math.max(3, Math.round(resolution / 512));
        ctxA.setLineDash([dash, dash]);
      }
      const inset = dilate + Math.max(3, Math.round(w * 0.03));
      ctxA.strokeRect(x + inset, y + inset, Math.max(2, w - inset * 2), Math.max(2, h - inset * 2));
      ctxA.restore();
    }

    // Anatomical head facial paint (eyes, brows, lips, stubble) aligned to human_head UVs
    const isHeadPart =
      slot.shape === 'human_head' ||
      (slot.surfaceType === 'human_skin' && /head|face/i.test(`${slot.partName} ${slot.boneHint}`));
    if (isHeadPart) {
      paintFacialDetailsInSlot(ctxA, ctxR, ctxN, x, y, w, h, baseRgb, true);
    }

    // Crease AO darkening near island seams
    const aoGrad = ctxAO.createRadialGradient(
      x + w * 0.5,
      y + h * 0.5,
      Math.min(w, h) * 0.3,
      x + w * 0.5,
      y + h * 0.5,
      Math.max(w, h) * 0.68,
    );
    aoGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
    aoGrad.addColorStop(1, 'rgba(110, 110, 110, 0.38)');
    ctxAO.fillStyle = aoGrad;
    ctxAO.fillRect(x, y, w, h);
  }

  return {
    resolution,
    paddingPx: gutterPx,
    albedo,
    normal,
    roughness,
    metallic,
    ao,
  };
}

export function createThreeTexturesFromCanvases(
  canvases: PbrTextureCanvases,
  maxAnisotropy = 8,
): PbrThreeTextures {
  const mk = (c: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = maxAnisotropy;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  };

  const albedoMap = mk(canvases.albedo, true);
  const normalMap = mk(canvases.normal, false);
  const roughnessMap = mk(canvases.roughness, false);
  const metalnessMap = mk(canvases.metallic, false);
  const aoMap = mk(canvases.ao, false);

  return {
    albedoMap,
    normalMap,
    roughnessMap,
    metalnessMap,
    aoMap,
    dispose: () => {
      albedoMap.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
      metalnessMap.dispose();
      aoMap.dispose();
    },
  };
}

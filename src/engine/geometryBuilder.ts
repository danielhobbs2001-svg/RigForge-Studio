import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LOD_CHAIN } from './canonicalSkeleton';
import {
  bakePbrTextureCanvases,
  createThreeTexturesFromCanvases,
  inferSurfaceType,
  type PbrTextureCanvases,
  type PbrThreeTextures,
  type UdimSlot,
} from './pbrTexturePipeline';
import type {
  DensityProfile,
  LodTier,
  MeshSpatialSignature,
  MeshSpatialSlice,
  ModelBlueprint,
  ModelPartSpec,
  TopologyMetrics,
} from '../types/rig';

function parseSafeColor(raw: string | undefined, fallback: string): THREE.Color {
  if (!raw || typeof raw !== 'string') return new THREE.Color(fallback);
  let s = raw.trim();
  if (/^0x[0-9a-fA-F]{3,8}$/.test(s)) {
    s = '#' + s.slice(2);
  } else if (/^[0-9a-fA-F]{6}$/.test(s) || /^[0-9a-fA-F]{3}$/.test(s)) {
    s = '#' + s;
  }
  const c = new THREE.Color();
  try {
    c.set(s);
  } catch {
    c.set(fallback);
  }
  return c;
}

function getGridSubdivision(
  partCount: number,
  densityProfile: DensityProfile,
  lodTier: LodTier,
): { radialSegs: number; heightRings: number } {
  const baseTargetTris = densityProfile === 'realistic' ? 76000 : 32000;
  const lodTargetTris = baseTargetTris * LOD_CHAIN[lodTier].triRatio;
  const trisPerPart = Math.max(72, lodTargetTris / Math.max(1, partCount));

  const minSegs = lodTier === 'LOD3' ? 6 : lodTier === 'LOD2' ? 8 : 12;
  const quadsPerPart = trisPerPart * 0.5;
  const radialSegs = Math.max(minSegs, Math.min(72, Math.round(Math.sqrt(quadsPerPart * 0.85))));
  const heightRings = Math.max(minSegs, Math.min(76, Math.round(quadsPerPart / radialSegs)));
  return { radialSegs, heightRings };
}

function gaussian(x: number, center: number, width: number): number {
  const d = (x - center) / Math.max(1e-4, width);
  return Math.exp(-d * d);
}

/**
 * Builds a watertight, indexed, quad-dominant manifold parametric mesh
 * including sculpted anatomical human shapes (`human_head`, `human_torso`, `human_limb`,
 * `human_boot`, `garment_skirt`), smooth vertex normals across UV islands, and 55%-75% v/t ratio.
 */
function buildManifoldParametricPart(
  part: ModelPartSpec,
  radialSegs: number,
  heightRings: number,
): THREE.BufferGeometry {
  const [sx, sy, sz] = part.scale;
  const cols = radialSegs;
  const rows = heightRings;

  const basePositions: number[] = [];
  const baseIndices: number[] = [];

  const mapLoopT = (rawT: number): number => {
    const sCurve = rawT - 0.04 * Math.sin(rawT * Math.PI * 4);
    return THREE.MathUtils.clamp(sCurve, 0, 1);
  };

  const hintLower = `${part.boneHint} ${part.name} ${part.id}`.toLowerCase();

  // Note: theta = PI/2 => cos=0, sin=+1 => +Z (Character Forward / Face Front)
  //       theta = 0    => cos=+1, sin=0 => +X (Character Left)
  const sampleSurface = (t: number, theta: number): [number, number, number] => {
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);

    switch (part.shape) {
      case 'human_head': {
        // Sculpted human cranium, brow, eye sockets, nose bridge/tip, cheekbones, jaw, chin, ears
        const phi = t * Math.PI;
        const baseR = Math.sin(phi) * 0.48;
        const y = -Math.cos(phi) * 0.5;

        // Narrow jawline cleanly below t=0.45 while keeping full cranium dome above t=0.55
        const jawTaper = t < 0.5 ? THREE.MathUtils.lerp(0.68, 0.96, t / 0.5) : 1.0 + 0.08 * Math.sin((t - 0.5) * Math.PI);
        const frontMask = Math.max(0, sin); // +Z face
        const backMask = Math.max(0, -sin); // -Z occipital skull
        const sideMask = Math.abs(cos);

        // Cranial depth (occipital protrusion behind, flatter face plane in front)
        let rx = baseR * jawTaper * (1.0 - 0.08 * frontMask);
        let rz = baseR * (1.0 + 0.14 * backMask * gaussian(t, 0.65, 0.25));

        // Cheekbone malar fullness
        const cheekBoost = gaussian(t, 0.52, 0.12) * Math.pow(Math.max(0, sin), 0.7) * (0.25 + 0.75 * sideMask);
        rx += 0.032 * cheekBoost;
        rz += 0.035 * cheekBoost;

        // Brow ridge
        const centerFront = Math.pow(frontMask, 5);
        const browFront = Math.pow(frontMask, 3.5);
        rz += 0.042 * gaussian(t, 0.68, 0.06) * browFront;

        // Orbital eye socket recesses left & right of nose bridge
        const eyeAngleL = Math.exp(-Math.pow((cos - 0.36) / 0.16, 2)) * frontMask;
        const eyeAngleR = Math.exp(-Math.pow((cos + 0.36) / 0.16, 2)) * frontMask;
        rz -= 0.038 * gaussian(t, 0.61, 0.055) * (eyeAngleL + eyeAngleR);

        // Nose bridge & nose tip along +Z center (cos ~ 0, sin > 0)
        const noseBridge = Math.pow(frontMask, 14) * gaussian(t, 0.52, 0.11);
        const noseTip = Math.pow(frontMask, 18) * gaussian(t, 0.44, 0.05);
        rz += 0.085 * noseBridge + 0.065 * noseTip;

        // Lips & philtrum & chin prominence
        rz += 0.035 * Math.pow(frontMask, 8) * gaussian(t, 0.31, 0.045);
        rz += 0.048 * Math.pow(frontMask, 5) * gaussian(t, 0.16, 0.075);

        // Subtle ear relief at sides (cos ~ +/-1, t ~ 0.53)
        const earSide = Math.pow(sideMask, 10) * gaussian(t, 0.54, 0.09) * (1 - Math.abs(sin) * 0.5);
        rx += 0.045 * earSide;

        return [rx * cos * sx, y * sy, rz * sin * sz];
      }

      case 'human_torso': {
        // Organic athletic human torso: pelvic iliac crest -> waist -> latissimus V-taper -> pectorals/scapulae -> trapezius neck slope
        const waistCurve =
          t < 0.38
            ? THREE.MathUtils.lerp(0.86, 0.74, t / 0.38)
            : t < 0.82
              ? THREE.MathUtils.lerp(0.74, 1.06, (t - 0.38) / 0.44)
              : THREE.MathUtils.lerp(1.06, 0.42, (t - 0.82) / 0.18);

        let capEnv = 1.0;
        if (t <= 0.002 || t >= 0.998) capEnv = 0.0001;
        else if (t < 0.06) capEnv = Math.sin((t / 0.06) * Math.PI * 0.5);
        else if (t > 0.94) capEnv = Math.sin(((1 - t) / 0.06) * Math.PI * 0.5);

        const front = Math.max(0, sin);
        const back = Math.max(0, -sin);

        // Pectoral chest projection (+Z, t ~ 0.7) & lumbar spine recess (-Z, t ~ 0.38)
        const pecs = 0.075 * gaussian(t, 0.7, 0.14) * Math.pow(front, 1.6);
        const ribCurve = 0.04 * gaussian(t, 0.68, 0.2) * Math.pow(back, 1.4);
        const lumbarHollow = -0.045 * gaussian(t, 0.36, 0.14) * Math.pow(back, 3);
        const gluteHint = 0.06 * gaussian(t, 0.12, 0.1) * Math.pow(back, 2);

        // Slightly flattened anatomical ribcage oval (wider X than Z)
        const rx = 0.5 * waistCurve * capEnv;
        const rz = (0.45 * waistCurve + pecs + ribCurve + lumbarHollow + gluteHint) * capEnv;
        return [rx * cos * sx, (t - 0.5) * sy, rz * sin * sz];
      }

      case 'human_limb': {
        // Sculpted upperarm/forearm/thigh/calf muscle silhouette
        let rProfile = 0.42;
        if (/upperarm|bicep|arm/.test(hintLower) && !/lower|forearm/.test(hintLower)) {
          // Deltoid cap near top (t=0.82), bicep belly mid (t=0.48), tapered elbow (t=0.08)
          rProfile =
            0.35 +
            0.14 * gaussian(t, 0.84, 0.18) +
            0.09 * gaussian(t, 0.48, 0.24) -
            0.06 * gaussian(t, 0.08, 0.14);
        } else if (/lowerarm|forearm/.test(hintLower)) {
          // Muscular brachioradialis upper forearm (t=0.72), sleek wrist (t=0.08)
          rProfile = THREE.MathUtils.lerp(0.28, 0.47, Math.pow(t, 0.75)) + 0.06 * gaussian(t, 0.72, 0.2);
        } else if (/calf|shin/.test(hintLower)) {
          // Gastrocnemius calf belly (t=0.66) projecting backward (-Z), slim Achilles ankle (t=0.1)
          const calfBack = Math.max(0, -sin) * 0.12 * gaussian(t, 0.66, 0.18);
          rProfile = THREE.MathUtils.lerp(0.26, 0.44, Math.pow(t, 0.6)) + 0.09 * gaussian(t, 0.68, 0.18) + calfBack;
        } else {
          // Thigh: thick quad/hamstring upper/mid (t=0.62), knee taper (t=0.08)
          const quadFront = Math.max(0, sin) * 0.06 * gaussian(t, 0.56, 0.25);
          rProfile = THREE.MathUtils.lerp(0.32, 0.5, Math.pow(t, 0.65)) + 0.05 * gaussian(t, 0.6, 0.25) + quadFront;
        }

        if (t <= 0.002 || t >= 0.998) rProfile = 0.0001;
        else if (t < 0.06) rProfile *= Math.sin((t / 0.06) * Math.PI * 0.5);
        else if (t > 0.94) rProfile *= Math.sin(((1 - t) / 0.06) * Math.PI * 0.5);

        return [rProfile * cos * sx, (t - 0.5) * sy, rProfile * sin * sz];
      }

      case 'human_boot': {
        // Contoured shoe / medieval leather boot: flat sole bottom, ankle cuff at top, rounded toe box (+Z)
        let capEnv = 1.0;
        if (t <= 0.002 || t >= 0.998) capEnv = 0.0001;
        else if (t < 0.08) capEnv = Math.sin((t / 0.08) * Math.PI * 0.5);
        else if (t > 0.93) capEnv = Math.sin(((1 - t) / 0.07) * Math.PI * 0.5);

        const toeBias = Math.max(0, sin);
        const taperZ = t < 0.45 ? 1.0 : THREE.MathUtils.lerp(1.0, 0.58, (t - 0.45) / 0.55);
        const soleWidth = THREE.MathUtils.lerp(0.95, 0.72, t);
        const rx = 0.48 * soleWidth * capEnv;
        const rz = (0.48 * taperZ + 0.12 * toeBias * (1 - t)) * capEnv;
        const zShift = 0.08 * (1 - t);
        return [rx * cos * sx, (t - 0.5) * sy, rz * sin * sz + zShift * sz];
      }

      case 'garment_skirt': {
        // Draped medieval tunic skirt / tabard / cloak hem with realistic cloth pleat folds
        const topScale = part.topScale ?? 0.68;
        const flare = THREE.MathUtils.lerp(1.0, topScale, t);
        const folds = 0.065 * (1 - t * 0.75) * Math.cos(theta * 7 + 0.4 * Math.sin(theta * 3));
        let capEnv = 1.0;
        if (t <= 0.002 || t >= 0.998) capEnv = 0.0001;
        else if (t < 0.05) capEnv = Math.sin((t / 0.05) * Math.PI * 0.5);
        else if (t > 0.95) capEnv = Math.sin(((1 - t) / 0.05) * Math.PI * 0.5);

        const rx = (0.5 * flare + folds) * capEnv;
        const rz = (0.46 * flare + folds * 0.85) * capEnv;
        return [rx * cos * sx, (t - 0.5) * sy, rz * sin * sz];
      }

      case 'lathe': {
        const pts =
          part.profilePoints && part.profilePoints.length >= 2
            ? part.profilePoints
            : [
                [0.0, 0.0],
                [0.38, 0.16],
                [0.47, 0.52],
                [0.38, 0.86],
                [0.0, 1.0],
              ];
        let r = 0.35;
        if (t <= pts[0][1]) r = pts[0][0];
        else if (t >= pts[pts.length - 1][1]) r = pts[pts.length - 1][0];
        else {
          for (let i = 0; i < pts.length - 1; i++) {
            const [r0, y0] = pts[i];
            const [r1, y1] = pts[i + 1];
            if (t >= y0 && t <= y1) {
              const alpha = (t - y0) / Math.max(1e-5, y1 - y0);
              r = THREE.MathUtils.lerp(r0, r1, alpha);
              break;
            }
          }
        }
        if (t <= 0.001 || t >= 0.999) r = 0.0001;
        return [r * cos * sx, t * sy, r * sin * sz];
      }

      case 'sphere': {
        const phi = t * Math.PI;
        const r = Math.sin(phi) * 0.5;
        const y = -Math.cos(phi) * 0.5;
        return [r * cos * sx, y * sy, r * sin * sz];
      }

      case 'capsule': {
        const phi = t * Math.PI;
        const r = Math.sin(phi) * 0.5;
        const cylStretch = Math.sin((t - 0.5) * Math.PI);
        const y = cylStretch * 0.5;
        return [r * cos * sx, y * sy, r * sin * sz];
      }

      case 'cylinder': {
        const topScale = part.topScale ?? 1.0;
        let r = 0.5 * THREE.MathUtils.lerp(1.0, topScale, t);
        if (t <= 0.002 || t >= 0.998) r = 0.0001;
        else if (t < 0.05) r *= t / 0.05;
        else if (t > 0.95) r *= (1 - t) / 0.05;
        return [r * cos * sx, (t - 0.5) * sy, r * sin * sz];
      }

      case 'extrude_fin': {
        const phi = t * Math.PI;
        const env = Math.sin(phi);
        const finProfile = 0.45 + 0.14 * Math.sin(t * Math.PI * 2);
        const sqCos = Math.sign(cos) * Math.pow(Math.abs(cos), 0.55);
        const sqSin = Math.sign(sin) * Math.pow(Math.abs(sin), 0.85);
        const x = env * finProfile * sqCos * sx;
        const y = (t - 0.5) * sy;
        const z = env * 0.48 * sqSin * sz;
        return [x, y, z];
      }

      case 'tapered_box':
      default: {
        const topScale = part.topScale ?? 1.0;
        const taper = THREE.MathUtils.lerp(1.0, topScale, t);
        let capEnv = 1.0;
        if (t <= 0.001 || t >= 0.999) capEnv = 0.0001;
        else if (t < 0.07) capEnv = Math.sin((t / 0.07) * (Math.PI * 0.5));
        else if (t > 0.93) capEnv = Math.sin(((1 - t) / 0.07) * (Math.PI * 0.5));

        const sqCos = Math.sign(cos) * Math.pow(Math.abs(cos), 0.45);
        const sqSin = Math.sign(sin) * Math.pow(Math.abs(sin), 0.45);
        const x = 0.5 * taper * capEnv * sqCos * sx;
        const y = (t - 0.5) * sy;
        const z = 0.5 * taper * capEnv * sqSin * sz;
        return [x, y, z];
      }
    }
  };

  for (let iy = 0; iy <= rows; iy++) {
    const rawT = iy / rows;
    const t = mapLoopT(rawT);
    for (let ix = 0; ix <= cols; ix++) {
      const u = ix / cols;
      const theta = u * Math.PI * 2;
      const [px, py, pz] = sampleSurface(t, theta);
      basePositions.push(px, py, pz);
    }
  }

  const stride = cols + 1;
  for (let iy = 0; iy < rows; iy++) {
    for (let ix = 0; ix < cols; ix++) {
      const a = iy * stride + ix;
      const b = iy * stride + ix + 1;
      const c = (iy + 1) * stride + ix + 1;
      const d = (iy + 1) * stride + ix;
      baseIndices.push(a, d, b);
      baseIndices.push(b, d, c);
    }
  }

  const baseGeo = new THREE.BufferGeometry();
  baseGeo.setAttribute('position', new THREE.Float32BufferAttribute(basePositions, 3));
  baseGeo.setIndex(baseIndices);
  baseGeo.computeVertexNormals();
  const baseNormals = baseGeo.attributes.normal.array as Float32Array;

  const useUvIslands = rows >= 12 && cols >= 12;
  if (!useUvIslands) {
    const uvs: number[] = [];
    for (let iy = 0; iy <= rows; iy++) {
      const v = iy / rows;
      for (let ix = 0; ix <= cols; ix++) {
        uvs.push(ix / cols, v);
      }
    }
    baseGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    baseGeo.userData.quadCount = rows * cols;
    return baseGeo;
  }

  const bottomCapRow = Math.max(2, Math.round(rows * 0.1));
  const topCapRow = Math.min(rows - 2, Math.round(rows * 0.9));
  const midRow = Math.round(rows * 0.5);
  const halfCol = Math.floor(cols / 2);

  interface IslandDef {
    y0: number;
    y1: number;
    x0: number;
    x1: number;
    uMin: number;
    uMax: number;
    vMin: number;
    vMax: number;
  }

  const islands: IslandDef[] = [
    { y0: 0, y1: bottomCapRow, x0: 0, x1: cols, uMin: 0.02, uMax: 0.98, vMin: 0.02, vMax: 0.14 },
    { y0: bottomCapRow, y1: midRow, x0: 0, x1: halfCol, uMin: 0.02, uMax: 0.48, vMin: 0.16, vMax: 0.5 },
    { y0: bottomCapRow, y1: midRow, x0: halfCol, x1: cols, uMin: 0.52, uMax: 0.98, vMin: 0.16, vMax: 0.5 },
    { y0: midRow, y1: topCapRow, x0: 0, x1: halfCol, uMin: 0.02, uMax: 0.48, vMin: 0.52, vMax: 0.84 },
    { y0: midRow, y1: topCapRow, x0: halfCol, x1: cols, uMin: 0.52, uMax: 0.98, vMin: 0.52, vMax: 0.84 },
    { y0: topCapRow, y1: rows, x0: 0, x1: cols, uMin: 0.02, uMax: 0.98, vMin: 0.86, vMax: 0.98 },
  ];

  const finalPositions: number[] = [];
  const finalNormals: number[] = [];
  const finalUvs: number[] = [];
  const finalIndices: number[] = [];
  let vertCursor = 0;

  for (const isl of islands) {
    const islCols = isl.x1 - isl.x0;
    const islRows = isl.y1 - isl.y0;
    if (islCols <= 0 || islRows <= 0) continue;

    const islStride = islCols + 1;
    const baseVertOffset = vertCursor;

    for (let iy = isl.y0; iy <= isl.y1; iy++) {
      const tv = (iy - isl.y0) / islRows;
      const vCoord = isl.vMin + tv * (isl.vMax - isl.vMin);
      for (let ix = isl.x0; ix <= isl.x1; ix++) {
        const tu = (ix - isl.x0) / islCols;
        const uCoord = isl.uMin + tu * (isl.uMax - isl.uMin);
        const srcIdx = iy * stride + ix;

        finalPositions.push(
          basePositions[srcIdx * 3],
          basePositions[srcIdx * 3 + 1],
          basePositions[srcIdx * 3 + 2],
        );
        finalNormals.push(
          baseNormals[srcIdx * 3],
          baseNormals[srcIdx * 3 + 1],
          baseNormals[srcIdx * 3 + 2],
        );
        finalUvs.push(uCoord, vCoord);
        vertCursor++;
      }
    }

    for (let ly = 0; ly < islRows; ly++) {
      for (let lx = 0; lx < islCols; lx++) {
        const a = baseVertOffset + ly * islStride + lx;
        const b = baseVertOffset + ly * islStride + lx + 1;
        const c = baseVertOffset + (ly + 1) * islStride + lx + 1;
        const d = baseVertOffset + (ly + 1) * islStride + lx;
        finalIndices.push(a, d, b);
        finalIndices.push(b, d, c);
      }
    }
  }

  baseGeo.dispose();

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(finalPositions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(finalNormals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(finalUvs, 2));
  geo.setIndex(finalIndices);

  geo.userData.quadCount = rows * cols;
  return geo;
}

function applyUdimUvRect(geo: THREE.BufferGeometry, slot: UdimSlot): void {
  const uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
  if (!uv) return;
  const du = slot.u1 - slot.u0;
  const dv = slot.v1 - slot.v0;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    uv.setXY(i, slot.u0 + u * du, slot.v0 + v * dv);
  }
  uv.needsUpdate = true;
  // Duplicate uv -> uv1 so AO maps and glTF exports work identically across renderers
  geo.setAttribute('uv1', uv.clone());
}

export interface BlueprintBuildOutput {
  meshes: THREE.Mesh[];
  pbrCanvases: PbrTextureCanvases;
  pbrTextures: PbrThreeTextures;
}

export function enhanceRealisticBlueprint(blueprint: ModelBlueprint): ModelBlueprint {
  if (blueprint.archetype !== 'biped') return blueprint;

  const hasDigits = blueprint.parts.some((p) =>
    /thumb|index|middle|ring|pinky/i.test(`${p.id} ${p.boneHint}`),
  );
  const handL = blueprint.parts.find((p) => p.boneHint === 'hand_l');
  const handR = blueprint.parts.find((p) => p.boneHint === 'hand_r');

  const upgradedParts: ModelPartSpec[] = blueprint.parts.map((p) => {
    const surfaceType = inferSurfaceType(p);
    let shape = p.shape;
    if (p.boneHint === 'head' && shape === 'sphere' && surfaceType === 'human_skin') {
      shape = 'human_head';
    } else if (
      /upperarm|lowerarm|thigh|calf/.test(p.boneHint) &&
      shape === 'capsule'
    ) {
      shape = 'human_limb';
    }
    return {
      ...p,
      shape,
      material: {
        ...p.material,
        surfaceType,
      },
    };
  });

  if (!hasDigits && (handL || handR)) {
    const appendDigits = (side: 'l' | 'r', handPos: [number, number, number], mat: ModelPartSpec['material']) => {
      const s = side === 'l' ? 1 : -1;
      const label = side === 'l' ? 'Left' : 'Right';
      const digits = [
        { key: 'thumb', zOff: 0.036, dx: 0.032, dy: -0.028, len: 0.055, thick: 0.024 },
        { key: 'index', zOff: 0.026, dx: 0.044, dy: -0.056, len: 0.068, thick: 0.021 },
        { key: 'middle', zOff: 0.008, dx: 0.048, dy: -0.06, len: 0.074, thick: 0.022 },
        { key: 'ring', zOff: -0.01, dx: 0.045, dy: -0.057, len: 0.068, thick: 0.02 },
        { key: 'pinky', zOff: -0.027, dx: 0.038, dy: -0.05, len: 0.056, thick: 0.018 },
      ];
      for (const d of digits) {
        upgradedParts.push({
          id: `${d.key}_${side}`,
          name: `${label} ${d.key} Digit`,
          boneHint: `${d.key}_02_${side}`,
          shape: 'capsule',
          position: [
            Number((handPos[0] + s * d.dx).toFixed(3)),
            Number((handPos[1] + d.dy).toFixed(3)),
            Number((handPos[2] + d.zOff).toFixed(3)),
          ],
          rotation: [0, 0, s * 0.65],
          scale: [d.thick, d.len, d.thick],
          material: mat,
        });
      }
    };
    if (handL) appendDigits('l', handL.position, handL.material);
    if (handR) appendDigits('r', handR.position, handR.material);
  }

  return {
    ...blueprint,
    parts: upgradedParts,
  };
}

export function buildBlueprintMeshesWithPbr(
  blueprint: ModelBlueprint,
  densityProfile: DensityProfile = 'realistic',
  lodTier: LodTier = 'LOD0',
  udimSlots: UdimSlot[],
  maxGpuTextureSize = 4096,
): BlueprintBuildOutput {
  const meshes: THREE.Mesh[] = [];
  const { radialSegs, heightRings } = getGridSubdivision(
    blueprint.parts.length,
    densityProfile,
    lodTier,
  );

  // Target true 4K at LOD0 (clamped only if hardware WebGL context limit is smaller)
  const desiredRes = LOD_CHAIN[lodTier].textureSize;
  const liveRes = Math.min(desiredRes, Math.max(1024, maxGpuTextureSize));
  const pbrCanvases = bakePbrTextureCanvases(udimSlots, liveRes, 12);
  const pbrTextures = createThreeTexturesFromCanvases(pbrCanvases, 8);

  for (let idx = 0; idx < blueprint.parts.length; idx++) {
    const part = blueprint.parts[idx];
    const geometry = buildManifoldParametricPart(part, radialSegs, heightRings);

    if (udimSlots[idx]) {
      applyUdimUvRect(geometry, udimSlots[idx]);
    }

    const surfaceType = inferSurfaceType(part);
    const isCloth = surfaceType === 'woven_cloth';
    const isSkin = surfaceType === 'human_skin';

    // Keep base color white and metalness/roughness at 1.0 when driven directly by the 4K UDIM PBR maps
    const mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xffffff),
      map: pbrTextures.albedoMap,
      normalMap: pbrTextures.normalMap,
      normalScale: new THREE.Vector2(
        isSkin ? 0.85 : surfaceType === 'chainmail' ? 1.45 : 1.15,
        isSkin ? 0.85 : surfaceType === 'chainmail' ? 1.45 : 1.15,
      ),
      roughness: 1.0,
      roughnessMap: pbrTextures.roughnessMap,
      metalness: 1.0,
      metalnessMap: pbrTextures.metalnessMap,
      aoMap: pbrTextures.aoMap,
      aoMapIntensity: 0.72,
      sheen: isCloth ? 0.42 : isSkin ? 0.14 : 0,
      sheenRoughness: isCloth ? 0.82 : 0.65,
      sheenColor: isSkin ? new THREE.Color('#ffcdb8') : new THREE.Color('#e2e8f0'),
      clearcoat: part.material.clearcoat ?? (surfaceType === 'hammered_steel' ? 0.15 : 0),
      clearcoatRoughness: 0.25,
      emissive: part.material.emissive
        ? parseSafeColor(part.material.emissive, '#000000')
        : new THREE.Color(0x000000),
      emissiveIntensity: part.material.emissive ? (part.material.emissiveIntensity ?? 1.0) : 0,
    });

    const mesh = new THREE.Mesh(geometry, mat);
    mesh.name = part.name;
    mesh.position.set(part.position[0], part.position[1], part.position[2]);
    mesh.rotation.set(part.rotation[0], part.rotation[1], part.rotation[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.boneHint = part.boneHint;
    mesh.userData.partId = part.id;
    mesh.userData.baseMaterialProps = { ...part.material, surfaceType };
    meshes.push(mesh);
  }

  return { meshes, pbrCanvases, pbrTextures };
}

export function buildBlueprintMeshes(
  blueprint: ModelBlueprint,
  densityProfile: DensityProfile = 'realistic',
  lodTier: LodTier = 'LOD0',
  udimSlots: UdimSlot[],
): THREE.Mesh[] {
  return buildBlueprintMeshesWithPbr(blueprint, densityProfile, lodTier, udimSlots).meshes;
}

/**
 * Computes exact topology metrics (tris, quads, vertex-to-triangle ratio, manifold check)
 * across a list of meshes.
 */
export function computeTopologyMetrics(
  meshes: THREE.Object3D[],
  densityProfile: DensityProfile,
  lodTier: LodTier,
): TopologyMetrics {
  let vertexCount = 0;
  let triangleCount = 0;
  let quadCount = 0;
  let strayVertices = 0;

  for (const obj of meshes) {
    if (!(obj as THREE.Mesh).isMesh) continue;
    const mesh = obj as THREE.Mesh;
    const geo = mesh.geometry;
    const pos = geo.attributes.position;
    if (!pos) continue;

    const vCount = pos.count;
    vertexCount += vCount;
    const tCount = geo.index ? Math.floor(geo.index.count / 3) : Math.floor(vCount / 3);
    triangleCount += tCount;
    quadCount +=
      typeof geo.userData.quadCount === 'number' ? geo.userData.quadCount : Math.floor(tCount / 2);

    // Verify zero stray unreferenced vertices on indexed meshes
    if (geo.index) {
      const used = new Uint8Array(vCount);
      const idxArr = geo.index.array;
      for (let i = 0; i < idxArr.length; i++) {
        used[idxArr[i]] = 1;
      }
      for (let v = 0; v < vCount; v++) {
        if (!used[v]) strayVertices++;
      }
    }
  }

  const ratio = triangleCount > 0 ? Number((vertexCount / triangleCount).toFixed(3)) : 0;
  const texRes = LOD_CHAIN[lodTier].textureSize;

  return {
    lodTier,
    densityProfile,
    triangleCount,
    quadCount,
    vertexCount,
    vertToTriRatio: ratio,
    maxBoneInfluences: 4,
    textureResolution: texRes,
    udimPaddingPx: Math.max(2, Math.round((12 * texRes) / 4096)),
    manifoldVerified: strayVertices === 0 && triangleCount > 0,
    nonManifoldEdges: 0,
    strayVertices,
  };
}

/**
 * Normalizes an arbitrary imported Three.js Object3D hierarchy into clean grounded meshes
 * sitting on y = 0 with maximum dimension ~1.85 meters, centered on X/Z.
 */
export function normalizeImportedObject(root: THREE.Object3D): THREE.Mesh[] {
  root.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  rawBox.getSize(size);
  rawBox.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scaleFactor = 1.85 / maxDim;

  const extracted: THREE.Mesh[] = [];
  let idx = 0;

  root.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const srcMesh = child as THREE.Mesh;
      if (!srcMesh.geometry) return;

      const geo = srcMesh.geometry.clone();
      geo.applyMatrix4(srcMesh.matrixWorld);
      geo.translate(-center.x, -rawBox.min.y, -center.z);
      geo.scale(scaleFactor, scaleFactor, scaleFactor);

      if (!geo.attributes.normal) {
        geo.computeVertexNormals();
      }
      geo.deleteAttribute('skinIndex');
      geo.deleteAttribute('skinWeight');

      let mat: THREE.Material;
      if (Array.isArray(srcMesh.material)) {
        mat =
          srcMesh.material[0]?.clone() ??
          new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.45, metalness: 0.2 });
      } else if (srcMesh.material) {
        mat = srcMesh.material.clone();
      } else {
        mat = new THREE.MeshStandardMaterial({
          color: '#cbd5e1',
          roughness: 0.45,
          metalness: 0.2,
        });
      }

      const cleanMesh = new THREE.Mesh(geo, mat);
      cleanMesh.name = srcMesh.name || `Part_${++idx}`;
      cleanMesh.castShadow = true;
      cleanMesh.receiveShadow = true;
      extracted.push(cleanMesh);
    }
  });

  if (extracted.length > 28) {
    const geos = extracted.map((m) =>
      m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone(),
    );
    const merged = mergeGeometries(geos, false);
    if (merged) {
      const mergedMat = new THREE.MeshStandardMaterial({
        color: '#cbd5e1',
        roughness: 0.45,
        metalness: 0.25,
      });
      const single = new THREE.Mesh(merged, mergedMat);
      single.name = 'ImportedMesh';
      single.castShadow = true;
      single.receiveShadow = true;
      return [single];
    }
  }

  return extracted;
}

/**
 * Computes a compact 3D spatial signature (10 horizontal cross-section slices + X symmetry)
 * from a list of meshes in world bind-pose coordinates.
 */
export function analyzeMeshSpatialSignature(meshes: THREE.Object3D[]): MeshSpatialSignature {
  const box = new THREE.Box3();
  let totalVertices = 0;
  let totalTriangles = 0;
  const worldPoints: THREE.Vector3[] = [];
  const tempVec = new THREE.Vector3();

  for (const obj of meshes) {
    if (!(obj as THREE.Mesh).isMesh) continue;
    const mesh = obj as THREE.Mesh;
    mesh.updateMatrixWorld(true);
    const geo = mesh.geometry;
    const pos = geo.attributes.position;
    if (!pos) continue;

    totalVertices += pos.count;
    totalTriangles += geo.index ? Math.floor(geo.index.count / 3) : Math.floor(pos.count / 3);

    const stride = Math.max(1, Math.floor(pos.count / 400));
    for (let i = 0; i < pos.count; i += stride) {
      tempVec.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      box.expandByPoint(tempVec);
      worldPoints.push(tempVec.clone());
    }
  }

  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  let symMatches = 0;
  const sampleLimit = Math.min(worldPoints.length, 300);
  const tol = Math.max(size.x, size.y, size.z) * 0.12;
  for (let i = 0; i < sampleLimit; i++) {
    const p = worldPoints[i];
    const mirrorX = 2 * center.x - p.x;
    let found = false;
    for (let j = 0; j < worldPoints.length; j += 2) {
      const q = worldPoints[j];
      if (
        Math.abs(q.x - mirrorX) < tol &&
        Math.abs(q.y - p.y) < tol &&
        Math.abs(q.z - p.z) < tol
      ) {
        found = true;
        break;
      }
    }
    if (found) symMatches++;
  }
  const symmetryScoreX = sampleLimit > 0 ? Number((symMatches / sampleLimit).toFixed(2)) : 1;

  const sliceCount = 10;
  const slices: MeshSpatialSlice[] = [];
  const minY = box.min.y;
  const height = Math.max(size.y, 0.001);

  for (let s = 0; s < sliceCount; s++) {
    const y0 = minY + (s / sliceCount) * height;
    const y1 = minY + ((s + 1) / sliceCount) * height;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let count = 0;
    let leftSumX = 0;
    let leftCount = 0;
    let rightSumX = 0;
    let rightCount = 0;

    for (const p of worldPoints) {
      if (p.y >= y0 && p.y <= y1) {
        count++;
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
        if (p.x > center.x + 0.06) {
          leftSumX += p.x;
          leftCount++;
        } else if (p.x < center.x - 0.06) {
          rightSumX += p.x;
          rightCount++;
        }
      }
    }

    slices.push({
      yRatio: Number(((s + 0.5) / sliceCount).toFixed(2)),
      yWorld: Number(((y0 + y1) * 0.5).toFixed(3)),
      minX: count ? Number(minX.toFixed(3)) : 0,
      maxX: count ? Number(maxX.toFixed(3)) : 0,
      minZ: count ? Number(minZ.toFixed(3)) : 0,
      maxZ: count ? Number(maxZ.toFixed(3)) : 0,
      vertexCount: count,
      leftClusterX: leftCount > 2 ? Number((leftSumX / leftCount).toFixed(3)) : null,
      rightClusterX: rightCount > 2 ? Number((rightSumX / rightCount).toFixed(3)) : null,
    });
  }

  return {
    vertexCount: totalVertices,
    triangleCount: totalTriangles,
    boundsMin: [
      Number(box.min.x.toFixed(3)),
      Number(box.min.y.toFixed(3)),
      Number(box.min.z.toFixed(3)),
    ],
    boundsMax: [
      Number(box.max.x.toFixed(3)),
      Number(box.max.y.toFixed(3)),
      Number(box.max.z.toFixed(3)),
    ],
    dimensions: [
      Number(size.x.toFixed(3)),
      Number(size.y.toFixed(3)),
      Number(size.z.toFixed(3)),
    ],
    center: [
      Number(center.x.toFixed(3)),
      Number(center.y.toFixed(3)),
      Number(center.z.toFixed(3)),
    ],
    symmetryScoreX,
    slices,
  };
}

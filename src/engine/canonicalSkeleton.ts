import type { BoneSpec, LodSpec, LodTier, RigArchetype, RigSpec } from '../types/rig';

export const LOD_CHAIN: Record<LodTier, LodSpec> = {
  LOD0: {
    tier: 'LOD0',
    distanceRange: '0–10m',
    triRatio: 1.0,
    textureSize: 4096,
    includeFingersAndTwists: true,
    coreOnly: false,
  },
  LOD1: {
    tier: 'LOD1',
    distanceRange: '10–25m',
    triRatio: 0.5,
    textureSize: 2048,
    includeFingersAndTwists: true,
    coreOnly: false,
  },
  LOD2: {
    tier: 'LOD2',
    distanceRange: '25–50m',
    triRatio: 0.2,
    textureSize: 1024,
    includeFingersAndTwists: false,
    coreOnly: false,
  },
  LOD3: {
    tier: 'LOD3',
    distanceRange: '50m+',
    triRatio: 0.08,
    textureSize: 512,
    includeFingersAndTwists: false,
    coreOnly: true,
  },
};

function lerp3(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [
    Number((a[0] + (b[0] - a[0]) * t).toFixed(4)),
    Number((a[1] + (b[1] - a[1]) * t).toFixed(4)),
    Number((a[2] + (b[2] - a[2]) * t).toFixed(4)),
  ];
}

/**
 * Generates the exact 67-bone UE5 Manny/Quinn & Mixamo compatible A-Pose skeleton:
 * - Root & Core (7): root, pelvis, spine_01, spine_02, spine_03, neck_01, head
 * - Arms (8): clavicle_l/r, upperarm_l/r, lowerarm_l/r, hand_l/r
 * - Fingers (30): thumb/index/middle/ring/pinky 01-03_l/r
 * - Legs (8): thigh_l/r, calf_l/r, foot_l/r, ball_l/r
 * - Twist Bones (8): upperarm_twist_01_l/r, lowerarm_twist_01_l/r, thigh_twist_01_l/r, calf_twist_01_l/r
 * - IK Helper Bones (6): ik_foot_root, ik_foot_l, ik_foot_r, ik_hand_root, ik_hand_gun, ik_hand_l
 * Total = 67 bones.
 */
export function buildCanonical67Skeleton(
  archetype: RigArchetype = 'biped',
  heightMeters = 1.82,
  overrides?: Partial<Record<string, [number, number, number]>>,
): RigSpec {
  const s = heightMeters / 1.82;
  const p = (name: string, def: [number, number, number]): [number, number, number] =>
    overrides?.[name] ?? [
      Number((def[0] * s).toFixed(4)),
      Number((def[1] * s).toFixed(4)),
      Number((def[2] * s).toFixed(4)),
    ];

  // Clean A-Pose (~45° arm downward angle from horizontal)
  const pelvisPos = p('pelvis', [0, 0.96, 0]);
  const spine1Pos = p('spine_01', [0, 1.07, 0]);
  const spine2Pos = p('spine_02', [0, 1.22, 0.01]);
  const spine3Pos = p('spine_03', [0, 1.38, 0.01]);
  const neckPos = p('neck_01', [0, 1.52, 0.01]);
  const headPos = p('head', [0, 1.64, 0.02]);

  const clavL = p('clavicle_l', [0.06, 1.44, 0.01]);
  const clavR = p('clavicle_r', [-0.06, 1.44, 0.01]);
  const uArmL = p('upperarm_l', [0.19, 1.43, 0]);
  const uArmR = p('upperarm_r', [-0.19, 1.43, 0]);
  // 45° A-pose arm descent
  const lArmL = p('lowerarm_l', [0.39, 1.23, -0.01]);
  const lArmR = p('lowerarm_r', [-0.39, 1.23, -0.01]);
  const handL = p('hand_l', [0.57, 1.05, 0.03]);
  const handR = p('hand_r', [-0.57, 1.05, 0.03]);

  const thighL = p('thigh_l', [0.11, 0.91, 0]);
  const thighR = p('thigh_r', [-0.11, 0.91, 0]);
  const calfL = p('calf_l', [0.115, 0.5, 0]);
  const calfR = p('calf_r', [-0.115, 0.5, 0]);
  const footL = p('foot_l', [0.12, 0.09, -0.01]);
  const footR = p('foot_r', [-0.12, 0.09, -0.01]);
  const ballL = p('ball_l', [0.12, 0.025, 0.11]);
  const ballR = p('ball_r', [-0.12, 0.025, 0.11]);

  const bones: BoneSpec[] = [
    // 1. Root & Core (7 bones)
    { name: 'root', parent: null, worldPosition: [0, 0, 0], influenceRadius: 0.1, role: 'root', side: 'center', deformable: false },
    { name: 'pelvis', parent: 'root', worldPosition: pelvisPos, influenceRadius: 0.28, role: 'pelvis', side: 'center', deformable: true },
    { name: 'spine_01', parent: 'pelvis', worldPosition: spine1Pos, influenceRadius: 0.25, role: 'spine', side: 'center', deformable: true },
    { name: 'spine_02', parent: 'spine_01', worldPosition: spine2Pos, influenceRadius: 0.27, role: 'spine', side: 'center', deformable: true },
    { name: 'spine_03', parent: 'spine_02', worldPosition: spine3Pos, influenceRadius: 0.31, role: 'chest', side: 'center', deformable: true },
    { name: 'neck_01', parent: 'spine_03', worldPosition: neckPos, influenceRadius: 0.14, role: 'neck', side: 'center', deformable: true },
    { name: 'head', parent: 'neck_01', worldPosition: headPos, influenceRadius: 0.24, role: 'head', side: 'center', deformable: true },

    // 2. Arms (8 bones)
    { name: 'clavicle_l', parent: 'spine_03', worldPosition: clavL, influenceRadius: 0.16, role: 'clavicle', side: 'left', deformable: true },
    { name: 'upperarm_l', parent: 'clavicle_l', worldPosition: uArmL, influenceRadius: 0.17, role: 'upper_arm', side: 'left', deformable: true },
    { name: 'lowerarm_l', parent: 'upperarm_l', worldPosition: lArmL, influenceRadius: 0.14, role: 'forearm', side: 'left', deformable: true },
    { name: 'hand_l', parent: 'lowerarm_l', worldPosition: handL, influenceRadius: 0.11, role: 'hand', side: 'left', deformable: true },

    { name: 'clavicle_r', parent: 'spine_03', worldPosition: clavR, influenceRadius: 0.16, role: 'clavicle', side: 'right', deformable: true },
    { name: 'upperarm_r', parent: 'clavicle_r', worldPosition: uArmR, influenceRadius: 0.17, role: 'upper_arm', side: 'right', deformable: true },
    { name: 'lowerarm_r', parent: 'upperarm_r', worldPosition: lArmR, influenceRadius: 0.14, role: 'forearm', side: 'right', deformable: true },
    { name: 'hand_r', parent: 'lowerarm_r', worldPosition: handR, influenceRadius: 0.11, role: 'hand', side: 'right', deformable: true },

    // 3. Twist Bones (8 bones)
    { name: 'upperarm_twist_01_l', parent: 'upperarm_l', worldPosition: lerp3(uArmL, lArmL, 0.5), influenceRadius: 0.14, role: 'twist', side: 'left', deformable: true },
    { name: 'lowerarm_twist_01_l', parent: 'lowerarm_l', worldPosition: lerp3(lArmL, handL, 0.5), influenceRadius: 0.12, role: 'twist', side: 'left', deformable: true },
    { name: 'upperarm_twist_01_r', parent: 'upperarm_r', worldPosition: lerp3(uArmR, lArmR, 0.5), influenceRadius: 0.14, role: 'twist', side: 'right', deformable: true },
    { name: 'lowerarm_twist_01_r', parent: 'lowerarm_r', worldPosition: lerp3(lArmR, handR, 0.5), influenceRadius: 0.12, role: 'twist', side: 'right', deformable: true },

    // 4. Legs (8 bones) + Leg Twist Bones (4 bones)
    { name: 'thigh_l', parent: 'pelvis', worldPosition: thighL, influenceRadius: 0.21, role: 'thigh', side: 'left', deformable: true },
    { name: 'thigh_twist_01_l', parent: 'thigh_l', worldPosition: lerp3(thighL, calfL, 0.5), influenceRadius: 0.18, role: 'twist', side: 'left', deformable: true },
    { name: 'calf_l', parent: 'thigh_l', worldPosition: calfL, influenceRadius: 0.17, role: 'shin', side: 'left', deformable: true },
    { name: 'calf_twist_01_l', parent: 'calf_l', worldPosition: lerp3(calfL, footL, 0.5), influenceRadius: 0.15, role: 'twist', side: 'left', deformable: true },
    { name: 'foot_l', parent: 'calf_l', worldPosition: footL, influenceRadius: 0.14, role: 'foot', side: 'left', deformable: true },
    { name: 'ball_l', parent: 'foot_l', worldPosition: ballL, influenceRadius: 0.12, role: 'ball', side: 'left', deformable: true },

    { name: 'thigh_r', parent: 'pelvis', worldPosition: thighR, influenceRadius: 0.21, role: 'thigh', side: 'right', deformable: true },
    { name: 'thigh_twist_01_r', parent: 'thigh_r', worldPosition: lerp3(thighR, calfR, 0.5), influenceRadius: 0.18, role: 'twist', side: 'right', deformable: true },
    { name: 'calf_r', parent: 'thigh_r', worldPosition: calfR, influenceRadius: 0.17, role: 'shin', side: 'right', deformable: true },
    { name: 'calf_twist_01_r', parent: 'calf_r', worldPosition: lerp3(calfR, footR, 0.5), influenceRadius: 0.15, role: 'twist', side: 'right', deformable: true },
    { name: 'foot_r', parent: 'calf_r', worldPosition: footR, influenceRadius: 0.14, role: 'foot', side: 'right', deformable: true },
    { name: 'ball_r', parent: 'foot_r', worldPosition: ballR, influenceRadius: 0.12, role: 'ball', side: 'right', deformable: true },
  ];

  // 5. Fingers (30 bones: 5 digits * 3 phalanges * 2 sides)
  const fingerDefs: { name: string; zOffset: number; reach: number; palmDrop: number }[] = [
    { name: 'thumb', zOffset: 0.038, reach: 0.025, palmDrop: -0.025 },
    { name: 'index', zOffset: 0.026, reach: 0.042, palmDrop: -0.045 },
    { name: 'middle', zOffset: 0.008, reach: 0.046, palmDrop: -0.048 },
    { name: 'ring', zOffset: -0.01, reach: 0.043, palmDrop: -0.046 },
    { name: 'pinky', zOffset: -0.027, reach: 0.036, palmDrop: -0.042 },
  ];

  for (const side of ['l', 'r'] as const) {
    const signX = side === 'l' ? 1 : -1;
    const hPos = side === 'l' ? handL : handR;
    const handName = `hand_${side}`;
    const fullSide = side === 'l' ? 'left' : 'right';

    for (const f of fingerDefs) {
      let parentName = handName;
      for (let seg = 1; seg <= 3; seg++) {
        const bName = `${f.name}_0${seg}_${side}`;
        const t = seg * 0.32;
        const pos: [number, number, number] = [
          Number((hPos[0] + signX * f.reach * t).toFixed(4)),
          Number((hPos[1] + f.palmDrop * (0.65 + t * 0.7)).toFixed(4)),
          Number((hPos[2] + f.zOffset).toFixed(4)),
        ];
        bones.push({
          name: bName,
          parent: parentName,
          worldPosition: pos,
          influenceRadius: 0.045,
          role: 'finger',
          side: fullSide,
          deformable: true,
        });
        parentName = bName;
      }
    }
  }

  // 6. IK Helper Bones (6 bones)
  bones.push(
    { name: 'ik_foot_root', parent: 'root', worldPosition: [0, 0, 0], influenceRadius: 0.05, role: 'ik_helper', side: 'center', deformable: false },
    { name: 'ik_foot_l', parent: 'ik_foot_root', worldPosition: footL, influenceRadius: 0.05, role: 'ik_helper', side: 'left', deformable: false },
    { name: 'ik_foot_r', parent: 'ik_foot_root', worldPosition: footR, influenceRadius: 0.05, role: 'ik_helper', side: 'right', deformable: false },
    { name: 'ik_hand_root', parent: 'root', worldPosition: [0, 0, 0], influenceRadius: 0.05, role: 'ik_helper', side: 'center', deformable: false },
    { name: 'ik_hand_gun', parent: 'ik_hand_root', worldPosition: handR, influenceRadius: 0.05, role: 'ik_helper', side: 'right', deformable: false },
    { name: 'ik_hand_l', parent: 'ik_hand_gun', worldPosition: handL, influenceRadius: 0.05, role: 'ik_helper', side: 'left', deformable: false },
  );

  return {
    archetype,
    symmetryAxis: 'x',
    standard: 'ue5_67',
    bindPose: 'a_pose',
    confidenceNote: 'UE5 / Mixamo Canonical 67-Bone A-Pose Rig (Twist + Finger + IK Helpers)',
    bones,
  };
}

/**
 * Filters a RigSpec to the active LOD tier (LOD0/1 = 67 bones, LOD2 = drops fingers & twists, LOD3 = core spine & limbs only)
 * and returns a fallback bone remapping dictionary so vertex weights transfer cleanly to parent bones.
 */
export function filterRigForLod(
  rigSpec: RigSpec,
  lodTier: LodTier,
): { rig: RigSpec; remapBoneName: Record<string, string> } {
  const spec = LOD_CHAIN[lodTier];
  const remapBoneName: Record<string, string> = {};

  if (!spec.coreOnly && spec.includeFingersAndTwists) {
    for (const b of rigSpec.bones) {
      remapBoneName[b.name] = b.name;
    }
    return { rig: rigSpec, remapBoneName };
  }

  const byName = new Map(rigSpec.bones.map((b) => [b.name, b]));
  const kept: BoneSpec[] = [];

  const isKept = (b: BoneSpec): boolean => {
    if (!spec.includeFingersAndTwists && (b.role === 'finger' || b.role === 'twist')) {
      return false;
    }
    if (spec.coreOnly) {
      if (
        b.role === 'finger' ||
        b.role === 'twist' ||
        b.role === 'ik_helper' ||
        b.role === 'clavicle' ||
        b.role === 'ball' ||
        b.name === 'spine_02'
      ) {
        return false;
      }
    }
    return true;
  };

  const keptNames = new Set(rigSpec.bones.filter(isKept).map((b) => b.name));

  for (const b of rigSpec.bones) {
    // Walk up parent chain until we find a kept ancestor
    let cursor: BoneSpec | undefined = b;
    while (cursor && !keptNames.has(cursor.name)) {
      cursor = cursor.parent ? byName.get(cursor.parent) : undefined;
    }
    const targetName = cursor ? cursor.name : rigSpec.bones[0]?.name || 'root';
    remapBoneName[b.name] = targetName;

    if (keptNames.has(b.name)) {
      let parentName = b.parent;
      while (parentName && !keptNames.has(parentName)) {
        parentName = byName.get(parentName)?.parent ?? null;
      }
      kept.push({ ...b, parent: parentName });
    }
  }

  return {
    rig: {
      ...rigSpec,
      bones: kept,
      confidenceNote: `${lodTier} Skeleton (${kept.length} bones)`,
    },
    remapBoneName,
  };
}

/**
 * Normalizes an arbitrary AI-inferred or custom biped rig onto the exact 67-bone canonical standard
 * by preserving detected joint positions for major landmarks while filling twist, finger, and IK chains.
 */
export function normalizeToCanonical67(rig: RigSpec): RigSpec {
  if (rig.standard === 'ue5_67' && rig.bones.length === 67) {
    return rig;
  }

  const overrides: Partial<Record<string, [number, number, number]>> = {};
  let maxY = 0;

  for (const b of rig.bones) {
    maxY = Math.max(maxY, b.worldPosition[1]);
    const n = b.name.toLowerCase();
    if (n === 'pelvis' || n === 'hips') overrides.pelvis = b.worldPosition;
    else if (n === 'spine' || n === 'spine_01') overrides.spine_01 = b.worldPosition;
    else if (n === 'spine_02') overrides.spine_02 = b.worldPosition;
    else if (n === 'chest' || n === 'spine_03') overrides.spine_03 = b.worldPosition;
    else if (n === 'neck' || n === 'neck_01') overrides.neck_01 = b.worldPosition;
    else if (n === 'head') overrides.head = b.worldPosition;
    else if (n === 'clavicle_l' || n === 'leftshoulder') overrides.clavicle_l = b.worldPosition;
    else if (n === 'clavicle_r' || n === 'rightshoulder') overrides.clavicle_r = b.worldPosition;
    else if (n === 'upperarm_l' || n === 'leftupperarm') overrides.upperarm_l = b.worldPosition;
    else if (n === 'upperarm_r' || n === 'rightupperarm') overrides.upperarm_r = b.worldPosition;
    else if (n === 'lowerarm_l' || n === 'leftforearm') overrides.lowerarm_l = b.worldPosition;
    else if (n === 'lowerarm_r' || n === 'rightforearm') overrides.lowerarm_r = b.worldPosition;
    else if (n === 'hand_l' || n === 'lefthand') overrides.hand_l = b.worldPosition;
    else if (n === 'hand_r' || n === 'righthand') overrides.hand_r = b.worldPosition;
    else if (n === 'thigh_l' || n === 'leftthigh') overrides.thigh_l = b.worldPosition;
    else if (n === 'thigh_r' || n === 'rightthigh') overrides.thigh_r = b.worldPosition;
    else if (n === 'calf_l' || n === 'leftshin') overrides.calf_l = b.worldPosition;
    else if (n === 'calf_r' || n === 'rightshin') overrides.calf_r = b.worldPosition;
    else if (n === 'foot_l' || n === 'leftfoot') overrides.foot_l = b.worldPosition;
    else if (n === 'foot_r' || n === 'rightfoot') overrides.foot_r = b.worldPosition;
  }

  const height = Math.max(maxY * 1.08, 1.5);
  return buildCanonical67Skeleton(rig.archetype, height, overrides);
}

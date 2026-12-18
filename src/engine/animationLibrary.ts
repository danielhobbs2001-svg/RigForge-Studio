import * as THREE from 'three';
import type {
  AnimationClipSpec,
  BakeFps,
  BoneKeyframeTrackSpec,
  BoneSpec,
  RigArchetype,
} from '../types/rig';

function sampleArrayEuler(
  times: number[],
  eulersDeg: [number, number, number][],
  t: number,
  outQuat: THREE.Quaternion,
): void {
  const e = new THREE.Euler();
  const qA = new THREE.Quaternion();
  const qB = new THREE.Quaternion();

  if (t <= times[0]) {
    e.set(
      THREE.MathUtils.degToRad(eulersDeg[0][0]),
      THREE.MathUtils.degToRad(eulersDeg[0][1]),
      THREE.MathUtils.degToRad(eulersDeg[0][2]),
      'XYZ',
    );
    outQuat.setFromEuler(e);
    return;
  }
  const last = times.length - 1;
  if (t >= times[last]) {
    e.set(
      THREE.MathUtils.degToRad(eulersDeg[last][0]),
      THREE.MathUtils.degToRad(eulersDeg[last][1]),
      THREE.MathUtils.degToRad(eulersDeg[last][2]),
      'XYZ',
    );
    outQuat.setFromEuler(e);
    return;
  }

  for (let i = 0; i < last; i++) {
    if (t >= times[i] && t <= times[i + 1]) {
      const span = Math.max(1e-5, times[i + 1] - times[i]);
      const alpha = THREE.MathUtils.smoothstep((t - times[i]) / span, 0, 1);
      e.set(
        THREE.MathUtils.degToRad(eulersDeg[i][0]),
        THREE.MathUtils.degToRad(eulersDeg[i][1]),
        THREE.MathUtils.degToRad(eulersDeg[i][2]),
        'XYZ',
      );
      qA.setFromEuler(e);
      e.set(
        THREE.MathUtils.degToRad(eulersDeg[i + 1][0]),
        THREE.MathUtils.degToRad(eulersDeg[i + 1][1]),
        THREE.MathUtils.degToRad(eulersDeg[i + 1][2]),
        'XYZ',
      );
      qB.setFromEuler(e);
      outQuat.copy(qA).slerp(qB, alpha);
      return;
    }
  }
}

function sampleArrayPos(
  times: number[],
  positions: [number, number, number][],
  t: number,
  outVec: THREE.Vector3,
): void {
  if (t <= times[0]) {
    outVec.set(positions[0][0], positions[0][1], positions[0][2]);
    return;
  }
  const last = times.length - 1;
  if (t >= times[last]) {
    outVec.set(positions[last][0], positions[last][1], positions[last][2]);
    return;
  }
  for (let i = 0; i < last; i++) {
    if (t >= times[i] && t <= times[i + 1]) {
      const span = Math.max(1e-5, times[i + 1] - times[i]);
      const alpha = (t - times[i]) / span;
      outVec.set(
        THREE.MathUtils.lerp(positions[i][0], positions[i + 1][0], alpha),
        THREE.MathUtils.lerp(positions[i][1], positions[i + 1][1], alpha),
        THREE.MathUtils.lerp(positions[i][2], positions[i + 1][2], alpha),
      );
      return;
    }
  }
}

/**
 * Converts an AnimationClipSpec into a densely baked 30 FPS or 60 FPS Three.js AnimationClip
 * (no procedural curves that break on FBX/GLB engine import).
 * Supports Root Motion driving ground-plane translation on the `root` bone vs In-Place playback.
 */
export function buildThreeAnimationClip(
  spec: AnimationClipSpec,
  bones: THREE.Bone[],
  bakeFps: BakeFps = 30,
  rootMotionEnabled = true,
): THREE.AnimationClip {
  const boneMap = new Map(bones.map((b) => [b.name, b]));
  const tracks: THREE.KeyframeTrack[] = [];

  const duration = Math.max(0.1, spec.duration);
  const frameCount = Math.max(2, Math.round(duration * bakeFps) + 1);
  const bakedTimes: number[] = [];
  for (let f = 0; f < frameCount; f++) {
    bakedTimes.push(Number(((f / (frameCount - 1)) * duration).toFixed(5)));
  }

  const qSample = new THREE.Quaternion();
  const vSample = new THREE.Vector3();

  for (const t of spec.tracks) {
    const bone = boneMap.get(t.boneName);
    if (!bone || t.times.length === 0 || t.rotationsDeg.length === 0) continue;

    // If root motion is disabled, strip horizontal XZ travel from root bone while preserving vertical bob
    const isRootBone = bone.name.toLowerCase() === 'root';

    const count = Math.min(t.times.length, t.rotationsDeg.length);
    const srcTimes = t.times.slice(0, count);
    const srcRots = t.rotationsDeg.slice(0, count);

    const bakedQuats: number[] = [];
    for (let f = 0; f < frameCount; f++) {
      sampleArrayEuler(srcTimes, srcRots, bakedTimes[f], qSample);
      bakedQuats.push(qSample.x, qSample.y, qSample.z, qSample.w);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, bakedTimes, bakedQuats));

    if (t.positions && t.positions.length >= count) {
      const srcPos = t.positions.slice(0, count);
      const bakedPos: number[] = [];
      for (let f = 0; f < frameCount; f++) {
        sampleArrayPos(srcTimes, srcPos, bakedTimes[f], vSample);
        const dx = isRootBone && !rootMotionEnabled ? 0 : vSample.x;
        const dz = isRootBone && !rootMotionEnabled ? 0 : vSample.z;
        bakedPos.push(bone.position.x + dx, bone.position.y + vSample.y, bone.position.z + dz);
      }
      tracks.push(new THREE.VectorKeyframeTrack(`${bone.name}.position`, bakedTimes, bakedPos));
    }
  }

  return new THREE.AnimationClip(spec.name, duration, tracks);
}

/**
 * Generates adaptive built-in animation clips targeting the canonical 67-bone UE5 / Mixamo hierarchy
 * (with A-Pose shoulder offset awareness and root-bone XZ locomotion).
 */
export function createAdaptivePresetClips(
  bones: THREE.Bone[],
  boneSpecs: BoneSpec[],
  archetype: RigArchetype,
): AnimationClipSpec[] {
  const byName = new Set(bones.map((b) => b.name));
  const pick = (...names: string[]) => names.find((n) => byName.has(n));
  const findByRole = (role: BoneSpec['role'], side?: BoneSpec['side']) =>
    boneSpecs.find((b) => b.role === role && (!side || b.side === side))?.name;

  const root = pick('root') || findByRole('root');
  const pelvis = pick('pelvis', 'Hips') || findByRole('pelvis');
  const spine1 = pick('spine_01', 'Spine') || findByRole('spine');
  const spine3 = pick('spine_03', 'Chest') || findByRole('chest');
  const neck = pick('neck_01', 'Neck') || findByRole('neck');
  const head = pick('head', 'Head') || findByRole('head');
  const tail = pick('tail_01', 'Tail') || findByRole('tail');

  const uArmL = pick('upperarm_l', 'LeftUpperArm') || findByRole('upper_arm', 'left');
  const uArmR = pick('upperarm_r', 'RightUpperArm') || findByRole('upper_arm', 'right');
  const lArmL = pick('lowerarm_l', 'LeftForearm') || findByRole('forearm', 'left');
  const lArmR = pick('lowerarm_r', 'RightForearm') || findByRole('forearm', 'right');
  const twistForeL = pick('lowerarm_twist_01_l');
  const twistForeR = pick('lowerarm_twist_01_r');

  const thighL = pick('thigh_l', 'LeftThigh') || findByRole('thigh', 'left');
  const thighR = pick('thigh_r', 'RightThigh') || findByRole('thigh', 'right');
  const calfL = pick('calf_l', 'LeftShin') || findByRole('shin', 'left');
  const calfR = pick('calf_r', 'RightShin') || findByRole('shin', 'right');
  const footL = pick('foot_l', 'LeftFoot') || findByRole('foot', 'left');
  const footR = pick('foot_r', 'RightFoot') || findByRole('foot', 'right');
  const ballL = pick('ball_l');
  const ballR = pick('ball_r');

  const isQuad = archetype === 'quadruped';

  // 1. Idle Breathing & Head Scan (A-Pose natural relaxation)
  const idleTracks: BoneKeyframeTrackSpec[] = [];
  if (pelvis) {
    idleTracks.push({
      boneName: pelvis,
      times: [0, 1.2, 2.4],
      rotationsDeg: [[0, 0, 0], [1, 0, 0], [0, 0, 0]],
      positions: [[0, 0, 0], [0, -0.014, 0], [0, 0, 0]],
    });
  }
  if (spine3) {
    idleTracks.push({
      boneName: spine3,
      times: [0, 1.2, 2.4],
      rotationsDeg: [[0, 0, 0], [-3, 2, 0], [0, 0, 0]],
    });
  }
  if (head) {
    idleTracks.push({
      boneName: head,
      times: [0, 0.8, 1.6, 2.4],
      rotationsDeg: [[0, 0, 0], [2, 10, 0], [-2, -8, 0], [0, 0, 0]],
    });
  }
  if (tail) {
    idleTracks.push({
      boneName: tail,
      times: [0, 0.6, 1.2, 1.8, 2.4],
      rotationsDeg: [[0, -14, 0], [4, 14, 0], [0, -14, 0], [4, 14, 0], [0, -14, 0]],
    });
  }
  if (!isQuad && uArmL && uArmR) {
    idleTracks.push({
      boneName: uArmL,
      times: [0, 1.2, 2.4],
      rotationsDeg: [[4, 0, -24], [6, 0, -28], [4, 0, -24]],
    });
    idleTracks.push({
      boneName: uArmR,
      times: [0, 1.2, 2.4],
      rotationsDeg: [[4, 0, 24], [6, 0, 28], [4, 0, 24]],
    });
  }
  if (!isQuad && lArmL && lArmR) {
    idleTracks.push({
      boneName: lArmL,
      times: [0, 1.2, 2.4],
      rotationsDeg: [[-14, 0, 0], [-18, 0, 0], [-14, 0, 0]],
    });
    idleTracks.push({
      boneName: lArmR,
      times: [0, 1.2, 2.4],
      rotationsDeg: [[-14, 0, 0], [-18, 0, 0], [-14, 0, 0]],
    });
  }

  // 2. Walk Cycle with Root Motion on ground plane
  const walkTracks: BoneKeyframeTrackSpec[] = [];
  const tWalk = [0, 0.3, 0.6, 0.9, 1.2];
  if (root) {
    walkTracks.push({
      boneName: root,
      times: tWalk,
      rotationsDeg: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]],
      positions: [
        [0, 0, -0.55],
        [0, 0, -0.275],
        [0, 0, 0],
        [0, 0, 0.275],
        [0, 0, 0.55],
      ],
    });
  }
  if (pelvis) {
    walkTracks.push({
      boneName: pelvis,
      times: tWalk,
      rotationsDeg: [[0, -5, 0], [2, 0, 2], [0, 5, 0], [2, 0, -2], [0, -5, 0]],
      positions: [[0, 0, 0], [0, 0.025, 0], [0, 0, 0], [0, 0.025, 0], [0, 0, 0]],
    });
  }
  if (spine1) {
    walkTracks.push({
      boneName: spine1,
      times: tWalk,
      rotationsDeg: [[3, 4, 0], [2, 0, 0], [3, -4, 0], [2, 0, 0], [3, 4, 0]],
    });
  }
  if (spine3) {
    walkTracks.push({
      boneName: spine3,
      times: tWalk,
      rotationsDeg: [[3, 6, 0], [2, 0, 0], [3, -6, 0], [2, 0, 0], [3, 6, 0]],
    });
  }
  if (thighL && thighR) {
    walkTracks.push({
      boneName: thighL,
      times: tWalk,
      rotationsDeg: [[-26, 0, 0], [0, 0, 0], [26, 0, 0], [-6, 0, 0], [-26, 0, 0]],
    });
    walkTracks.push({
      boneName: thighR,
      times: tWalk,
      rotationsDeg: [[26, 0, 0], [-6, 0, 0], [-26, 0, 0], [0, 0, 0], [26, 0, 0]],
    });
  }
  if (calfL && calfR) {
    walkTracks.push({
      boneName: calfL,
      times: tWalk,
      rotationsDeg: [[8, 0, 0], [6, 0, 0], [24, 0, 0], [38, 0, 0], [8, 0, 0]],
    });
    walkTracks.push({
      boneName: calfR,
      times: tWalk,
      rotationsDeg: [[24, 0, 0], [38, 0, 0], [8, 0, 0], [6, 0, 0], [24, 0, 0]],
    });
  }
  if (footL && footR) {
    walkTracks.push({
      boneName: footL,
      times: tWalk,
      rotationsDeg: [[-8, 0, 0], [0, 0, 0], [14, 0, 0], [-10, 0, 0], [-8, 0, 0]],
    });
    walkTracks.push({
      boneName: footR,
      times: tWalk,
      rotationsDeg: [[14, 0, 0], [-10, 0, 0], [-8, 0, 0], [0, 0, 0], [14, 0, 0]],
    });
  }
  if (ballL && ballR) {
    walkTracks.push({
      boneName: ballL,
      times: tWalk,
      rotationsDeg: [[0, 0, 0], [0, 0, 0], [-22, 0, 0], [0, 0, 0], [0, 0, 0]],
    });
    walkTracks.push({
      boneName: ballR,
      times: tWalk,
      rotationsDeg: [[-22, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [-22, 0, 0]],
    });
  }
  if (uArmL && uArmR) {
    walkTracks.push({
      boneName: uArmL,
      times: tWalk,
      rotationsDeg: isQuad
        ? [[22, 0, 0], [-4, 0, 0], [-22, 0, 0], [0, 0, 0], [22, 0, 0]]
        : [[22, 0, -24], [0, 0, -24], [-22, 0, -24], [0, 0, -24], [22, 0, -24]],
    });
    walkTracks.push({
      boneName: uArmR,
      times: tWalk,
      rotationsDeg: isQuad
        ? [[-22, 0, 0], [0, 0, 0], [22, 0, 0], [-4, 0, 0], [-22, 0, 0]]
        : [[-22, 0, 24], [0, 0, 24], [22, 0, 24], [0, 0, 24], [-22, 0, 24]],
    });
  }
  if (lArmL && lArmR) {
    walkTracks.push({
      boneName: lArmL,
      times: tWalk,
      rotationsDeg: isQuad
        ? [[10, 0, 0], [26, 0, 0], [6, 0, 0], [4, 0, 0], [10, 0, 0]]
        : [[-18, 0, 0], [-14, 0, 0], [-30, 0, 0], [-16, 0, 0], [-18, 0, 0]],
    });
    walkTracks.push({
      boneName: lArmR,
      times: tWalk,
      rotationsDeg: isQuad
        ? [[6, 0, 0], [4, 0, 0], [10, 0, 0], [26, 0, 0], [6, 0, 0]]
        : [[-30, 0, 0], [-16, 0, 0], [-18, 0, 0], [-14, 0, 0], [-30, 0, 0]],
    });
  }

  // 3. Athletic Run with Root Motion
  const runTracks: BoneKeyframeTrackSpec[] = [];
  const tRun = [0, 0.2, 0.4, 0.6, 0.8];
  if (root) {
    runTracks.push({
      boneName: root,
      times: tRun,
      rotationsDeg: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]],
      positions: [
        [0, 0, -0.9],
        [0, 0, -0.45],
        [0, 0, 0],
        [0, 0, 0.45],
        [0, 0, 0.9],
      ],
    });
  }
  if (pelvis) {
    runTracks.push({
      boneName: pelvis,
      times: tRun,
      rotationsDeg: [[8, -8, 0], [10, 0, 3], [8, 8, 0], [10, 0, -3], [8, -8, 0]],
      positions: [[0, -0.04, 0], [0, 0.06, 0], [0, -0.04, 0], [0, 0.06, 0], [0, -0.04, 0]],
    });
  }
  if (spine3) {
    runTracks.push({
      boneName: spine3,
      times: tRun,
      rotationsDeg: [[10, 12, 0], [10, 0, 0], [10, -12, 0], [10, 0, 0], [10, 12, 0]],
    });
  }
  if (thighL && thighR) {
    runTracks.push({
      boneName: thighL,
      times: tRun,
      rotationsDeg: [[-48, 0, 0], [-10, 0, 0], [38, 0, 0], [-22, 0, 0], [-48, 0, 0]],
    });
    runTracks.push({
      boneName: thighR,
      times: tRun,
      rotationsDeg: [[38, 0, 0], [-22, 0, 0], [-48, 0, 0], [-10, 0, 0], [38, 0, 0]],
    });
  }
  if (calfL && calfR) {
    runTracks.push({
      boneName: calfL,
      times: tRun,
      rotationsDeg: [[16, 0, 0], [14, 0, 0], [68, 0, 0], [72, 0, 0], [16, 0, 0]],
    });
    runTracks.push({
      boneName: calfR,
      times: tRun,
      rotationsDeg: [[68, 0, 0], [72, 0, 0], [16, 0, 0], [14, 0, 0], [68, 0, 0]],
    });
  }
  if (uArmL && uArmR && !isQuad) {
    runTracks.push({
      boneName: uArmL,
      times: tRun,
      rotationsDeg: [[44, 0, -24], [0, 0, -24], [-48, 0, -24], [0, 0, -24], [44, 0, -24]],
    });
    runTracks.push({
      boneName: uArmR,
      times: tRun,
      rotationsDeg: [[-48, 0, 24], [0, 0, 24], [44, 0, 24], [0, 0, 24], [-48, 0, 24]],
    });
  }
  if (lArmL && lArmR && !isQuad) {
    runTracks.push({
      boneName: lArmL,
      times: tRun,
      rotationsDeg: [[-75, 0, 0], [-65, 0, 0], [-85, 0, 0], [-65, 0, 0], [-75, 0, 0]],
    });
    runTracks.push({
      boneName: lArmR,
      times: tRun,
      rotationsDeg: [[-85, 0, 0], [-65, 0, 0], [-75, 0, 0], [-65, 0, 0], [-85, 0, 0]],
    });
  }

  // 4. Power Jump with Root Motion & Landing
  const jumpTracks: BoneKeyframeTrackSpec[] = [];
  const tJump = [0, 0.35, 0.7, 1.15, 1.6];
  if (root) {
    jumpTracks.push({
      boneName: root,
      times: tJump,
      rotationsDeg: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]],
      positions: [
        [0, 0, -0.3],
        [0, 0, -0.15],
        [0, 0.36, 0.1],
        [0, 0, 0.3],
        [0, 0, 0.3],
      ],
    });
  }
  if (pelvis) {
    jumpTracks.push({
      boneName: pelvis,
      times: tJump,
      rotationsDeg: [[0, 0, 0], [14, 0, 0], [-6, 0, 0], [12, 0, 0], [0, 0, 0]],
      positions: [[0, 0, 0], [0, -0.13, 0], [0, 0.02, 0], [0, -0.1, 0], [0, 0, 0]],
    });
  }
  if (thighL && thighR && calfL && calfR) {
    jumpTracks.push({
      boneName: thighL,
      times: tJump,
      rotationsDeg: [[0, 0, 0], [-42, 0, 0], [-18, 0, 0], [-36, 0, 0], [0, 0, 0]],
    });
    jumpTracks.push({
      boneName: thighR,
      times: tJump,
      rotationsDeg: [[0, 0, 0], [-42, 0, 0], [-18, 0, 0], [-36, 0, 0], [0, 0, 0]],
    });
    jumpTracks.push({
      boneName: calfL,
      times: tJump,
      rotationsDeg: [[0, 0, 0], [74, 0, 0], [28, 0, 0], [64, 0, 0], [0, 0, 0]],
    });
    jumpTracks.push({
      boneName: calfR,
      times: tJump,
      rotationsDeg: [[0, 0, 0], [74, 0, 0], [28, 0, 0], [64, 0, 0], [0, 0, 0]],
    });
  }
  if (uArmL && uArmR && !isQuad) {
    jumpTracks.push({
      boneName: uArmL,
      times: tJump,
      rotationsDeg: [[0, 0, -22], [25, 0, -32], [-30, 0, 75], [20, 0, -28], [0, 0, -22]],
    });
    jumpTracks.push({
      boneName: uArmR,
      times: tJump,
      rotationsDeg: [[0, 0, 22], [25, 0, 32], [-30, 0, -75], [20, 0, 28], [0, 0, 22]],
    });
  }

  // 5. Wave / Salute with Forearm Twist Roll
  const waveTracks: BoneKeyframeTrackSpec[] = [];
  const tWave = [0, 0.4, 0.8, 1.2, 1.6, 2.0];
  if (spine3) {
    waveTracks.push({
      boneName: spine3,
      times: tWave,
      rotationsDeg: [[0, 0, 0], [-4, -8, -5], [-4, -8, -6], [-4, -8, -4], [-4, -8, -6], [0, 0, 0]],
    });
  }
  if (head) {
    waveTracks.push({
      boneName: head,
      times: tWave,
      rotationsDeg: [[0, 0, 0], [-5, 10, 6], [-5, 12, 6], [-5, 10, 6], [-5, 12, 6], [0, 0, 0]],
    });
  }
  if (uArmL && lArmL && !isQuad) {
    waveTracks.push({
      boneName: uArmL,
      times: tWave,
      rotationsDeg: [[0, 0, -22], [-10, 0, 112], [-10, 0, 112], [-10, 0, 112], [-10, 0, 112], [0, 0, -22]],
    });
    waveTracks.push({
      boneName: lArmL,
      times: tWave,
      rotationsDeg: [[0, 0, 0], [0, 0, 32], [0, 0, -22], [0, 0, 32], [0, 0, -22], [0, 0, 0]],
    });
    if (twistForeL) {
      waveTracks.push({
        boneName: twistForeL,
        times: tWave,
        rotationsDeg: [[0, 0, 0], [0, 18, 0], [0, -18, 0], [0, 18, 0], [0, -18, 0], [0, 0, 0]],
      });
    }
  } else if (neck) {
    waveTracks.push({
      boneName: neck,
      times: tWave,
      rotationsDeg: [[0, 0, 0], [-18, 12, 0], [-10, -12, 0], [-18, 12, 0], [-10, -12, 0], [0, 0, 0]],
    });
  }

  return [
    { id: 'preset-idle', name: 'Idle', duration: 2.4, loop: 'repeat', source: 'preset', hasRootMotion: false, tracks: idleTracks },
    { id: 'preset-walk', name: 'Walk', duration: 1.2, loop: 'repeat', source: 'preset', hasRootMotion: true, tracks: walkTracks },
    { id: 'preset-run', name: 'Run', duration: 0.8, loop: 'repeat', source: 'preset', hasRootMotion: true, tracks: runTracks },
    { id: 'preset-jump', name: 'Jump', duration: 1.6, loop: 'repeat', source: 'preset', hasRootMotion: true, tracks: jumpTracks },
    { id: 'preset-wave', name: 'Wave', duration: 2.0, loop: 'repeat', source: 'preset', hasRootMotion: false, tracks: waveTracks },
  ];
}

import * as THREE from 'three';
import type { BoneSpec, RigSpec } from '../types/rig';

export interface RigBuildResult {
  rigGroup: THREE.Group;
  rootBone: THREE.Bone;
  bones: THREE.Bone[];
  skeleton: THREE.Skeleton;
  skinnedMeshes: THREE.SkinnedMesh[];
  boneSpecs: BoneSpec[];
}

function closestPointOnSegment(
  p: THREE.Vector3,
  a: THREE.Vector3,
  b: THREE.Vector3,
  out: THREE.Vector3,
): THREE.Vector3 {
  const ab = out.copy(b).sub(a);
  const lenSq = ab.lengthSq();
  if (lenSq < 1e-6) {
    return out.copy(a);
  }
  const apX = p.x - a.x;
  const apY = p.y - a.y;
  const apZ = p.z - a.z;
  const t = THREE.MathUtils.clamp((apX * ab.x + apY * ab.y + apZ * ab.z) / lenSq, 0, 1);
  return out.set(a.x + ab.x * t, a.y + ab.y * t, a.z + ab.z * t);
}

/**
 * Computes fast heat-diffusion / segment-capsule skin weights (4 influences per vertex, sum=1.0)
 * across 67-bone skeletons and up to 100k triangles, respecting non-deformable root & IK helpers.
 */
export function bindSkeletonToMeshes(
  sourceMeshes: THREE.Mesh[],
  rigSpec: RigSpec,
  remapBoneName?: Record<string, string>,
): RigBuildResult {
  const rigGroup = new THREE.Group();
  rigGroup.name = 'RiggedActor';

  const boneMap = new Map<string, THREE.Bone>();
  const worldPosMap = new Map<string, THREE.Vector3>();
  const orderedSpecs: BoneSpec[] = [];

  for (const spec of rigSpec.bones) {
    const bone = new THREE.Bone();
    bone.name = spec.name;
    bone.userData.role = spec.role;
    bone.userData.side = spec.side;
    bone.userData.influenceRadius = spec.influenceRadius;
    bone.userData.deformable =
      spec.deformable !== undefined
        ? spec.deformable
        : spec.role !== 'ik_helper' && !(spec.name === 'root' && rigSpec.bones.length > 1);
    boneMap.set(spec.name, bone);
    worldPosMap.set(
      spec.name,
      new THREE.Vector3(
        spec.worldPosition[0] ?? 0,
        spec.worldPosition[1] ?? 0,
        spec.worldPosition[2] ?? 0,
      ),
    );
    orderedSpecs.push(spec);
  }

  let rootBone: THREE.Bone | null = null;
  for (const spec of orderedSpecs) {
    const bone = boneMap.get(spec.name)!;
    const wPos = worldPosMap.get(spec.name)!;
    if (spec.parent && boneMap.has(spec.parent)) {
      const parentBone = boneMap.get(spec.parent)!;
      const parentWPos = worldPosMap.get(spec.parent)!;
      bone.position.copy(wPos).sub(parentWPos);
      parentBone.add(bone);
    } else {
      bone.position.copy(wPos);
      if (!rootBone) {
        rootBone = bone;
      } else {
        const rootWPos = worldPosMap.get(rootBone.name)!;
        bone.position.copy(wPos).sub(rootWPos);
        rootBone.add(bone);
      }
    }
  }

  if (!rootBone) {
    rootBone = new THREE.Bone();
    rootBone.name = 'root';
  }

  rigGroup.add(rootBone);
  rigGroup.updateMatrixWorld(true);

  const bones: THREE.Bone[] = orderedSpecs.map((s) => boneMap.get(s.name)!);
  const skeleton = new THREE.Skeleton(bones);

  // Precompute segment endpoints & deformable flags
  const boneSegments = orderedSpecs.map((spec, idx) => {
    const start = worldPosMap.get(spec.name)!.clone();
    const childSpec = orderedSpecs.find(
      (c) => c.parent === spec.name && c.role !== 'twist' && c.role !== 'ik_helper',
    );
    let end = start.clone();
    if (childSpec) {
      end = worldPosMap.get(childSpec.name)!.clone();
    } else if (spec.parent && worldPosMap.has(spec.parent)) {
      const dir = start.clone().sub(worldPosMap.get(spec.parent)!);
      if (dir.lengthSq() > 1e-5) {
        end = start.clone().addScaledVector(dir.normalize(), 0.12);
      }
    }
    const radius = Math.max(0.04, spec.influenceRadius || 0.2);
    const deformable =
      spec.deformable !== undefined
        ? spec.deformable
        : spec.role !== 'ik_helper' && !(spec.name === 'root' && orderedSpecs.length > 1);

    // Bounding box of segment expanded by 3.2x radius for fast candidate pruning
    const minX = Math.min(start.x, end.x) - radius * 3.2;
    const maxX = Math.max(start.x, end.x) + radius * 3.2;
    const minY = Math.min(start.y, end.y) - radius * 3.2;
    const maxY = Math.max(start.y, end.y) + radius * 3.2;
    const minZ = Math.min(start.z, end.z) - radius * 3.2;
    const maxZ = Math.max(start.z, end.z) + radius * 3.2;

    return {
      idx,
      start,
      end,
      radius,
      sigma2: 2 * (radius * 0.62) * (radius * 0.62),
      name: bones[idx].name,
      deformable,
      minX,
      maxX,
      minY,
      maxY,
      minZ,
      maxZ,
    };
  });

  const deformableSegments = boneSegments.filter((s) => s.deformable);
  const skinnedMeshes: THREE.SkinnedMesh[] = [];
  const tempVertexWorld = new THREE.Vector3();
  const tempClosest = new THREE.Vector3();

  for (const srcMesh of sourceMeshes) {
    srcMesh.updateMatrixWorld(true);

    const geo = srcMesh.geometry.clone();
    geo.applyMatrix4(srcMesh.matrix);
    geo.computeBoundingBox();

    const posAttr = geo.attributes.position;
    const vertCount = posAttr.count;
    const skinIndices = new Uint16Array(vertCount * 4);
    const skinWeights = new Float32Array(vertCount * 4);

    let boneHint = typeof srcMesh.userData.boneHint === 'string' ? srcMesh.userData.boneHint : null;
    if (boneHint && remapBoneName && remapBoneName[boneHint]) {
      boneHint = remapBoneName[boneHint];
    }
    const hintBoneIdx = boneHint ? bones.findIndex((b) => b.name === boneHint) : -1;

    // Spatial pruning: filter deformable segments overlapping this mesh part's bounding box
    const meshBox = geo.boundingBox!;
    let partSegments = deformableSegments.filter(
      (seg) =>
        seg.maxX >= meshBox.min.x &&
        seg.minX <= meshBox.max.x &&
        seg.maxY >= meshBox.min.y &&
        seg.minY <= meshBox.max.y &&
        seg.maxZ >= meshBox.min.z &&
        seg.minZ <= meshBox.max.z,
    );
    if (hintBoneIdx >= 0 && !partSegments.some((s) => s.idx === hintBoneIdx)) {
      const hintSeg = boneSegments[hintBoneIdx];
      if (hintSeg && hintSeg.deformable) partSegments.push(hintSeg);
    }
    if (partSegments.length === 0) {
      partSegments = deformableSegments.length > 0 ? deformableSegments : boneSegments;
    }

    // Store adjacency lookup for semantic part hints
    const hintParentName = hintBoneIdx >= 0 ? orderedSpecs[hintBoneIdx]?.parent : null;
    const adjacentSet = new Set<number>();
    if (hintBoneIdx >= 0) {
      for (let i = 0; i < orderedSpecs.length; i++) {
        if (orderedSpecs[i].name === hintParentName || orderedSpecs[i].parent === boneHint) {
          adjacentSet.add(i);
        }
      }
    }

    // Compact sparse top-4 storage for heatmap (avoids allocating vertCount * 67 floats on 75k tris!)
    for (let v = 0; v < vertCount; v++) {
      tempVertexWorld.fromBufferAttribute(posAttr, v);

      let i0 = 0, i1 = 0, i2 = 0, i3 = 0;
      let w0 = 0, w1 = 0, w2 = 0, w3 = 0;

      for (let s = 0; s < partSegments.length; s++) {
        const seg = partSegments[s];
        closestPointOnSegment(tempVertexWorld, seg.start, seg.end, tempClosest);
        const dx = tempVertexWorld.x - tempClosest.x;
        const dy = tempVertexWorld.y - tempClosest.y;
        const dz = tempVertexWorld.z - tempClosest.z;
        const distSq = dx * dx + dy * dy + dz * dz;

        let weight = Math.exp(-distSq / seg.sigma2);

        if (hintBoneIdx === seg.idx) {
          weight = Math.max(weight * 3.4, 0.42);
        } else if (hintBoneIdx >= 0) {
          if (adjacentSet.has(seg.idx)) {
            weight *= 1.55;
          } else {
            weight *= 0.22;
          }
        }

        if (weight > w3) {
          if (weight > w0) {
            w3 = w2; i3 = i2;
            w2 = w1; i2 = i1;
            w1 = w0; i1 = i0;
            w0 = weight; i0 = seg.idx;
          } else if (weight > w1) {
            w3 = w2; i3 = i2;
            w2 = w1; i2 = i1;
            w1 = weight; i1 = seg.idx;
          } else if (weight > w2) {
            w3 = w2; i3 = i2;
            w2 = weight; i2 = seg.idx;
          } else {
            w3 = weight; i3 = seg.idx;
          }
        }
      }

      if (w0 <= 1e-6) {
        // Fallback nearest deformable bone
        let bestIdx = partSegments[0]?.idx ?? 0;
        let bestDistSq = Infinity;
        for (let s = 0; s < partSegments.length; s++) {
          const seg = partSegments[s];
          closestPointOnSegment(tempVertexWorld, seg.start, seg.end, tempClosest);
          const d2 = tempVertexWorld.distanceToSquared(tempClosest);
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            bestIdx = seg.idx;
          }
        }
        i0 = bestIdx;
        w0 = 1;
        w1 = 0;
        w2 = 0;
        w3 = 0;
      }

      const sum = w0 + w1 + w2 + w3;
      const invSum = sum > 1e-6 ? 1 / sum : 1;
      const base = v * 4;
      skinIndices[base] = i0;
      skinIndices[base + 1] = i1;
      skinIndices[base + 2] = i2;
      skinIndices[base + 3] = i3;
      skinWeights[base] = w0 * invSum;
      skinWeights[base + 1] = w1 * invSum;
      skinWeights[base + 2] = w2 * invSum;
      skinWeights[base + 3] = w3 * invSum;
    }

    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

    const heatColors = new Float32Array(vertCount * 3);
    heatColors.fill(1);
    geo.setAttribute('color', new THREE.BufferAttribute(heatColors, 3));

    const mat = Array.isArray(srcMesh.material)
      ? srcMesh.material[0].clone()
      : (srcMesh.material as THREE.Material).clone();

    const skinned = new THREE.SkinnedMesh(geo, mat);
    skinned.name = srcMesh.name;
    skinned.castShadow = true;
    skinned.receiveShadow = true;
    skinned.frustumCulled = false;
    skinned.userData.originalMaterial = mat;
    skinned.userData.boneCount = bones.length;
    skinned.userData.boneHint = boneHint;
    skinned.userData.partId = srcMesh.userData.partId;

    skinned.bind(skeleton, new THREE.Matrix4());
    rigGroup.add(skinned);
    skinnedMeshes.push(skinned);
  }

  return {
    rigGroup,
    rootBone,
    bones,
    skeleton,
    skinnedMeshes,
    boneSpecs: orderedSpecs,
  };
}

/**
 * Updates vertex colors on SkinnedMeshes to visualize skin weights for a specific bone index
 * directly from the GPU 4-influence skinIndex / skinWeight attributes.
 */
export function applyBoneWeightHeatmap(skinnedMeshes: THREE.SkinnedMesh[], boneIndex: number): void {
  const c0 = new THREE.Color('#1e293b');
  const c1 = new THREE.Color('#0ea5e9');
  const c2 = new THREE.Color('#f59e0b');
  const c3 = new THREE.Color('#ef4444');
  const out = new THREE.Color();

  for (const mesh of skinnedMeshes) {
    const colorAttr = mesh.geometry.attributes.color as THREE.BufferAttribute | undefined;
    const idxAttr = mesh.geometry.attributes.skinIndex as THREE.BufferAttribute | undefined;
    const wAttr = mesh.geometry.attributes.skinWeight as THREE.BufferAttribute | undefined;
    if (!colorAttr || !idxAttr || !wAttr) continue;

    const idxArr = idxAttr.array;
    const wArr = wAttr.array;

    for (let v = 0; v < colorAttr.count; v++) {
      const base = v * 4;
      let w = 0;
      if (idxArr[base] === boneIndex) w += wArr[base];
      if (idxArr[base + 1] === boneIndex) w += wArr[base + 1];
      if (idxArr[base + 2] === boneIndex) w += wArr[base + 2];
      if (idxArr[base + 3] === boneIndex) w += wArr[base + 3];

      if (w <= 0.01) {
        out.copy(c0);
      } else if (w < 0.4) {
        out.copy(c0).lerp(c1, w / 0.4);
      } else if (w < 0.75) {
        out.copy(c1).lerp(c2, (w - 0.4) / 0.35);
      } else {
        out.copy(c2).lerp(c3, (w - 0.75) / 0.25);
      }
      colorAttr.setXYZ(v, out.r, out.g, out.b);
    }
    colorAttr.needsUpdate = true;
  }
}

export function extractBindMeshesFromSkinned(skinnedMeshes: THREE.SkinnedMesh[]): THREE.Mesh[] {
  return skinnedMeshes.map((sm) => {
    const geo = sm.geometry.clone();
    geo.deleteAttribute('skinIndex');
    geo.deleteAttribute('skinWeight');
    const origMat = (sm.userData.originalMaterial as THREE.Material | undefined) ?? sm.material;
    const mesh = new THREE.Mesh(geo, Array.isArray(origMat) ? origMat[0].clone() : origMat.clone());
    mesh.name = sm.name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.boneHint = sm.userData.boneHint;
    mesh.userData.partId = sm.userData.partId;
    return mesh;
  });
}

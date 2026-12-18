export type RigArchetype = 'biped' | 'quadruped' | 'mech' | 'avian' | 'creature';

export type DensityProfile = 'stylized' | 'realistic';
export type LodTier = 'LOD0' | 'LOD1' | 'LOD2' | 'LOD3';
export type BakeFps = 30 | 60;

export type BoneRole =
  | 'root'
  | 'pelvis'
  | 'spine'
  | 'chest'
  | 'neck'
  | 'head'
  | 'clavicle'
  | 'upper_arm'
  | 'forearm'
  | 'hand'
  | 'finger'
  | 'thigh'
  | 'shin'
  | 'foot'
  | 'ball'
  | 'twist'
  | 'ik_helper'
  | 'tail'
  | 'wing'
  | 'extra';

export type BoneSide = 'left' | 'right' | 'center';

export interface BoneSpec {
  name: string;
  parent: string | null;
  worldPosition: [number, number, number];
  influenceRadius: number;
  role: BoneRole;
  side: BoneSide;
  deformable?: boolean;
}

export interface RigSpec {
  archetype: RigArchetype;
  symmetryAxis: 'x' | 'none';
  standard?: 'ue5_67' | 'custom';
  bindPose?: 'a_pose' | 't_pose';
  bones: BoneSpec[];
  confidenceNote?: string;
}

export type PartShape =
  | 'human_head'
  | 'human_torso'
  | 'human_limb'
  | 'human_boot'
  | 'garment_skirt'
  | 'lathe'
  | 'capsule'
  | 'tapered_box'
  | 'sphere'
  | 'cylinder'
  | 'extrude_fin';

export type PbrSurfaceType =
  | 'human_skin'
  | 'chainmail'
  | 'hammered_steel'
  | 'leather'
  | 'woven_cloth'
  | 'hair'
  | 'wood'
  | 'gold_trim'
  | 'scale_armor'
  | 'brushed_alloy'
  | 'bone'
  | 'stone';

export interface PartMaterialSpec {
  color: string;
  metalness: number;
  roughness: number;
  surfaceType?: PbrSurfaceType;
  wearLevel?: number;
  emissive?: string;
  emissiveIntensity?: number;
  clearcoat?: number;
}

export interface ModelPartSpec {
  id: string;
  name: string;
  boneHint: string;
  shape: PartShape;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  topScale?: number;
  profilePoints?: [number, number][];
  material: PartMaterialSpec;
}

export interface ModelBlueprint {
  name: string;
  archetype: RigArchetype;
  summary: string;
  parts: ModelPartSpec[];
  rig: RigSpec;
}

export interface BoneKeyframeTrackSpec {
  boneName: string;
  times: number[];
  rotationsDeg: [number, number, number][];
  positions?: [number, number, number][];
}

export interface AnimationClipSpec {
  id: string;
  name: string;
  duration: number;
  loop: 'repeat' | 'once' | 'pingpong';
  source: 'preset' | 'ai';
  hasRootMotion?: boolean;
  tracks: BoneKeyframeTrackSpec[];
}

export interface MeshSpatialSlice {
  yRatio: number;
  yWorld: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  vertexCount: number;
  leftClusterX: number | null;
  rightClusterX: number | null;
}

export interface MeshSpatialSignature {
  vertexCount: number;
  triangleCount: number;
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  dimensions: [number, number, number];
  center: [number, number, number];
  symmetryScoreX: number;
  slices: MeshSpatialSlice[];
}

export interface TopologyMetrics {
  lodTier: LodTier;
  densityProfile: DensityProfile;
  triangleCount: number;
  quadCount: number;
  vertexCount: number;
  vertToTriRatio: number;
  maxBoneInfluences: 4;
  textureResolution: number;
  udimPaddingPx: number;
  manifoldVerified: boolean;
  nonManifoldEdges: number;
  strayVertices: number;
}

export interface LodSpec {
  tier: LodTier;
  distanceRange: string;
  triRatio: number;
  textureSize: 4096 | 2048 | 1024 | 512;
  includeFingersAndTwists: boolean;
  coreOnly: boolean;
}

export type ShadingMode = 'pbr' | 'clay' | 'wireframe' | 'weights';
export type BackdropPreset = 'obsidian' | 'daylight' | 'blueprint';
export type RigInteractionMode = 'orbit' | 'pose' | 'edit_joints';
export type DockTab = 'model' | 'rig' | 'animate' | 'export';

export interface ActiveModelStats {
  name: string;
  archetype: RigArchetype;
  vertexCount: number;
  triangleCount: number;
  quadCount: number;
  vertToTriRatio: number;
  partCount: number;
  boneCount: number;
  isRigged: boolean;
  lodTier: LodTier;
  densityProfile: DensityProfile;
  textureResolution: number;
  udimPaddingPx: number;
  manifoldVerified: boolean;
}

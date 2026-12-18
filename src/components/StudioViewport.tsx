import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import {
  applyBoneWeightHeatmap,
  bindSkeletonToMeshes,
  extractBindMeshesFromSkinned,
} from '../engine/autoRigger';
import {
  filterRigForLod,
  LOD_CHAIN,
  normalizeToCanonical67,
} from '../engine/canonicalSkeleton';
import {
  analyzeMeshSpatialSignature,
  buildBlueprintMeshesWithPbr,
  computeTopologyMetrics,
  enhanceRealisticBlueprint,
  normalizeImportedObject,
} from '../engine/geometryBuilder';
import { buildThreeAnimationClip, createAdaptivePresetClips } from '../engine/animationLibrary';
import {
  bakePbrTextureCanvases,
  computeUdimPacking,
  type PbrTextureCanvases,
  type PbrThreeTextures,
} from '../engine/pbrTexturePipeline';
import { exportRiggedToBinaryFBX } from '../engine/fbxExporter';
import type {
  ActiveModelStats,
  AnimationClipSpec,
  BackdropPreset,
  BakeFps,
  DensityProfile,
  LodTier,
  MeshSpatialSignature,
  ModelBlueprint,
  RigInteractionMode,
  RigSpec,
  ShadingMode,
} from '../types/rig';

export type CameraPreset = 'three_quarter' | 'front' | 'side' | 'back' | 'top';

export interface StudioViewportHandle {
  loadBlueprint: (blueprint: ModelBlueprint) => void;
  importModelFile: (file: File) => Promise<MeshSpatialSignature>;
  applyRig: (rigSpec: RigSpec) => void;
  getSpatialSignature: () => MeshSpatialSignature | null;
  captureScreenshot: () => string | null;
  setClips: (clips: AnimationClipSpec[], activeClipId?: string) => void;
  playClip: (clipId: string) => void;
  setPlaybackState: (playing: boolean, speed: number, time?: number) => void;
  resetPose: () => void;
  setCameraPreset: (preset: CameraPreset) => void;
  exportGLB: (filename?: string) => void;
  exportFBX: (filename?: string) => void;
  exportPbrStack: (filename?: string) => void;
  exportPNG: (filename?: string) => void;
  selectBoneByName: (boneName: string | null) => void;
  mirrorLeftToRight: () => void;
}

interface StudioViewportProps {
  shadingMode: ShadingMode;
  backdrop: BackdropPreset;
  showSkeleton: boolean;
  interactionMode: RigInteractionMode;
  selectedBoneName: string | null;
  densityProfile: DensityProfile;
  lodTier: LodTier;
  bakeFps: BakeFps;
  rootMotionEnabled: boolean;
  onSelectBone: (boneName: string | null) => void;
  onModelUpdated: (stats: ActiveModelStats, rig: RigSpec | null, clips: AnimationClipSpec[]) => void;
  onPlaybackTime: (time: number, duration: number) => void;
  onError: (msg: string) => void;
}

const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 10, 128, 128, 124);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.65)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.25)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const BACKDROP_CONFIG: Record<
  BackdropPreset,
  { bg: number; fog: number; grid1: number; grid2: number; disc: number; discOpacity: number }
> = {
  obsidian: {
    bg: 0x0b0e14,
    fog: 0x0b0e14,
    grid1: 0x263144,
    grid2: 0x161d29,
    disc: 0x111722,
    discOpacity: 0.92,
  },
  daylight: {
    bg: 0xdbe3ee,
    fog: 0xdbe3ee,
    grid1: 0x9aa9be,
    grid2: 0xc2cddb,
    disc: 0xcfd9e6,
    discOpacity: 0.88,
  },
  blueprint: {
    bg: 0x0d1b2a,
    fog: 0x0d1b2a,
    grid1: 0x27547d,
    grid2: 0x16324f,
    disc: 0x102438,
    discOpacity: 0.9,
  },
};

export const StudioViewport = forwardRef<StudioViewportHandle, StudioViewportProps>(
  function StudioViewport(
    {
      shadingMode,
      backdrop,
      showSkeleton,
      interactionMode,
      selectedBoneName,
      densityProfile,
      lodTier,
      bakeFps,
      rootMotionEnabled,
      onSelectBone,
      onModelUpdated,
      onPlaybackTime,
      onError,
    },
    ref,
  ) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const [contextLost, setContextLost] = useState(false);

    const callbacksRef = useRef({
      onSelectBone,
      onModelUpdated,
      onPlaybackTime,
      onError,
    });
    callbacksRef.current = { onSelectBone, onModelUpdated, onPlaybackTime, onError };

    const uiStateRef = useRef({
      shadingMode,
      backdrop,
      showSkeleton,
      interactionMode,
      selectedBoneName,
      densityProfile,
      lodTier,
      bakeFps,
      rootMotionEnabled,
    });
    uiStateRef.current = {
      shadingMode,
      backdrop,
      showSkeleton,
      interactionMode,
      selectedBoneName,
      densityProfile,
      lodTier,
      bakeFps,
      rootMotionEnabled,
    };

    const engineRef = useRef<{
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      renderer: THREE.WebGLRenderer;
      orbit: OrbitControls;
      transform: TransformControls;
      actorContainer: THREE.Group;
      jointMarkersGroup: THREE.Group;
      jointMarkers: Map<string, THREE.Mesh>;
      skeletonHelper: THREE.SkeletonHelper | null;
      activeBlueprint: ModelBlueprint | null;
      activePbrTextures: PbrThreeTextures | null;
      activePbrCanvases: PbrTextureCanvases | null;
      staticMeshes: THREE.Mesh[];
      skinnedMeshes: THREE.SkinnedMesh[];
      bones: THREE.Bone[];
      skeleton: THREE.Skeleton | null;
      baseRigSpec: RigSpec | null;
      rigSpec: RigSpec | null;
      modelName: string;
      mixer: THREE.AnimationMixer | null;
      clipSpecs: AnimationClipSpec[];
      threeClips: Map<string, THREE.AnimationClip>;
      activeAction: THREE.AnimationAction | null;
      activeClipId: string | null;
      playing: boolean;
      speed: number;
      cameraGoalPos: THREE.Vector3 | null;
      cameraGoalTarget: THREE.Vector3 | null;
      jointEditProxy: THREE.Object3D;
      gridHelper: THREE.GridHelper;
      pedestalMesh: THREE.Mesh;
      clayMat: THREE.MeshStandardMaterial;
      wireMat: THREE.MeshBasicMaterial;
      weightMat: THREE.MeshStandardMaterial;
      applyShading: () => void;
      rebuildJointMarkers: () => void;
      syncSelectionGizmo: () => void;
      rebakeAllClips: () => void;
      rebuildActiveBlueprintForLod: () => void;
    } | null>(null);

    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = (() => {
        const gl = document.createElement('canvas').getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      })();

      const width = container.clientWidth || window.innerWidth;
      const height = container.clientHeight || window.innerHeight;

      const scene = new THREE.Scene();
      const initialBg = BACKDROP_CONFIG[uiStateRef.current.backdrop];
      scene.background = new THREE.Color(initialBg.bg);
      scene.fog = new THREE.FogExp2(initialBg.fog, 0.045);

      const camera = new THREE.PerspectiveCamera(40, width / height, 0.08, 80);
      camera.position.set(2.3, 1.55, 3.1);

      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
      });
      renderer.setSize(width, height);
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.1;
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      container.appendChild(renderer.domElement);

      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
      pmremGenerator.dispose();

      const hemi = new THREE.HemisphereLight(0xdce8ff, 0x1e2430, 0.72);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.1);
      keyLight.position.set(3.2, 5.2, 3.6);
      keyLight.castShadow = !isSoftwareGl;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 16;
      const d = 2.6;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x7dd3fc, 1.15);
      rimLight.position.set(-3.4, 3.0, -3.2);
      scene.add(rimLight);

      if (!isSoftwareGl) {
        RectAreaLightUniformsLib.init();
        const softbox = new THREE.RectAreaLight(0xffffff, 2.2, 2.8, 3.6);
        softbox.position.set(-3.2, 2.2, 2.5);
        softbox.lookAt(0, 1.0, 0);
        scene.add(softbox);
      }

      const pedestalGeo = new THREE.CylinderGeometry(1.55, 1.65, 0.06, 64);
      const pedestalMat = new THREE.MeshStandardMaterial({
        color: initialBg.disc,
        roughness: 0.75,
        metalness: 0.15,
        transparent: true,
        opacity: initialBg.discOpacity,
      });
      const pedestalMesh = new THREE.Mesh(pedestalGeo, pedestalMat);
      pedestalMesh.position.y = -0.032;
      pedestalMesh.receiveShadow = true;
      scene.add(pedestalMesh);

      const shadowPlaneGeo = new THREE.PlaneGeometry(2.4, 2.4);
      const shadowTex = createContactShadowTexture();
      const shadowPlaneMat = new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.45,
      });
      const shadowPlane = new THREE.Mesh(shadowPlaneGeo, shadowPlaneMat);
      shadowPlane.rotation.x = -Math.PI / 2;
      shadowPlane.position.y = 0.002;
      scene.add(shadowPlane);

      const gridHelper = new THREE.GridHelper(16, 32, initialBg.grid1, initialBg.grid2);
      gridHelper.position.y = -0.063;
      const gridMats = Array.isArray(gridHelper.material) ? gridHelper.material : [gridHelper.material];
      gridMats.forEach((m) => {
        m.polygonOffset = true;
        m.polygonOffsetFactor = 1;
        m.polygonOffsetUnits = 1;
      });
      scene.add(gridHelper);

      const orbit = new OrbitControls(camera, renderer.domElement);
      orbit.target.set(0, 0.95, 0);
      orbit.enableDamping = !isSoftwareGl;
      orbit.dampingFactor = 0.07;
      orbit.minDistance = 0.9;
      orbit.maxDistance = 12;
      orbit.maxPolarAngle = Math.PI * 0.52;
      orbit.update();

      const transform = new TransformControls(camera, renderer.domElement);
      transform.setSize(0.65);
      transform.setSpace('local');
      scene.add(transform.getHelper());

      const actorContainer = new THREE.Group();
      actorContainer.name = 'ActorStage';
      scene.add(actorContainer);

      const jointMarkersGroup = new THREE.Group();
      jointMarkersGroup.name = 'JointMarkers';
      scene.add(jointMarkersGroup);

      const jointEditProxy = new THREE.Object3D();
      scene.add(jointEditProxy);

      const clayMat = new THREE.MeshStandardMaterial({
        color: 0xc2b2a3,
        roughness: 0.72,
        metalness: 0.05,
      });
      const wireMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        wireframe: true,
      });
      const weightMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.65,
        metalness: 0.08,
      });

      const engine = {
        scene,
        camera,
        renderer,
        orbit,
        transform,
        actorContainer,
        jointMarkersGroup,
        jointMarkers: new Map<string, THREE.Mesh>(),
        skeletonHelper: null as THREE.SkeletonHelper | null,
        activeBlueprint: null as ModelBlueprint | null,
        activePbrTextures: null as PbrThreeTextures | null,
        activePbrCanvases: null as PbrTextureCanvases | null,
        staticMeshes: [] as THREE.Mesh[],
        skinnedMeshes: [] as THREE.SkinnedMesh[],
        bones: [] as THREE.Bone[],
        skeleton: null as THREE.Skeleton | null,
        baseRigSpec: null as RigSpec | null,
        rigSpec: null as RigSpec | null,
        modelName: 'Untitled Model',
        mixer: null as THREE.AnimationMixer | null,
        clipSpecs: [] as AnimationClipSpec[],
        threeClips: new Map<string, THREE.AnimationClip>(),
        activeAction: null as THREE.AnimationAction | null,
        activeClipId: null as string | null,
        playing: false,
        speed: 1.0,
        cameraGoalPos: null as THREE.Vector3 | null,
        cameraGoalTarget: null as THREE.Vector3 | null,
        jointEditProxy,
        gridHelper,
        pedestalMesh,
        clayMat,
        wireMat,
        weightMat,
        applyShading: () => {},
        rebuildJointMarkers: () => {},
        syncSelectionGizmo: () => {},
        rebakeAllClips: () => {},
        rebuildActiveBlueprintForLod: () => {},
      };

      engine.applyShading = () => {
        const mode = uiStateRef.current.shadingMode;
        const allMeshes: THREE.Mesh[] =
          engine.skinnedMeshes.length > 0 ? engine.skinnedMeshes : engine.staticMeshes;

        if (mode === 'weights' && engine.skinnedMeshes.length > 0) {
          const boneIdx = uiStateRef.current.selectedBoneName
            ? engine.bones.findIndex((b) => b.name === uiStateRef.current.selectedBoneName)
            : 0;
          applyBoneWeightHeatmap(engine.skinnedMeshes, Math.max(0, boneIdx));
        }

        for (const m of allMeshes) {
          const orig = (m.userData.originalMaterial as THREE.Material | undefined) ?? m.material;
          if (!m.userData.originalMaterial) {
            m.userData.originalMaterial = orig;
          }
          if (mode === 'pbr') {
            m.material = orig;
          } else if (mode === 'clay') {
            m.material = clayMat;
          } else if (mode === 'wireframe') {
            m.material = wireMat;
          } else if (mode === 'weights') {
            m.material = engine.skinnedMeshes.length > 0 ? weightMat : clayMat;
          }
        }
      };

      engine.rebuildJointMarkers = () => {
        while (jointMarkersGroup.children.length > 0) {
          const c = jointMarkersGroup.children.pop()!;
          if ((c as THREE.Mesh).isMesh) {
            (c as THREE.Mesh).geometry.dispose();
            ((c as THREE.Mesh).material as THREE.Material).dispose();
          }
        }
        engine.jointMarkers.clear();

        if (!uiStateRef.current.showSkeleton || engine.bones.length === 0) {
          jointMarkersGroup.visible = false;
          if (engine.skeletonHelper) engine.skeletonHelper.visible = false;
          return;
        }

        jointMarkersGroup.visible = true;
        if (engine.skeletonHelper) engine.skeletonHelper.visible = true;

        const sphereGeo = new THREE.SphereGeometry(0.02, 10, 8);
        for (const bone of engine.bones) {
          const isSelected = bone.name === uiStateRef.current.selectedBoneName;
          const isIk = bone.userData.role === 'ik_helper';
          const isFinger = bone.userData.role === 'finger';
          const mat = new THREE.MeshBasicMaterial({
            color: isSelected ? 0xf59e0b : isIk ? 0x34d399 : 0x38bdf8,
            depthTest: false,
            transparent: true,
            opacity: isSelected ? 1.0 : isFinger ? 0.65 : 0.85,
          });
          const marker = new THREE.Mesh(sphereGeo, mat);
          marker.name = bone.name;
          marker.renderOrder = 999;
          marker.layers.enable(1);
          marker.scale.setScalar(isFinger ? 0.45 : isIk ? 0.75 : 1.0);
          bone.getWorldPosition(marker.position);
          jointMarkersGroup.add(marker);
          engine.jointMarkers.set(bone.name, marker);
        }
      };

      engine.syncSelectionGizmo = () => {
        const mode = uiStateRef.current.interactionMode;
        const selectedName = uiStateRef.current.selectedBoneName;

        engine.jointMarkers.forEach((marker, name) => {
          const isSel = name === selectedName;
          const bone = engine.bones.find((b) => b.name === name);
          const isIk = bone?.userData.role === 'ik_helper';
          const isFinger = bone?.userData.role === 'finger';
          const mat = marker.material as THREE.MeshBasicMaterial;
          mat.color.setHex(isSel ? 0xf59e0b : isIk ? 0x34d399 : 0x38bdf8);
          marker.scale.setScalar(isSel ? 1.45 : isFinger ? 0.45 : isIk ? 0.75 : 1.0);
        });

        if (mode === 'orbit' || !selectedName || !uiStateRef.current.showSkeleton) {
          transform.detach();
          return;
        }

        const bone = engine.bones.find((b) => b.name === selectedName);
        if (!bone) {
          transform.detach();
          return;
        }

        if (mode === 'pose') {
          transform.setMode('rotate');
          transform.setSpace('local');
          transform.attach(bone);
        } else if (mode === 'edit_joints') {
          bone.getWorldPosition(jointEditProxy.position);
          jointEditProxy.rotation.set(0, 0, 0);
          transform.setMode('translate');
          transform.setSpace('world');
          transform.attach(jointEditProxy);
        }
      };

      engine.rebakeAllClips = () => {
        if (!engine.mixer || engine.bones.length === 0) return;
        const prevClipId = engine.activeClipId;
        const wasPlaying = engine.playing;
        engine.mixer.stopAllAction();
        engine.threeClips.clear();

        const { bakeFps: fps, rootMotionEnabled: rm } = uiStateRef.current;
        for (const spec of engine.clipSpecs) {
          engine.threeClips.set(spec.id, buildThreeAnimationClip(spec, engine.bones, fps, rm));
        }

        if (prevClipId && engine.threeClips.has(prevClipId)) {
          const clip = engine.threeClips.get(prevClipId)!;
          const spec = engine.clipSpecs.find((c) => c.id === prevClipId);
          const action = engine.mixer.clipAction(clip);
          action.loop =
            spec?.loop === 'once'
              ? THREE.LoopOnce
              : spec?.loop === 'pingpong'
                ? THREE.LoopPingPong
                : THREE.LoopRepeat;
          action.clampWhenFinished = spec?.loop === 'once';
          action.play();
          engine.activeAction = action;
          engine.playing = wasPlaying;
        }
      };

      function applyRigInternal(
        sourceMeshes: THREE.Mesh[],
        rawRigSpec: RigSpec,
        name: string,
        preserveCustomClips = false,
      ) {
        transform.detach();
        if (engine.mixer) {
          engine.mixer.stopAllAction();
          engine.mixer = null;
        }
        while (actorContainer.children.length > 0) {
          actorContainer.remove(actorContainer.children[0]);
        }
        if (engine.skeletonHelper) {
          scene.remove(engine.skeletonHelper);
          engine.skeletonHelper.dispose();
          engine.skeletonHelper = null;
        }

        const { lodTier: activeLod, densityProfile: activeDensity, bakeFps: fps, rootMotionEnabled: rm } =
          uiStateRef.current;

        // Normalize biped/mech rigs to exact 67-bone canonical UE5 hierarchy, then prune for LOD2/LOD3
        const canonicalRig =
          rawRigSpec.archetype === 'quadruped'
            ? rawRigSpec
            : normalizeToCanonical67(rawRigSpec);
        engine.baseRigSpec = canonicalRig;

        const { rig: lodRig, remapBoneName } = filterRigForLod(canonicalRig, activeLod);
        const rigResult = bindSkeletonToMeshes(sourceMeshes, lodRig, remapBoneName);
        actorContainer.add(rigResult.rigGroup);

        const helper = new THREE.SkeletonHelper(rigResult.rootBone);
        const hMat = helper.material as THREE.LineBasicMaterial;
        hMat.color.setHex(0x38bdf8);
        hMat.depthTest = false;
        hMat.transparent = true;
        hMat.opacity = 0.78;
        helper.renderOrder = 998;
        helper.visible = uiStateRef.current.showSkeleton;
        scene.add(helper);

        engine.skeletonHelper = helper;
        engine.staticMeshes = [];
        engine.skinnedMeshes = rigResult.skinnedMeshes;
        engine.bones = rigResult.bones;
        engine.skeleton = rigResult.skeleton;
        engine.rigSpec = lodRig;
        engine.modelName = name;

        const mixer = new THREE.AnimationMixer(rigResult.rigGroup);
        engine.mixer = mixer;

        const presets = createAdaptivePresetClips(
          rigResult.bones,
          rigResult.boneSpecs,
          lodRig.archetype,
        );
        const aiClips = preserveCustomClips
          ? engine.clipSpecs.filter((c) => c.source === 'ai')
          : [];
        const allClips = [...presets, ...aiClips];

        engine.clipSpecs = allClips;
        engine.threeClips.clear();
        for (const spec of allClips) {
          engine.threeClips.set(spec.id, buildThreeAnimationClip(spec, rigResult.bones, fps, rm));
        }

        const idleSpec = allClips[0];
        if (idleSpec) {
          const clip = engine.threeClips.get(idleSpec.id)!;
          const action = mixer.clipAction(clip);
          action.play();
          engine.activeAction = action;
          engine.activeClipId = idleSpec.id;
          engine.playing = true;
        }

        const topo = computeTopologyMetrics(rigResult.skinnedMeshes, activeDensity, activeLod);

        engine.applyShading();
        engine.rebuildJointMarkers();
        engine.syncSelectionGizmo();

        callbacksRef.current.onModelUpdated(
          {
            name,
            archetype: lodRig.archetype,
            vertexCount: topo.vertexCount,
            triangleCount: topo.triangleCount,
            quadCount: topo.quadCount,
            vertToTriRatio: topo.vertToTriRatio,
            partCount: rigResult.skinnedMeshes.length,
            boneCount: rigResult.bones.length,
            isRigged: true,
            lodTier: activeLod,
            densityProfile: activeDensity,
            textureResolution: topo.textureResolution,
            udimPaddingPx: topo.udimPaddingPx,
            manifoldVerified: topo.manifoldVerified,
          },
          lodRig,
          allClips,
        );
      }

      engine.rebuildActiveBlueprintForLod = () => {
        if (engine.activeBlueprint) {
          const bp = engine.activeBlueprint;
          const udimSlots = computeUdimPacking(bp.parts, 12);
          const maxTex = Math.min(4096, renderer.capabilities.maxTextureSize || 4096);
          const { meshes, pbrCanvases, pbrTextures } = buildBlueprintMeshesWithPbr(
            bp,
            uiStateRef.current.densityProfile,
            uiStateRef.current.lodTier,
            udimSlots,
            maxTex,
          );
          engine.activePbrTextures?.dispose();
          engine.activePbrTextures = pbrTextures;
          engine.activePbrCanvases = pbrCanvases;
          applyRigInternal(meshes, engine.baseRigSpec || bp.rig, bp.name, true);
        } else if (engine.baseRigSpec && engine.skinnedMeshes.length > 0) {
          const baseMeshes = extractBindMeshesFromSkinned(engine.skinnedMeshes);
          applyRigInternal(baseMeshes, engine.baseRigSpec, engine.modelName, true);
        }
      };

      (engine as unknown as { applyRigInternal: typeof applyRigInternal }).applyRigInternal =
        applyRigInternal;

      engineRef.current = engine;

      orbit.addEventListener('start', () => {
        engine.cameraGoalPos = null;
        engine.cameraGoalTarget = null;
      });

      transform.addEventListener('dragging-changed', (ev) => {
        orbit.enabled = !ev.value;

        if (!ev.value && uiStateRef.current.interactionMode === 'edit_joints' && engine.baseRigSpec) {
          const selName = uiStateRef.current.selectedBoneName;
          if (selName) {
            const updatedBones = engine.baseRigSpec.bones.map((b) =>
              b.name === selName
                ? {
                    ...b,
                    worldPosition: [
                      Number(jointEditProxy.position.x.toFixed(3)),
                      Number(jointEditProxy.position.y.toFixed(3)),
                      Number(jointEditProxy.position.z.toFixed(3)),
                    ] as [number, number, number],
                  }
                : b,
            );
            const nextRig: RigSpec = { ...engine.baseRigSpec, bones: updatedBones };
            const baseMeshes =
              engine.skinnedMeshes.length > 0
                ? extractBindMeshesFromSkinned(engine.skinnedMeshes)
                : engine.staticMeshes;
            applyRigInternal(baseMeshes, nextRig, engine.modelName, true);
          }
        }
      });

      const raycaster = new THREE.Raycaster();
      raycaster.layers.set(1);
      const pointerNDC = new THREE.Vector2();
      let pointerDownPos = { x: 0, y: 0 };

      const onPointerDown = (e: PointerEvent) => {
        pointerDownPos = { x: e.clientX, y: e.clientY };
      };

      const onPointerUp = (e: PointerEvent) => {
        const dx = e.clientX - pointerDownPos.x;
        const dy = e.clientY - pointerDownPos.y;
        if (dx * dx + dy * dy > 25) return;

        if (!uiStateRef.current.showSkeleton || engine.jointMarkers.size === 0) return;

        const rect = renderer.domElement.getBoundingClientRect();
        pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

        raycaster.setFromCamera(pointerNDC, camera);
        const markers = Array.from(engine.jointMarkers.values());
        const hits = raycaster.intersectObjects(markers, false);
        if (hits.length > 0) {
          callbacksRef.current.onSelectBone(hits[0].object.name);
        }
      };

      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      renderer.domElement.addEventListener('pointerup', onPointerUp);

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        setContextLost(true);
      };
      const handleContextRestored = () => {
        setContextLost(false);
      };
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

      const onResize = () => {
        const w = container.clientWidth || window.innerWidth;
        const h = container.clientHeight || window.innerHeight;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
      };
      window.addEventListener('resize', onResize);

      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }

      let frameId = 0;
      let disposed = false;
      let prevTimeMs = performance.now();
      let lastTimeEmit = 0;

      function afterDraw(cb: () => void) {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      }

      function tick() {
        if (disposed) return;
        const nowMs = performance.now();
        const delta = Math.min((nowMs - prevTimeMs) / 1000, 0.1);
        prevTimeMs = nowMs;

        if (engine.cameraGoalPos && engine.cameraGoalTarget) {
          camera.position.x = THREE.MathUtils.damp(camera.position.x, engine.cameraGoalPos.x, 7, delta);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, engine.cameraGoalPos.y, 7, delta);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, engine.cameraGoalPos.z, 7, delta);
          orbit.target.x = THREE.MathUtils.damp(orbit.target.x, engine.cameraGoalTarget.x, 7, delta);
          orbit.target.y = THREE.MathUtils.damp(orbit.target.y, engine.cameraGoalTarget.y, 7, delta);
          orbit.target.z = THREE.MathUtils.damp(orbit.target.z, engine.cameraGoalTarget.z, 7, delta);

          if (
            camera.position.distanceTo(engine.cameraGoalPos) < 0.01 &&
            orbit.target.distanceTo(engine.cameraGoalTarget) < 0.01
          ) {
            engine.cameraGoalPos = null;
            engine.cameraGoalTarget = null;
          }
        }

        if (
          engine.mixer &&
          engine.playing &&
          uiStateRef.current.interactionMode !== 'edit_joints'
        ) {
          engine.mixer.update(delta * engine.speed);
        }

        if (jointMarkersGroup.visible && engine.bones.length > 0) {
          for (const bone of engine.bones) {
            const marker = engine.jointMarkers.get(bone.name);
            if (marker) {
              bone.getWorldPosition(_vec3A);
              marker.position.copy(_vec3A);
            }
          }
        }

        if (engine.activeAction && performance.now() - lastTimeEmit > 65) {
          lastTimeEmit = performance.now();
          const dur = engine.activeAction.getClip().duration || 1;
          const t = engine.activeAction.time % dur;
          callbacksRef.current.onPlaybackTime(t, dur);
        }

        orbit.update();
        renderer.render(scene, camera);

        if (isSoftwareGl) {
          afterDraw(tick);
        } else {
          frameId = requestAnimationFrame(tick);
        }
      }

      tick();

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        window.removeEventListener('resize', onResize);
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('pointerup', onPointerUp);
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
        orbit.dispose();
        transform.dispose();
        shadowTex.dispose();
        pedestalGeo.dispose();
        pedestalMat.dispose();
        shadowPlaneGeo.dispose();
        shadowPlaneMat.dispose();
        engine.activePbrTextures?.dispose();
        engine.activePbrTextures = null;
        engine.activePbrCanvases = null;
        clayMat.dispose();
        wireMat.dispose();
        weightMat.dispose();
        renderer.dispose();
        if (renderer.domElement.parentElement === container) {
          container.removeChild(renderer.domElement);
        }
      };
    }, []);

    useEffect(() => {
      engineRef.current?.applyShading();
    }, [shadingMode]);

    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      const cfg = BACKDROP_CONFIG[backdrop];
      eng.scene.background = new THREE.Color(cfg.bg);
      eng.scene.fog = new THREE.FogExp2(cfg.fog, 0.045);

      const pMat = eng.pedestalMesh.material as THREE.MeshStandardMaterial;
      pMat.color.setHex(cfg.disc);
      pMat.opacity = cfg.discOpacity;

      eng.scene.remove(eng.gridHelper);
      eng.gridHelper.dispose();
      const nextGrid = new THREE.GridHelper(16, 32, cfg.grid1, cfg.grid2);
      nextGrid.position.y = -0.063;
      const mats = Array.isArray(nextGrid.material) ? nextGrid.material : [nextGrid.material];
      mats.forEach((m) => {
        m.polygonOffset = true;
        m.polygonOffsetFactor = 1;
        m.polygonOffsetUnits = 1;
      });
      eng.scene.add(nextGrid);
      eng.gridHelper = nextGrid;
    }, [backdrop]);

    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      eng.rebuildJointMarkers();
      eng.syncSelectionGizmo();
    }, [showSkeleton, interactionMode, selectedBoneName]);

    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      if (shadingMode === 'weights') {
        eng.applyShading();
      }
    }, [selectedBoneName, shadingMode]);

    useEffect(() => {
      engineRef.current?.rebuildActiveBlueprintForLod();
    }, [densityProfile, lodTier]);

    useEffect(() => {
      engineRef.current?.rebakeAllClips();
    }, [bakeFps, rootMotionEnabled]);

    useImperativeHandle(ref, () => ({
      loadBlueprint(blueprint: ModelBlueprint) {
        const eng = engineRef.current as
          | (typeof engineRef.current & {
              applyRigInternal: (m: THREE.Mesh[], r: RigSpec, name: string) => void;
            })
          | null;
        if (!eng) return;

        const enhanced = enhanceRealisticBlueprint(blueprint);
        eng.activeBlueprint = enhanced;
        const udimSlots = computeUdimPacking(enhanced.parts, 12);
        const maxTex = Math.min(4096, eng.renderer.capabilities.maxTextureSize || 4096);
        const { meshes, pbrCanvases, pbrTextures } = buildBlueprintMeshesWithPbr(
          enhanced,
          uiStateRef.current.densityProfile,
          uiStateRef.current.lodTier,
          udimSlots,
          maxTex,
        );
        eng.activePbrTextures?.dispose();
        eng.activePbrTextures = pbrTextures;
        eng.activePbrCanvases = pbrCanvases;
        eng.applyRigInternal(meshes, enhanced.rig, enhanced.name);

        const box = new THREE.Box3().setFromObject(eng.actorContainer);
        box.getCenter(_vec3A);
        box.getSize(_vec3B);
        const maxDim = Math.max(_vec3B.x, _vec3B.y, _vec3B.z, 1.4);
        eng.cameraGoalTarget = new THREE.Vector3(0, _vec3A.y, 0);
        eng.cameraGoalPos = new THREE.Vector3(
          maxDim * 1.15,
          _vec3A.y + maxDim * 0.35,
          maxDim * 1.6,
        );
      },

      async importModelFile(file: File): Promise<MeshSpatialSignature> {
        const eng = engineRef.current;
        if (!eng) throw new Error('Viewport not initialized');

        const ext = file.name.split('.').pop()?.toLowerCase() || '';
        const buffer = await file.arrayBuffer();
        let loadedRoot: THREE.Object3D;

        if (ext === 'glb' || ext === 'gltf') {
          const loader = new GLTFLoader();
          const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
            loader.parse(buffer, '', resolve, reject);
          });
          loadedRoot = gltf.scene;
        } else if (ext === 'obj') {
          const text = new TextDecoder().decode(buffer);
          const loader = new OBJLoader();
          loadedRoot = loader.parse(text);
        } else if (ext === 'stl') {
          const loader = new STLLoader();
          const geo = loader.parse(buffer);
          const mat = new THREE.MeshStandardMaterial({
            color: '#cbd5e1',
            roughness: 0.45,
            metalness: 0.25,
          });
          loadedRoot = new THREE.Mesh(geo, mat);
        } else {
          throw new Error(
            `Unsupported file format ".${ext}". Please upload .glb, .gltf, .obj, or .stl.`,
          );
        }

        const meshes = normalizeImportedObject(loadedRoot);
        if (meshes.length === 0) {
          throw new Error('No renderable mesh geometry found in uploaded file.');
        }

        eng.activeBlueprint = null;
        eng.activePbrTextures?.dispose();
        eng.activePbrTextures = null;
        eng.activePbrCanvases = null;
        eng.baseRigSpec = null;
        eng.transform.detach();
        if (eng.mixer) {
          eng.mixer.stopAllAction();
          eng.mixer = null;
        }
        while (eng.actorContainer.children.length > 0) {
          eng.actorContainer.remove(eng.actorContainer.children[0]);
        }
        if (eng.skeletonHelper) {
          eng.scene.remove(eng.skeletonHelper);
          eng.skeletonHelper.dispose();
          eng.skeletonHelper = null;
        }

        const group = new THREE.Group();
        meshes.forEach((m) => group.add(m));
        eng.actorContainer.add(group);

        eng.staticMeshes = meshes;
        eng.skinnedMeshes = [];
        eng.bones = [];
        eng.skeleton = null;
        eng.rigSpec = null;
        eng.modelName = file.name.replace(/\.[^/.]+$/, '');
        eng.clipSpecs = [];
        eng.threeClips.clear();
        eng.activeAction = null;
        eng.activeClipId = null;
        eng.playing = false;

        eng.applyShading();
        eng.rebuildJointMarkers();

        const sig = analyzeMeshSpatialSignature(meshes);
        const topo = computeTopologyMetrics(
          meshes,
          uiStateRef.current.densityProfile,
          uiStateRef.current.lodTier,
        );
        eng.cameraGoalTarget = new THREE.Vector3(0, sig.center[1], 0);
        eng.cameraGoalPos = new THREE.Vector3(2.1, sig.center[1] + 0.45, 2.8);

        callbacksRef.current.onModelUpdated(
          {
            name: eng.modelName,
            archetype: 'biped',
            vertexCount: topo.vertexCount,
            triangleCount: topo.triangleCount,
            quadCount: topo.quadCount,
            vertToTriRatio: topo.vertToTriRatio,
            partCount: meshes.length,
            boneCount: 0,
            isRigged: false,
            lodTier: uiStateRef.current.lodTier,
            densityProfile: uiStateRef.current.densityProfile,
            textureResolution: topo.textureResolution,
            udimPaddingPx: topo.udimPaddingPx,
            manifoldVerified: topo.manifoldVerified,
          },
          null,
          [],
        );

        return sig;
      },

      applyRig(rigSpec: RigSpec) {
        const eng = engineRef.current as
          | (typeof engineRef.current & {
              applyRigInternal: (m: THREE.Mesh[], r: RigSpec, name: string) => void;
            })
          | null;
        if (!eng) return;

        const baseMeshes =
          eng.skinnedMeshes.length > 0
            ? extractBindMeshesFromSkinned(eng.skinnedMeshes)
            : eng.staticMeshes;
        if (baseMeshes.length === 0) return;

        eng.applyRigInternal(baseMeshes, rigSpec, eng.modelName);
      },

      getSpatialSignature(): MeshSpatialSignature | null {
        const eng = engineRef.current;
        if (!eng) return null;
        const targets: THREE.Object3D[] =
          eng.staticMeshes.length > 0 ? eng.staticMeshes : eng.skinnedMeshes;
        if (targets.length === 0) return null;
        return analyzeMeshSpatialSignature(targets);
      },

      captureScreenshot(): string | null {
        const eng = engineRef.current;
        if (!eng) return null;
        const prevMarkers = eng.jointMarkersGroup.visible;
        const prevHelper = eng.skeletonHelper?.visible ?? false;
        eng.jointMarkersGroup.visible = false;
        if (eng.skeletonHelper) eng.skeletonHelper.visible = false;
        eng.renderer.render(eng.scene, eng.camera);
        const dataUrl = eng.renderer.domElement.toDataURL('image/png');
        eng.jointMarkersGroup.visible = prevMarkers;
        if (eng.skeletonHelper) eng.skeletonHelper.visible = prevHelper;
        return dataUrl;
      },

      setClips(clips: AnimationClipSpec[], activeClipId?: string) {
        const eng = engineRef.current;
        if (!eng || !eng.mixer) return;

        eng.clipSpecs = clips;
        eng.threeClips.clear();
        const { bakeFps: fps, rootMotionEnabled: rm } = uiStateRef.current;
        for (const spec of clips) {
          eng.threeClips.set(spec.id, buildThreeAnimationClip(spec, eng.bones, fps, rm));
        }

        if (activeClipId && eng.threeClips.has(activeClipId)) {
          const nextClip = eng.threeClips.get(activeClipId)!;
          const nextSpec = clips.find((c) => c.id === activeClipId);
          const nextAction = eng.mixer.clipAction(nextClip);
          nextAction.reset();
          nextAction.loop =
            nextSpec?.loop === 'once'
              ? THREE.LoopOnce
              : nextSpec?.loop === 'pingpong'
                ? THREE.LoopPingPong
                : THREE.LoopRepeat;
          nextAction.clampWhenFinished = nextSpec?.loop === 'once';
          if (eng.activeAction && eng.activeAction !== nextAction) {
            eng.activeAction.crossFadeTo(nextAction, 0.28, true);
          }
          nextAction.play();
          eng.activeAction = nextAction;
          eng.activeClipId = activeClipId;
          eng.playing = true;
        }
      },

      playClip(clipId: string) {
        const eng = engineRef.current;
        if (!eng || !eng.mixer) return;
        const clip = eng.threeClips.get(clipId);
        if (!clip) return;
        const spec = eng.clipSpecs.find((c) => c.id === clipId);
        const nextAction = eng.mixer.clipAction(clip);
        nextAction.reset();
        nextAction.loop =
          spec?.loop === 'once'
            ? THREE.LoopOnce
            : spec?.loop === 'pingpong'
              ? THREE.LoopPingPong
              : THREE.LoopRepeat;
        nextAction.clampWhenFinished = spec?.loop === 'once';

        if (eng.activeAction && eng.activeAction !== nextAction) {
          eng.activeAction.crossFadeTo(nextAction, 0.25, true);
        }
        nextAction.play();
        eng.activeAction = nextAction;
        eng.activeClipId = clipId;
        eng.playing = true;
      },

      setPlaybackState(playing: boolean, speed: number, time?: number) {
        const eng = engineRef.current;
        if (!eng) return;
        eng.playing = playing;
        eng.speed = speed;
        if (typeof time === 'number' && eng.activeAction && eng.mixer) {
          eng.activeAction.time = time;
          eng.mixer.update(0);
          callbacksRef.current.onPlaybackTime(time, eng.activeAction.getClip().duration || 1);
        }
      },

      resetPose() {
        const eng = engineRef.current;
        if (!eng) return;
        eng.playing = false;
        if (eng.activeAction) {
          eng.activeAction.stop();
        }
        if (eng.skeleton) {
          eng.skeleton.pose();
        }
      },

      setCameraPreset(preset: CameraPreset) {
        const eng = engineRef.current;
        if (!eng) return;
        const targetY = 0.95;
        eng.cameraGoalTarget = new THREE.Vector3(0, targetY, 0);
        switch (preset) {
          case 'front':
            eng.cameraGoalPos = new THREE.Vector3(0, targetY + 0.15, 3.3);
            break;
          case 'side':
            eng.cameraGoalPos = new THREE.Vector3(3.3, targetY + 0.15, 0);
            break;
          case 'back':
            eng.cameraGoalPos = new THREE.Vector3(0, targetY + 0.15, -3.3);
            break;
          case 'top':
            eng.cameraGoalPos = new THREE.Vector3(0, 4.2, 0.35);
            break;
          case 'three_quarter':
          default:
            eng.cameraGoalPos = new THREE.Vector3(2.2, 1.5, 2.9);
            break;
        }
      },

      exportGLB(filename?: string) {
        const eng = engineRef.current;
        if (!eng) return;

        const prevMode = uiStateRef.current.shadingMode;
        const allMeshes = eng.skinnedMeshes.length > 0 ? eng.skinnedMeshes : eng.staticMeshes;
        for (const m of allMeshes) {
          if (m.userData.originalMaterial) {
            m.material = m.userData.originalMaterial;
          }
        }

        const exporter = new GLTFExporter();
        const animations = Array.from(eng.threeClips.values());

        exporter.parse(
          eng.actorContainer,
          (result) => {
            if (result instanceof ArrayBuffer) {
              const blob = new Blob([result], { type: 'model/gltf-binary' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              const lodSuffix = uiStateRef.current.lodTier;
              a.download = `${(filename || eng.modelName || 'rigged-model').replace(/\s+/g, '_').toLowerCase()}_${lodSuffix}.glb`;
              a.click();
              URL.revokeObjectURL(url);
            }
            if (prevMode !== 'pbr') eng.applyShading();
          },
          (err) => {
            callbacksRef.current.onError(`GLB export failed: ${String(err)}`);
            if (prevMode !== 'pbr') eng.applyShading();
          },
          { binary: true, animations },
        );
      },

      exportFBX(filename?: string) {
        const eng = engineRef.current;
        if (!eng || eng.skinnedMeshes.length === 0 || eng.bones.length === 0) {
          callbacksRef.current.onError('Rigged skeleton required before exporting Binary FBX.');
          return;
        }

        try {
          const animations = Array.from(eng.threeClips.values());
          const bytes = exportRiggedToBinaryFBX(
            eng.skinnedMeshes,
            eng.bones,
            animations,
            uiStateRef.current.bakeFps,
            eng.modelName || 'RigForgeCharacter',
          );
          const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          const lodSuffix = uiStateRef.current.lodTier;
          a.download = `${(filename || eng.modelName || 'rigged-model').replace(/\s+/g, '_').toLowerCase()}_${lodSuffix}.fbx`;
          a.click();
          URL.revokeObjectURL(url);
        } catch (err) {
          callbacksRef.current.onError(
            `FBX export failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      },

      exportPbrStack(filename?: string) {
        const eng = engineRef.current;
        if (!eng) return;

        const lodRes = LOD_CHAIN[uiStateRef.current.lodTier].textureSize;
        let stack = eng.activePbrCanvases;
        if (!stack || stack.resolution !== lodRes) {
          const parts = eng.activeBlueprint?.parts ?? [
            {
              id: 'mesh',
              name: eng.modelName,
              boneHint: 'pelvis',
              shape: 'tapered_box' as const,
              position: [0, 0, 0] as [number, number, number],
              rotation: [0, 0, 0] as [number, number, number],
              scale: [1, 1, 1] as [number, number, number],
              material: { color: '#cbd5e1', metalness: 0.25, roughness: 0.45 },
            },
          ];
          const slots = computeUdimPacking(parts, 12);
          stack = bakePbrTextureCanvases(slots, lodRes, 12);
        }
        const baseName = (filename || eng.modelName || 'character')
          .replace(/\s+/g, '_')
          .toLowerCase();

        const maps: { suffix: string; canvas: HTMLCanvasElement }[] = [
          { suffix: 'albedo', canvas: stack.albedo },
          { suffix: 'normal', canvas: stack.normal },
          { suffix: 'roughness', canvas: stack.roughness },
          { suffix: 'metallic', canvas: stack.metallic },
          { suffix: 'ao', canvas: stack.ao },
        ];

        maps.forEach((m, idx) => {
          window.setTimeout(() => {
            const url = m.canvas.toDataURL('image/png');
            const a = document.createElement('a');
            a.href = url;
            a.download = `${baseName}_${lodRes}px_${m.suffix}.png`;
            a.click();
          }, idx * 120);
        });
      },

      exportPNG(filename?: string) {
        const eng = engineRef.current;
        if (!eng) return;
        const prevMarkers = eng.jointMarkersGroup.visible;
        const prevHelper = eng.skeletonHelper?.visible ?? false;
        eng.jointMarkersGroup.visible = false;
        if (eng.skeletonHelper) eng.skeletonHelper.visible = false;
        eng.renderer.render(eng.scene, eng.camera);
        const dataUrl = eng.renderer.domElement.toDataURL('image/png');
        eng.jointMarkersGroup.visible = prevMarkers;
        if (eng.skeletonHelper) eng.skeletonHelper.visible = prevHelper;

        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = `${(filename || eng.modelName || 'render').replace(/\s+/g, '_').toLowerCase()}.png`;
        a.click();
      },

      selectBoneByName(boneName: string | null) {
        callbacksRef.current.onSelectBone(boneName);
      },

      mirrorLeftToRight() {
        const eng = engineRef.current as
          | (typeof engineRef.current & {
              applyRigInternal: (m: THREE.Mesh[], r: RigSpec, name: string, p?: boolean) => void;
            })
          | null;
        if (!eng || !eng.baseRigSpec) return;

        const boneByName = new Map(eng.baseRigSpec.bones.map((b) => [b.name, b]));
        const mirroredBones = eng.baseRigSpec.bones.map((b) => {
          if (b.side === 'right') {
            const leftName = b.name.endsWith('_r')
              ? b.name.replace(/_r$/, '_l')
              : b.name.replace(/^Right/, 'Left');
            const leftBone = boneByName.get(leftName);
            if (leftBone) {
              return {
                ...b,
                worldPosition: [
                  Number((-leftBone.worldPosition[0]).toFixed(3)),
                  leftBone.worldPosition[1],
                  leftBone.worldPosition[2],
                ] as [number, number, number],
              };
            }
          }
          return b;
        });

        const nextRig: RigSpec = { ...eng.baseRigSpec, bones: mirroredBones };
        const baseMeshes =
          eng.skinnedMeshes.length > 0
            ? extractBindMeshesFromSkinned(eng.skinnedMeshes)
            : eng.staticMeshes;
        eng.applyRigInternal(baseMeshes, nextRig, eng.modelName, true);
      },
    }));

    return (
      <div className="relative w-full h-full">
        <div ref={mountRef} className="w-full h-full" />
        {contextLost && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#0b0e14]/95 text-slate-200 z-20">
            <div className="text-center max-w-sm px-6">
              <p className="font-display text-lg font-semibold mb-1">WebGL Context Paused</p>
              <p className="text-sm text-slate-400">
                Graphics context was temporarily reclaimed by the browser. Restoring studio viewport...
              </p>
            </div>
          </div>
        )}
      </div>
    );
  },
);

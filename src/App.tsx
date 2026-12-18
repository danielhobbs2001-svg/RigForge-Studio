import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { StudioViewport, type StudioViewportHandle } from './components/StudioViewport';
import { StudioDock } from './components/StudioDock';
import { STARTER_BLUEPRINTS } from './engine/presets';
import type {
  ActiveModelStats,
  AnimationClipSpec,
  BackdropPreset,
  BakeFps,
  DensityProfile,
  DockTab,
  LodTier,
  ModelBlueprint,
  RigArchetype,
  RigInteractionMode,
  RigSpec,
  ShadingMode,
} from './types/rig';

export default function App() {
  const viewportRef = useRef<StudioViewportHandle | null>(null);

  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [activeTab, setActiveTab] = useState<DockTab>('model');

  const [densityProfile, setDensityProfile] = useState<DensityProfile>('realistic');
  const [lodTier, setLodTier] = useState<LodTier>('LOD0');
  const [bakeFps, setBakeFps] = useState<BakeFps>(30);
  const [rootMotionEnabled, setRootMotionEnabled] = useState(true);

  const [stats, setStats] = useState<ActiveModelStats>({
    name: STARTER_BLUEPRINTS[0].name,
    archetype: STARTER_BLUEPRINTS[0].archetype,
    vertexCount: 0,
    triangleCount: 0,
    quadCount: 0,
    vertToTriRatio: 0,
    partCount: 0,
    boneCount: 67,
    isRigged: true,
    lodTier: 'LOD0',
    densityProfile: 'realistic',
    textureResolution: 4096,
    udimPaddingPx: 12,
    manifoldVerified: true,
  });
  const [rigSpec, setRigSpec] = useState<RigSpec | null>(null);
  const [selectedBoneName, setSelectedBoneName] = useState<string | null>(null);

  // Model generation state
  const [modelPrompt, setModelPrompt] = useState('');
  const [archetypeHint, setArchetypeHint] = useState<RigArchetype | 'auto'>('auto');
  const [isGeneratingModel, setIsGeneratingModel] = useState(false);

  // Auto-rig state
  const [rigHint, setRigHint] = useState('');
  const [isAutoRigging, setIsAutoRigging] = useState(false);
  const [interactionMode, setInteractionMode] = useState<RigInteractionMode>('orbit');
  const [showSkeleton, setShowSkeleton] = useState(true);

  // Animation state
  const [clips, setClips] = useState<AnimationClipSpec[]>([]);
  const [activeClipId, setActiveClipId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0);
  const [playbackTime, setPlaybackTime] = useState(0);
  const [playbackDuration, setPlaybackDuration] = useState(2.4);
  const [animPrompt, setAnimPrompt] = useState('');
  const [isGeneratingAnim, setIsGeneratingAnim] = useState(false);

  // Viewport look
  const [shadingMode, setShadingMode] = useState<ShadingMode>('pbr');
  const [backdrop, setBackdrop] = useState<BackdropPreset>('obsidian');

  // Error banner
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      viewportRef.current?.loadBlueprint(STARTER_BLUEPRINTS[0]);
    }, 30);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((prev) => !prev);
      } else if (e.key === ' ') {
        e.preventDefault();
        setIsPlaying((prev) => {
          const next = !prev;
          viewportRef.current?.setPlaybackState(next, playbackSpeed);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [playbackSpeed]);

  const handleModelUpdated = useCallback(
    (nextStats: ActiveModelStats, nextRig: RigSpec | null, nextClips: AnimationClipSpec[]) => {
      setStats(nextStats);
      setRigSpec(nextRig);
      setClips(nextClips);
      setActiveClipId(nextClips[0]?.id ?? null);
      setIsPlaying(nextClips.length > 0);
      setSelectedBoneName(nextRig?.bones[1]?.name ?? nextRig?.bones[0]?.name ?? null);
      if (nextClips[0]) {
        setPlaybackDuration(nextClips[0].duration);
      }
    },
    [],
  );

  const handleGenerateModel = async () => {
    const prompt = modelPrompt.trim();
    if (!prompt) return;
    setErrorMessage(null);
    setIsGeneratingModel(true);
    try {
      const res = await fetch('/api/ai/generate-model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, archetypeHint }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate 3D model blueprint.');
      }
      const blueprint = data.blueprint as ModelBlueprint;
      viewportRef.current?.loadBlueprint(blueprint);
      setActiveTab('animate');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to generate 3D model.');
    } finally {
      setIsGeneratingModel(false);
    }
  };

  const handleImportFile = async (file: File) => {
    setErrorMessage(null);
    try {
      await viewportRef.current?.importModelFile(file);
      setActiveTab('rig');
      setShowSkeleton(true);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to import mesh file.');
    }
  };

  const handleRunAutoRig = async () => {
    const signature = viewportRef.current?.getSpatialSignature();
    if (!signature) {
      setErrorMessage('No mesh loaded to auto-rig.');
      return;
    }
    setErrorMessage(null);
    setIsAutoRigging(true);
    try {
      const screenshotBase64 = viewportRef.current?.captureScreenshot() ?? null;
      const res = await fetch('/api/ai/auto-rig', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelName: stats.name,
          hint: rigHint.trim(),
          signature,
          screenshotBase64,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Auto-rigging failed.');
      }
      const nextRig = data.rig as RigSpec;
      viewportRef.current?.applyRig(nextRig);
      setShowSkeleton(true);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Auto-rigging failed.');
    } finally {
      setIsAutoRigging(false);
    }
  };

  const handleGenerateAnim = async () => {
    const prompt = animPrompt.trim();
    if (!prompt || !rigSpec) return;
    setErrorMessage(null);
    setIsGeneratingAnim(true);
    try {
      const res = await fetch('/api/ai/generate-animation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          archetype: stats.archetype,
          bones: rigSpec.bones.map((b) => ({
            name: b.name,
            parent: b.parent,
            role: b.role,
            side: b.side,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Animation generation failed.');
      }
      const rawClip = data.clip as Omit<AnimationClipSpec, 'id' | 'source'>;
      const newClip: AnimationClipSpec = {
        ...rawClip,
        id: `ai-${Date.now()}`,
        source: 'ai',
      };
      const updatedClips = [...clips, newClip];
      setClips(updatedClips);
      setActiveClipId(newClip.id);
      setIsPlaying(true);
      setPlaybackDuration(newClip.duration);
      viewportRef.current?.setClips(updatedClips, newClip.id);
      viewportRef.current?.setPlaybackState(true, playbackSpeed);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Animation generation failed.');
    } finally {
      setIsGeneratingAnim(false);
    }
  };

  const handlePlayClip = (clipId: string) => {
    setActiveClipId(clipId);
    setIsPlaying(true);
    const found = clips.find((c) => c.id === clipId);
    if (found) setPlaybackDuration(found.duration);
    viewportRef.current?.playClip(clipId);
    viewportRef.current?.setPlaybackState(true, playbackSpeed);
  };

  const handleTogglePlay = () => {
    const next = !isPlaying;
    setIsPlaying(next);
    viewportRef.current?.setPlaybackState(next, playbackSpeed);
  };

  const handleSpeedChange = (s: number) => {
    setPlaybackSpeed(s);
    viewportRef.current?.setPlaybackState(isPlaying, s);
  };

  const handleScrubTime = (t: number) => {
    setIsPlaying(false);
    setPlaybackTime(t);
    viewportRef.current?.setPlaybackState(false, playbackSpeed, t);
  };

  const handleInteractionModeChange = (mode: RigInteractionMode) => {
    setInteractionMode(mode);
    if (mode === 'pose' || mode === 'edit_joints') {
      setShowSkeleton(true);
      if (mode === 'edit_joints') {
        setIsPlaying(false);
        viewportRef.current?.resetPose();
      }
    }
  };

  const handleResetPose = () => {
    setIsPlaying(false);
    viewportRef.current?.resetPose();
  };

  const isLightBackdrop = backdrop === 'daylight';

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#0b0e14]">
      <StudioViewport
        ref={viewportRef}
        shadingMode={shadingMode}
        backdrop={backdrop}
        showSkeleton={showSkeleton}
        interactionMode={interactionMode}
        selectedBoneName={selectedBoneName}
        densityProfile={densityProfile}
        lodTier={lodTier}
        bakeFps={bakeFps}
        rootMotionEnabled={rootMotionEnabled}
        onSelectBone={setSelectedBoneName}
        onModelUpdated={handleModelUpdated}
        onPlaybackTime={(t, d) => {
          setPlaybackTime(t);
          setPlaybackDuration(d);
        }}
        onError={setErrorMessage}
      />

      {/* Minimal Top-Left Brand & Unboxed Pipeline Readout */}
      <div className="fixed top-5 left-6 z-20 pointer-events-none">
        <h1
          className={`font-display text-lg font-semibold tracking-tight ${
            isLightBackdrop ? 'text-slate-900' : 'text-slate-100'
          }`}
        >
          RigForge Studio
        </h1>
        <div
          className={`flex flex-wrap items-center gap-1.5 text-xs mt-0.5 tabular-nums ${
            isLightBackdrop ? 'text-slate-600' : 'text-slate-400'
          }`}
        >
          <span className="font-medium">{stats.name}</span>
          <span aria-hidden="true">·</span>
          <span>{stats.lodTier}</span>
          <span aria-hidden="true">·</span>
          <span>{stats.triangleCount.toLocaleString()} tris</span>
          <span aria-hidden="true">·</span>
          <span>{(stats.vertToTriRatio * 100).toFixed(1)}% v/t</span>
          <span aria-hidden="true">·</span>
          <span>{stats.isRigged ? `${stats.boneCount} bones` : 'Unrigged'}</span>
          <span aria-hidden="true">·</span>
          <span>{stats.textureResolution}px PBR</span>
        </div>
      </div>

      {errorMessage && (
        <div className="fixed top-5 right-6 z-40 max-w-sm bg-[#1b1215] border border-red-500/60 text-red-100 px-4 py-3 rounded-lg shadow-xl flex items-start gap-3">
          <p className="text-xs leading-relaxed flex-1">{errorMessage}</p>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            aria-label="Dismiss error"
            className="text-red-300 hover:text-white shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <StudioDock
        collapsed={dockCollapsed}
        onToggleCollapse={() => setDockCollapsed((p) => !p)}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        stats={stats}
        rigSpec={rigSpec}
        modelPrompt={modelPrompt}
        onModelPromptChange={setModelPrompt}
        archetypeHint={archetypeHint}
        onArchetypeHintChange={setArchetypeHint}
        densityProfile={densityProfile}
        onDensityProfileChange={setDensityProfile}
        isGeneratingModel={isGeneratingModel}
        onGenerateModel={handleGenerateModel}
        onLoadStarter={(idx) => viewportRef.current?.loadBlueprint(STARTER_BLUEPRINTS[idx])}
        onImportFile={handleImportFile}
        rigHint={rigHint}
        onRigHintChange={setRigHint}
        isAutoRigging={isAutoRigging}
        onRunAutoRig={handleRunAutoRig}
        interactionMode={interactionMode}
        onInteractionModeChange={handleInteractionModeChange}
        showSkeleton={showSkeleton}
        onToggleSkeleton={() => setShowSkeleton((p) => !p)}
        selectedBoneName={selectedBoneName}
        onSelectBone={setSelectedBoneName}
        onMirrorRig={() => viewportRef.current?.mirrorLeftToRight()}
        onResetPose={handleResetPose}
        clips={clips}
        activeClipId={activeClipId}
        onPlayClip={handlePlayClip}
        isPlaying={isPlaying}
        onTogglePlay={handleTogglePlay}
        playbackSpeed={playbackSpeed}
        onPlaybackSpeedChange={handleSpeedChange}
        bakeFps={bakeFps}
        onBakeFpsChange={setBakeFps}
        rootMotionEnabled={rootMotionEnabled}
        onToggleRootMotion={() => setRootMotionEnabled((p) => !p)}
        playbackTime={playbackTime}
        playbackDuration={playbackDuration}
        onScrubTime={handleScrubTime}
        animPrompt={animPrompt}
        onAnimPromptChange={setAnimPrompt}
        isGeneratingAnim={isGeneratingAnim}
        onGenerateAnim={handleGenerateAnim}
        lodTier={lodTier}
        onLodTierChange={setLodTier}
        shadingMode={shadingMode}
        onShadingModeChange={setShadingMode}
        backdrop={backdrop}
        onBackdropChange={setBackdrop}
        onCameraPreset={(p) => viewportRef.current?.setCameraPreset(p)}
        onExportGLB={() => viewportRef.current?.exportGLB(stats.name)}
        onExportFBX={() => viewportRef.current?.exportFBX(stats.name)}
        onExportPbrStack={() => viewportRef.current?.exportPbrStack(stats.name)}
        onExportPNG={() => viewportRef.current?.exportPNG(stats.name)}
      />
    </main>
  );
}

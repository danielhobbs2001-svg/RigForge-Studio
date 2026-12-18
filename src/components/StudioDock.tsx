import { useRef } from 'react';
import {
  Bone,
  Camera,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  FlipHorizontal,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import type {
  ActiveModelStats,
  AnimationClipSpec,
  BackdropPreset,
  BakeFps,
  DensityProfile,
  DockTab,
  LodTier,
  RigArchetype,
  RigInteractionMode,
  RigSpec,
  ShadingMode,
} from '../types/rig';
import type { CameraPreset } from './StudioViewport';
import { LOD_CHAIN } from '../engine/canonicalSkeleton';
import {
  ANIMATION_PROMPT_SUGGESTIONS,
  MODEL_PROMPT_SUGGESTIONS,
  STARTER_BLUEPRINTS,
} from '../engine/presets';

interface StudioDockProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  activeTab: DockTab;
  onSelectTab: (tab: DockTab) => void;
  stats: ActiveModelStats;
  rigSpec: RigSpec | null;
  // Model tab
  modelPrompt: string;
  onModelPromptChange: (v: string) => void;
  archetypeHint: RigArchetype | 'auto';
  onArchetypeHintChange: (v: RigArchetype | 'auto') => void;
  densityProfile: DensityProfile;
  onDensityProfileChange: (d: DensityProfile) => void;
  isGeneratingModel: boolean;
  onGenerateModel: () => void;
  onLoadStarter: (index: number) => void;
  onImportFile: (file: File) => void;
  // Rig tab
  rigHint: string;
  onRigHintChange: (v: string) => void;
  isAutoRigging: boolean;
  onRunAutoRig: () => void;
  interactionMode: RigInteractionMode;
  onInteractionModeChange: (m: RigInteractionMode) => void;
  showSkeleton: boolean;
  onToggleSkeleton: () => void;
  selectedBoneName: string | null;
  onSelectBone: (name: string | null) => void;
  onMirrorRig: () => void;
  onResetPose: () => void;
  // Animate tab
  clips: AnimationClipSpec[];
  activeClipId: string | null;
  onPlayClip: (id: string) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  playbackSpeed: number;
  onPlaybackSpeedChange: (s: number) => void;
  bakeFps: BakeFps;
  onBakeFpsChange: (fps: BakeFps) => void;
  rootMotionEnabled: boolean;
  onToggleRootMotion: () => void;
  playbackTime: number;
  playbackDuration: number;
  onScrubTime: (t: number) => void;
  animPrompt: string;
  onAnimPromptChange: (v: string) => void;
  isGeneratingAnim: boolean;
  onGenerateAnim: () => void;
  // Export & View tab
  lodTier: LodTier;
  onLodTierChange: (l: LodTier) => void;
  shadingMode: ShadingMode;
  onShadingModeChange: (m: ShadingMode) => void;
  backdrop: BackdropPreset;
  onBackdropChange: (b: BackdropPreset) => void;
  onCameraPreset: (p: CameraPreset) => void;
  onExportGLB: () => void;
  onExportFBX: () => void;
  onExportPbrStack: () => void;
  onExportPNG: () => void;
}

const TABS: { id: DockTab; label: string }[] = [
  { id: 'model', label: 'Model' },
  { id: 'rig', label: 'Auto-Rig' },
  { id: 'animate', label: 'Animate' },
  { id: 'export', label: 'LOD & Export' },
];

export function StudioDock({
  collapsed,
  onToggleCollapse,
  activeTab,
  onSelectTab,
  stats,
  rigSpec,
  modelPrompt,
  onModelPromptChange,
  archetypeHint,
  onArchetypeHintChange,
  densityProfile,
  onDensityProfileChange,
  isGeneratingModel,
  onGenerateModel,
  onLoadStarter,
  onImportFile,
  rigHint,
  onRigHintChange,
  isAutoRigging,
  onRunAutoRig,
  interactionMode,
  onInteractionModeChange,
  showSkeleton,
  onToggleSkeleton,
  selectedBoneName,
  onSelectBone,
  onMirrorRig,
  onResetPose,
  clips,
  activeClipId,
  onPlayClip,
  isPlaying,
  onTogglePlay,
  playbackSpeed,
  onPlaybackSpeedChange,
  bakeFps,
  onBakeFpsChange,
  rootMotionEnabled,
  onToggleRootMotion,
  playbackTime,
  playbackDuration,
  onScrubTime,
  animPrompt,
  onAnimPromptChange,
  isGeneratingAnim,
  onGenerateAnim,
  lodTier,
  onLodTierChange,
  shadingMode,
  onShadingModeChange,
  backdrop,
  onBackdropChange,
  onCameraPreset,
  onExportGLB,
  onExportFBX,
  onExportPbrStack,
  onExportPNG,
}: StudioDockProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const selectedBone = rigSpec?.bones.find((b) => b.name === selectedBoneName) ?? null;

  return (
    <div
      className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-30 w-[min(960px,94vw)] transition-transform duration-300 ease-out pointer-events-none ${
        collapsed ? 'translate-y-[calc(100%+20px)]' : 'translate-y-0'
      }`}
    >
      <div className="flex justify-center mb-1.5 pointer-events-auto">
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={collapsed ? 'Show Controls' : 'Hide Controls'}
          className="flex items-center gap-1.5 px-3 py-1 rounded-t-lg bg-[#10151f]/95 border border-b-0 border-slate-700/70 text-xs font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          <span>{collapsed ? 'Show Controls (H)' : 'Hide Controls (H)'}</span>
        </button>
      </div>

      <div className="pointer-events-auto bg-[#10151f]/95 border border-slate-700/70 rounded-xl shadow-2xl overflow-hidden">
        {/* Dock Header Bar */}
        <div className="flex items-center justify-between gap-4 px-4 py-2.5 border-b border-slate-800/90">
          <div className="flex items-center gap-1 p-0.5 bg-[#0b0e14] rounded-lg border border-slate-800">
            {TABS.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onSelectTab(t.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="hidden sm:flex items-center gap-2 text-xs text-slate-400 shrink-0">
            <button
              type="button"
              onClick={onToggleSkeleton}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-700/70 text-slate-300 hover:text-white hover:border-slate-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {showSkeleton ? <Eye className="w-3.5 h-3.5 text-sky-400" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>{showSkeleton ? 'Rig Visible' : 'Rig Hidden'}</span>
            </button>
            <button
              type="button"
              onClick={onExportFBX}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-sky-400" />
              <span>Export FBX</span>
            </button>
            <button
              type="button"
              onClick={onExportGLB}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-amber-400" />
              <span>Export GLB</span>
            </button>
          </div>
        </div>

        {/* Tab Body */}
        <div className="p-4">
          {activeTab === 'model' && (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={modelPrompt}
                  onChange={(e) => onModelPromptChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !isGeneratingModel) onGenerateModel();
                  }}
                  placeholder="Describe any 3D character, mech, or creature (built in A-Pose with 67-bone UE5 rig)..."
                  className="flex-1 min-w-0 px-3.5 py-2 rounded-lg bg-[#0b0e14] border border-slate-700/80 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
                />
                <select
                  value={densityProfile}
                  onChange={(e) => onDensityProfileChange(e.target.value as DensityProfile)}
                  aria-label="Polygon Budget"
                  className="px-3 py-2 rounded-lg bg-[#0b0e14] border border-slate-700/80 text-xs font-medium text-slate-200 focus:outline-none focus:border-amber-500 shrink-0"
                >
                  <option value="stylized">Stylized (~32K tris)</option>
                  <option value="realistic">Realistic (~76K tris)</option>
                </select>
                <select
                  value={archetypeHint}
                  onChange={(e) => onArchetypeHintChange(e.target.value as RigArchetype | 'auto')}
                  aria-label="Rig Archetype"
                  className="px-3 py-2 rounded-lg bg-[#0b0e14] border border-slate-700/80 text-xs font-medium text-slate-200 focus:outline-none focus:border-amber-500 shrink-0"
                >
                  <option value="auto">Auto Archetype</option>
                  <option value="mech">Mech / Armor</option>
                  <option value="biped">Biped Humanoid</option>
                  <option value="quadruped">Quadruped</option>
                  <option value="avian">Winged / Avian</option>
                  <option value="creature">Creature</option>
                </select>
                <button
                  type="button"
                  disabled={isGeneratingModel || !modelPrompt.trim()}
                  onClick={onGenerateModel}
                  className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isGeneratingModel ? 'Sculpting & Rigging...' : 'Generate 3D'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-1.5 overflow-x-auto studio-scroll">
                  <span className="text-xs text-slate-500 whitespace-nowrap mr-1">Starters:</span>
                  {STARTER_BLUEPRINTS.map((bp, idx) => (
                    <button
                      key={bp.name}
                      type="button"
                      onClick={() => onLoadStarter(idx)}
                      className={`px-2.5 py-1 rounded-md text-xs border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        stats.name === bp.name
                          ? 'bg-slate-800 border-amber-500/70 text-amber-300'
                          : 'bg-[#0b0e14] border-slate-800 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      {bp.name}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".glb,.gltf,.obj,.stl"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) onImportFile(file);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0b0e14] border border-slate-700 hover:border-sky-500 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 text-sky-400" />
                    <span>Import Mesh (.glb / .obj / .stl)</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2 overflow-x-auto studio-scroll pt-0.5">
                <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">Ideas:</span>
                {MODEL_PROMPT_SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => onModelPromptChange(s)}
                    className="px-2.5 py-1 rounded-md bg-[#0b0e14]/70 hover:bg-slate-800 text-xs text-slate-400 hover:text-slate-200 border border-slate-800/80 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {s.length > 44 ? `${s.slice(0, 44)}...` : s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'rig' && (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={rigHint}
                  onChange={(e) => onRigHintChange(e.target.value)}
                  placeholder="Optional rig hint (auto-normalizes bipeds/mechs to UE5 67-bone A-Pose skeleton)..."
                  className="flex-1 min-w-0 px-3.5 py-2 rounded-lg bg-[#0b0e14] border border-slate-700/80 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  disabled={isAutoRigging}
                  onClick={onRunAutoRig}
                  className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>{isAutoRigging ? 'Analyzing Mesh & Rigging...' : 'AI Auto-Rig Mesh'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 p-0.5 bg-[#0b0e14] rounded-lg border border-slate-800">
                  {(
                    [
                      { id: 'orbit', label: 'Orbit View' },
                      { id: 'pose', label: 'Pose Bones' },
                      { id: 'edit_joints', label: 'Edit Joints' },
                    ] as { id: RigInteractionMode; label: string }[]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onInteractionModeChange(m.id)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        interactionMode === m.id
                          ? 'bg-sky-500 text-slate-950 font-semibold'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!rigSpec}
                    onClick={onMirrorRig}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0b0e14] border border-slate-700/80 text-xs text-slate-300 hover:text-white disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <FlipHorizontal className="w-3.5 h-3.5" />
                    <span>Mirror L → R</span>
                  </button>
                  <button
                    type="button"
                    disabled={!rigSpec}
                    onClick={() =>
                      onShadingModeChange(shadingMode === 'weights' ? 'pbr' : 'weights')
                    }
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      shadingMode === 'weights'
                        ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                        : 'bg-[#0b0e14] border-slate-700/80 text-slate-300 hover:text-white'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Weight Heatmap</span>
                  </button>
                  <button
                    type="button"
                    disabled={!rigSpec}
                    onClick={onResetPose}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0b0e14] border border-slate-700/80 text-xs text-slate-300 hover:text-white disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>A-Pose Bind</span>
                  </button>
                </div>
              </div>

              {rigSpec && rigSpec.bones.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-slate-400 tabular-nums">
                    <span>
                      {rigSpec.bones.length} bones · 4 influences/vert · A-Pose
                      {selectedBone && (
                        <>
                          {' · '}
                          <span className="text-amber-400 font-medium">{selectedBone.name}</span>
                          {' · '}
                          <span className="font-mono text-slate-300">
                            ({selectedBone.worldPosition.map((n) => n.toFixed(2)).join(', ')})
                          </span>
                        </>
                      )}
                    </span>
                    {rigSpec.confidenceNote && (
                      <span className="hidden md:inline text-slate-500 truncate max-w-[300px]">
                        {rigSpec.confidenceNote}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto studio-scroll pb-1">
                    {rigSpec.bones.map((b) => {
                      const active = selectedBoneName === b.name;
                      return (
                        <button
                          key={b.name}
                          type="button"
                          onClick={() => onSelectBone(active ? null : b.name)}
                          className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            active
                              ? 'bg-amber-500/20 border-amber-500 text-amber-300 font-medium'
                              : 'bg-[#0b0e14] border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                          }`}
                        >
                          <Bone className="w-3 h-3" />
                          <span>{b.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-400">
                  Mesh is currently unrigged. Click <strong className="text-slate-200">AI Auto-Rig Mesh</strong> to map the UE5 67-bone skeleton and bind normalized 4-influence skin weights.
                </p>
              )}
            </div>
          )}

          {activeTab === 'animate' && (
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={!stats.isRigged || clips.length === 0}
                  onClick={onTogglePlay}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 transition-colors shrink-0 cursor-pointer"
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                </button>

                <input
                  type="range"
                  min={0}
                  max={Math.max(playbackDuration, 0.1)}
                  step={0.01}
                  value={Math.min(playbackTime, Math.max(playbackDuration, 0.1))}
                  onChange={(e) => onScrubTime(parseFloat(e.target.value))}
                  disabled={!stats.isRigged || clips.length === 0}
                  className="flex-1 studio-slider"
                />

                <span className="font-mono tabular-nums text-xs text-slate-300 w-24 text-right shrink-0">
                  {playbackTime.toFixed(2)}s / {playbackDuration.toFixed(2)}s
                </span>

                <select
                  value={playbackSpeed}
                  onChange={(e) => onPlaybackSpeedChange(parseFloat(e.target.value))}
                  aria-label="Playback Speed"
                  className="px-2 py-1 rounded-md bg-[#0b0e14] border border-slate-700/80 font-mono tabular-nums text-xs text-slate-200 shrink-0"
                >
                  <option value={0.25}>0.25x</option>
                  <option value={0.5}>0.5x</option>
                  <option value={1}>1.0x</option>
                  <option value={1.5}>1.5x</option>
                  <option value={2}>2.0x</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 overflow-x-auto studio-scroll">
                  <span className="text-xs text-slate-500 whitespace-nowrap mr-1">Clips:</span>
                  {clips.length > 0 ? (
                    clips.map((c) => {
                      const active = activeClipId === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => onPlayClip(c.id)}
                          className={`px-3 py-1 rounded-md text-xs border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            active
                              ? 'bg-sky-500/20 border-sky-400 text-sky-200 font-medium'
                              : 'bg-[#0b0e14] border-slate-800 text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          {c.name}
                          {c.source === 'ai' ? ' · AI' : ''}
                        </button>
                      );
                    })
                  ) : (
                    <span className="text-xs text-slate-500">Auto-rig the mesh first to unlock skeletal animations.</span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="flex items-center gap-0.5 p-0.5 bg-[#0b0e14] rounded-md border border-slate-800">
                    {([30, 60] as BakeFps[]).map((fps) => (
                      <button
                        key={fps}
                        type="button"
                        onClick={() => onBakeFpsChange(fps)}
                        className={`px-2 py-0.5 rounded text-xs font-mono tabular-nums cursor-pointer transition-colors ${
                          bakeFps === fps
                            ? 'bg-amber-500 text-slate-950 font-semibold'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {fps} FPS
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={onToggleRootMotion}
                    className={`px-2.5 py-1 rounded-md text-xs border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      rootMotionEnabled
                        ? 'bg-sky-500/20 border-sky-500 text-sky-200'
                        : 'bg-[#0b0e14] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {rootMotionEnabled ? 'Root Motion: On' : 'Root Motion: In-Place'}
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={animPrompt}
                  onChange={(e) => onAnimPromptChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !isGeneratingAnim && stats.isRigged) onGenerateAnim();
                  }}
                  placeholder="Describe a skeletal motion (baked at 30/60 FPS with root motion)..."
                  className="flex-1 min-w-0 px-3.5 py-2 rounded-lg bg-[#0b0e14] border border-slate-700/80 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  disabled={!stats.isRigged || isGeneratingAnim || !animPrompt.trim()}
                  onClick={onGenerateAnim}
                  className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isGeneratingAnim ? 'Baking Keys...' : 'Generate Motion'}</span>
                </button>
              </div>

              <div className="flex items-center gap-2 overflow-x-auto studio-scroll">
                <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">Presets:</span>
                {ANIMATION_PROMPT_SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => onAnimPromptChange(s)}
                    className="px-2.5 py-1 rounded-md bg-[#0b0e14]/70 hover:bg-slate-800 text-xs text-slate-400 hover:text-slate-200 border border-slate-800/80 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'export' && (
            <div className="space-y-3">
              {/* LOD Chain Selector & Live Topology Verification */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
                <div className="flex items-center gap-1 p-0.5 bg-[#0b0e14] rounded-lg border border-slate-800">
                  {(['LOD0', 'LOD1', 'LOD2', 'LOD3'] as LodTier[]).map((tier) => {
                    const spec = LOD_CHAIN[tier];
                    const active = lodTier === tier;
                    return (
                      <button
                        key={tier}
                        type="button"
                        onClick={() => onLodTierChange(tier)}
                        className={`px-2.5 py-1 rounded-md text-xs font-mono tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-amber-500 text-slate-950 font-semibold'
                            : 'text-slate-400 hover:text-slate-100'
                        }`}
                      >
                        {tier} · {Math.round(spec.triRatio * 100)}%
                      </button>
                    );
                  })}
                </div>

                <div className="text-xs text-slate-400 tabular-nums font-mono">
                  <span>{LOD_CHAIN[lodTier].distanceRange}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{stats.triangleCount.toLocaleString()} tris</span>
                  <span aria-hidden="true"> · </span>
                  <span>{(stats.vertToTriRatio * 100).toFixed(1)}% v/t</span>
                  <span aria-hidden="true"> · </span>
                  <span>{stats.textureResolution}px PBR</span>
                  <span aria-hidden="true"> · </span>
                  <span>{stats.manifoldVerified ? 'Manifold OK' : 'Check Mesh'}</span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <span className="text-xs text-slate-400 block">Surface Shading</span>
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        { id: 'pbr', label: 'Studio PBR' },
                        { id: 'clay', label: 'Clay' },
                        { id: 'wireframe', label: 'Wire' },
                        { id: 'weights', label: 'Weights' },
                      ] as { id: ShadingMode; label: string }[]
                    ).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => onShadingModeChange(s.id)}
                        className={`px-2.5 py-1.5 rounded-md text-xs border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          shadingMode === s.id
                            ? 'bg-amber-500 text-slate-950 border-amber-500 font-semibold'
                            : 'bg-[#0b0e14] border-slate-800 text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs text-slate-400 block">Stage Backdrop</span>
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        { id: 'obsidian', label: 'Obsidian' },
                        { id: 'daylight', label: 'Daylight' },
                        { id: 'blueprint', label: 'Blueprint' },
                      ] as { id: BackdropPreset; label: string }[]
                    ).map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => onBackdropChange(b.id)}
                        className={`px-2.5 py-1.5 rounded-md text-xs border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          backdrop === b.id
                            ? 'bg-sky-500 text-slate-950 border-sky-500 font-semibold'
                            : 'bg-[#0b0e14] border-slate-800 text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        {b.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs text-slate-400 block">Camera Angle</span>
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        { id: 'three_quarter', label: '3/4' },
                        { id: 'front', label: 'Front' },
                        { id: 'side', label: 'Side' },
                        { id: 'back', label: 'Back' },
                        { id: 'top', label: 'Top' },
                      ] as { id: CameraPreset; label: string }[]
                    ).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => onCameraPreset(c.id)}
                        className="px-2.5 py-1.5 rounded-md text-xs bg-[#0b0e14] border border-slate-800 text-slate-300 hover:border-slate-500 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                <span className="text-xs text-slate-400 tabular-nums">
                  UDIM 0–1 ({stats.udimPaddingPx}px pad) · {bakeFps} FPS baked · {stats.boneCount} bones
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onExportPNG}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5 text-sky-400" />
                    <span>Render PNG</span>
                  </button>
                  <button
                    type="button"
                    onClick={onExportPbrStack}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-700 hover:border-amber-500 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5 text-amber-400" />
                    <span>PBR Maps ({stats.textureResolution}px)</span>
                  </button>
                  <button
                    type="button"
                    onClick={onExportFBX}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export .FBX</span>
                  </button>
                  <button
                    type="button"
                    onClick={onExportGLB}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export .GLB</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

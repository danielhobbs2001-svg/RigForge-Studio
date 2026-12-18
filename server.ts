import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '15mb' }));

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function handleGeminiError(res: express.Response, err: unknown, fallbackMessage: string) {
  console.error(fallbackMessage, err);
  const message = err instanceof Error ? err.message : fallbackMessage;
  if (/PERMISSION_DENIED|API_KEY_INVALID|403|400/.test(message) && /key/i.test(message)) {
    return res.status(400).json({
      error: 'Gemini API key is missing or invalid. Please configure it in Settings > Secrets.',
    });
  }
  if (/RESOURCE_EXHAUSTED|429/.test(message)) {
    return res.status(429).json({
      error: 'Gemini API rate limit reached. Please retry in a few moments.',
    });
  }
  return res.status(500).json({ error: message || fallbackMessage });
}

const rigSchema = {
  type: 'object',
  properties: {
    archetype: {
      type: 'string',
      enum: ['biped', 'quadruped', 'mech', 'avian', 'creature'],
    },
    symmetryAxis: {
      type: 'string',
      enum: ['x', 'none'],
    },
    confidenceNote: { type: 'string' },
    bones: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          parent: { type: ['string', 'null'] },
          worldPosition: {
            type: 'array',
            items: { type: 'number' },
          },
          influenceRadius: { type: 'number' },
          role: {
            type: 'string',
            enum: [
              'root',
              'pelvis',
              'spine',
              'chest',
              'neck',
              'head',
              'clavicle',
              'upper_arm',
              'forearm',
              'hand',
              'finger',
              'thigh',
              'shin',
              'foot',
              'ball',
              'twist',
              'ik_helper',
              'tail',
              'wing',
              'extra',
            ],
          },
          side: {
            type: 'string',
            enum: ['left', 'right', 'center'],
          },
        },
        required: ['name', 'parent', 'worldPosition', 'influenceRadius', 'role', 'side'],
      },
    },
  },
  required: ['archetype', 'symmetryAxis', 'bones'],
};

const modelBlueprintSchema = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    archetype: {
      type: 'string',
      enum: ['biped', 'quadruped', 'mech', 'avian', 'creature'],
    },
    summary: { type: 'string' },
    parts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          boneHint: { type: 'string' },
          shape: {
            type: 'string',
            enum: [
              'human_head',
              'human_torso',
              'human_limb',
              'human_boot',
              'garment_skirt',
              'lathe',
              'capsule',
              'tapered_box',
              'sphere',
              'cylinder',
              'extrude_fin',
            ],
          },
          position: { type: 'array', items: { type: 'number' } },
          rotation: { type: 'array', items: { type: 'number' } },
          scale: { type: 'array', items: { type: 'number' } },
          topScale: { type: 'number' },
          profilePoints: {
            type: 'array',
            items: {
              type: 'array',
              items: { type: 'number' },
            },
          },
          material: {
            type: 'object',
            properties: {
              color: { type: 'string' },
              metalness: { type: 'number' },
              roughness: { type: 'number' },
              surfaceType: {
                type: 'string',
                enum: [
                  'human_skin',
                  'chainmail',
                  'hammered_steel',
                  'leather',
                  'woven_cloth',
                  'hair',
                  'wood',
                  'gold_trim',
                  'scale_armor',
                  'brushed_alloy',
                  'bone',
                  'stone',
                ],
              },
              wearLevel: { type: 'number' },
              emissive: { type: 'string' },
              emissiveIntensity: { type: 'number' },
              clearcoat: { type: 'number' },
            },
            required: ['color', 'metalness', 'roughness', 'surfaceType'],
          },
        },
        required: ['id', 'name', 'boneHint', 'shape', 'position', 'rotation', 'scale', 'material'],
      },
    },
    rig: rigSchema,
  },
  required: ['name', 'archetype', 'summary', 'parts', 'rig'],
};

const animationSchema = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    duration: { type: 'number' },
    loop: {
      type: 'string',
      enum: ['repeat', 'once', 'pingpong'],
    },
    tracks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          boneName: { type: 'string' },
          times: {
            type: 'array',
            items: { type: 'number' },
          },
          rotationsDeg: {
            type: 'array',
            items: {
              type: 'array',
              items: { type: 'number' },
            },
          },
          positions: {
            type: 'array',
            items: {
              type: 'array',
              items: { type: 'number' },
            },
          },
        },
        required: ['boneName', 'times', 'rotationsDeg'],
      },
    },
  },
  required: ['name', 'duration', 'loop', 'tracks'],
};

app.post('/api/ai/generate-model', async (req, res) => {
  try {
    const prompt = String(req.body?.prompt || '').trim();
    const archetypeHint = String(req.body?.archetypeHint || 'auto').trim();
    if (!prompt) {
      return res.status(400).json({ error: 'Please provide a 3D model prompt.' });
    }

    const ai = getGeminiClient();
    const systemInstruction = `You are a senior AAA 3D character artist and technical rigger.
Generate a REALISTIC, anatomically proportioned, richly textured multi-part 3D character/creature/mech blueprint AND its matching skeletal rig in Three.js world coordinates. Never create blocky, low-poly, or toy-like silhouettes when the user asks for a human or realistic character.

CRITICAL ANATOMICAL & COORDINATE CONVENTIONS:
- Ground plane is y = 0. Boots/feet rest cleanly at y = 0. Total human height is ~1.80 to 1.88 meters (8-head heroic/realistic human proportion: head ~0.24m tall at y~1.66, neck y~1.52, chest y~1.22..1.42, pelvis y~0.94, thighs y~0.70, calves y~0.29, feet y~0.048).
- Bind Pose MUST be a clean A-Pose for humanoids/mechs:
  * upperarm_l at ~[0.28, 1.33, 0] rotation [0, 0, 0.785]
  * upperarm_r at ~[-0.28, 1.33, 0] rotation [0, 0, -0.785]
  * lowerarm_l at ~[0.47, 1.14, 0.01] rotation [-0.1, 0, 0.785]
  * lowerarm_r at ~[-0.47, 1.14, 0.01] rotation [-0.1, 0, -0.785]
  * hand_l at ~[0.57, 1.04, 0.03], hand_r at ~[-0.57, 1.04, 0.03]
  * legs straight down at x = +/-0.115.
- Character faces +Z. Character's left side is +X, right side is -X (mirror symmetric pairs cleanly across X!).
- For ANY human, medieval warrior, knight, peasant, soldier, etc., YOU MUST USE OUR SCULPTED ANATOMICAL SHAPES:
  * "human_head": sculpted human cranium, brow, eye sockets, nose, cheekbones, jaw, ears (the PBR engine maps realistic eyes, brows, lips, pores & stubble directly onto its UVs when surfaceType === "human_skin"!). Use realistic skin hex colors like "#d9a485", "#c88d6b", "#7a4e36", etc. Never use a helmet covering the whole head unless explicitly asked for a closed visor helm—instead add sculpted "hair" (and "beard" if fitting for a medieval man!), hood, or open crown/helm brim!
  * "human_torso": organic pectoral, ribcage, and waist musculature/tunic/gambeson/cuirass.
  * "human_limb": anatomical deltoid/bicep, forearm taper, thigh quad, calf gastrocnemius silhouette (must set boneHint accurately to upperarm_l/r, lowerarm_l/r, thigh_l/r, calf_l/r!).
  * "human_boot": contoured leather boot / medieval shoe / sabaton with heel & toe cap.
  * "garment_skirt": draped wool/linen tunic hem, kilt, tasset skirt, or cloak with realistic pleat folds.
- Build 16 to 24 layered parts covering Primary anatomy (human_head, neck, human_torso, garment_skirt, upperarm_l/r, lowerarm_l/r, hand_l/r, thigh_l/r, calf_l/r, human_boot feet) PLUS authentic Medieval/Character layers (hair, beard, belt, belt_buckle, chainmail hauberk sleeves, leather bracers, spaulders/pauldrons, hood/cloak, tunic/tabard).
- ALWAYS assign accurate PBR surfaceType per part so the 4K texture synthesizer renders photoreal micro-detail:
  * "human_skin" (roughness 0.50-0.56, metalness 0)
  * "hair" (roughness 0.65-0.75, metalness 0.02)
  * "chainmail" (roughness 0.35-0.45, metalness 0.85, metallic grey "#767e8a")
  * "hammered_steel" (roughness 0.28-0.38, metalness 0.9, "#8a929e")
  * "leather" (roughness 0.52-0.65, metalness 0.04, rich hides "#3d2618", "#543726")
  * "woven_cloth" (roughness 0.82-0.92, metalness 0, natural medieval dyes "#3d2420", "#2c3a47", "#7c6d56", "#354430")
  * "gold_trim", "scale_armor", "wood", "brushed_alloy", "bone", "stone".
- Always format material.color and material.emissive as 6-digit CSS hex strings starting with "#" (e.g. "#d9a485").
- Every part's "boneHint" MUST match a canonical UE5 bone name: root, pelvis, spine_01, spine_02, spine_03, neck_01, head, clavicle_l/r, upperarm_l/r, lowerarm_l/r, hand_l/r, thigh_l/r, calf_l/r, foot_l/r, ball_l/r.`;

    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      system_instruction: systemInstruction,
      input: `Create a realistic, high-detail, rig-ready 3D character blueprint for: "${prompt}". Archetype preference: ${archetypeHint}.`,
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: modelBlueprintSchema,
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      return res.status(502).json({ error: 'Model returned an empty blueprint.' });
    }
    const parsed = JSON.parse(raw);
    return res.json({ blueprint: parsed });
  } catch (err) {
    return handleGeminiError(res, err, 'Failed to generate 3D model blueprint.');
  }
});

app.post('/api/ai/auto-rig', async (req, res) => {
  try {
    const signature = req.body?.signature;
    const hint = String(req.body?.hint || '').trim();
    const modelName = String(req.body?.modelName || 'Imported Mesh').trim();
    const screenshotBase64 = typeof req.body?.screenshotBase64 === 'string' ? req.body.screenshotBase64 : null;

    if (!signature || !Array.isArray(signature.slices)) {
      return res.status(400).json({ error: 'Mesh spatial signature is required for AI auto-rigging.' });
    }

    const ai = getGeminiClient();
    const systemInstruction = `You are an expert 3D auto-rigging AI system.
Given a mesh's normalized 3D spatial cross-section signature (bounding box from y=0 upwards, slice extents minX..maxX, minZ..maxZ, left/right limb cluster centroids, and symmetry score) and an optional visual viewport render, synthesize a complete, anatomically accurate skeletal rig.

RULES:
- Output worldPosition [x, y, z] for every bone strictly inside or cleanly aligned to the mesh bounding box provided in signature.boundsMin and signature.boundsMax!
- The root bone (parent: null) MUST be named "root" at [0, 0, 0] ground level, with "pelvis" as its child at the pelvis/center-of-mass (~48-55% of height).
- Parent bones must appear BEFORE their children in the bones array.
- Use UE5 / Mixamo canonical bone names: root, pelvis, spine_01, spine_02, spine_03, neck_01, head, clavicle_l, upperarm_l, lowerarm_l, hand_l, clavicle_r, upperarm_r, lowerarm_r, hand_r, thigh_l, calf_l, foot_l, ball_l, thigh_r, calf_r, foot_r, ball_r (plus tail_01 or wing bones if proportions indicate tail/wings).
- Notice X-slice leftClusterX (>0) and rightClusterX (<0): use those exact X centroids to place *_l and *_r shoulder, arm, and leg joints accurately on the mesh's actual limbs!
- If the mesh is symmetric (symmetryScoreX > 0.7), mirror *_l (+X) and *_r (-X) joints cleanly.
- Calibrate influenceRadius per bone based on local slice width so skinning binds smoothly without tearing.`;

    const promptText = `Auto-rig this 3D mesh ("${modelName}"). User hint: "${hint || 'Infer best rig from geometry'}".
Spatial Signature JSON:
${JSON.stringify(signature, null, 2)}`;

    const inputPayload = screenshotBase64
      ? [
          {
            type: 'image' as const,
            mime_type: 'image/png',
            data: screenshotBase64.replace(/^data:image\/\w+;base64,/, ''),
          },
          { type: 'text' as const, text: promptText },
        ]
      : promptText;

    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      system_instruction: systemInstruction,
      input: inputPayload,
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: rigSchema,
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      return res.status(502).json({ error: 'Auto-rigger returned an empty rig.' });
    }
    const rig = JSON.parse(raw);
    return res.json({ rig });
  } catch (err) {
    return handleGeminiError(res, err, 'Failed to auto-rig mesh.');
  }
});

app.post('/api/ai/generate-animation', async (req, res) => {
  try {
    const prompt = String(req.body?.prompt || '').trim();
    const archetype = String(req.body?.archetype || 'biped');
    const bones = Array.isArray(req.body?.bones) ? req.body.bones : [];

    if (!prompt) {
      return res.status(400).json({ error: 'Please describe the animation motion.' });
    }
    if (bones.length === 0) {
      return res.status(400).json({ error: 'Active model has no skeleton bones to animate.' });
    }

    const ai = getGeminiClient();
    const systemInstruction = `You are a 3D character animator creating keyframe animations in Three.js local bone space.
Given a list of bone names, roles, and sides, generate natural, expressive, anatomically plausible keyframe rotations (in DEGREES [rx, ry, rz] XYZ Euler) and optional root hip bob offsets (positions [dx, dy, dz] relative to bind pose, small values like +/-0.08m).

CONVENTIONS:
- Local bone axes in A-Pose rest orientation:
  * +X rotation pitches forward/down (positive X bends head/spine/thigh forward).
  * Y rotation twists/yaws left (+Y) and right (-Y).
  * Z rotation rolls/abducts sideways (note: arms start in A-Pose angled ~45 deg down, so -22 deg Z on upperarm_l / +22 deg Z on upperarm_r relaxes arms closer to body).
- Root Motion: Drive forward/lateral locomotion (walk, run, jump) via "root" bone positions [dx, dy, dz] on the ground plane rather than moving "pelvis" horizontally. Keep "pelvis" positions strictly for small vertical bounce (+/-0.05m).
- Ensure seamless looping when loop === "repeat" for rotations; for root locomotion, root.position can progress linearly forward along +Z.
- Use 4 to 7 keyframes per animated bone for fluid motion with anticipation, follow-through, and secondary motion on spine_01..03, head, arms, legs, twist bones, or tail.
- Only include boneName values that exist in the provided bone list.`;

    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      system_instruction: systemInstruction,
      input: `Archetype: ${archetype}\nAvailable Bones:\n${JSON.stringify(bones)}\n\nCreate a skeletal animation clip for: "${prompt}"`,
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: animationSchema,
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      return res.status(502).json({ error: 'Animator returned an empty animation clip.' });
    }
    const clip = JSON.parse(raw);
    return res.json({ clip });
  } catch (err) {
    return handleGeminiError(res, err, 'Failed to generate AI animation.');
  }
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RigForge Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

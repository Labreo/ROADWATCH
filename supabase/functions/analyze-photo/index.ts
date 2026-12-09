// AI photo check for a road report.
// POST { "photo_path": "2026-11/abc123.jpg", "audio_path"?: "2026-11/def456.m4a" }
//   (objects already uploaded to report-photos; audio is an optional spoken description)
// → { isRoadDefect, defectType, severity, estimatedWidthM, estimatedDepthCm, hasTraffic, recommendedAction, summary,
//     looksAiGenerated, isPhotoOfScreen, authenticityNote, [spokenWords, spokenLanguage, spokenSummary] }
// Each photo (or photo + voice note) is checked once; the answer is cached in public.photo_checks.
import { createClient } from 'jsr:@supabase/supabase-js@2';

// Tried in order: when one model's free quota is used up (or it is retired),
// the next one answers.
const MODELS = [Deno.env.get('LLM_MODEL') ?? 'gemini-2.5-flash', 'gemini-flash-latest', 'gemini-3.5-flash', 'gemini-flash-lite-latest'];
// A second key from another Google project brings its own free quota.
const KEYS = [Deno.env.get('GEMINI_API_KEY'), Deno.env.get('GEMINI_API_KEY_2')].filter((k): k is string => !!k);
const ROUTES = KEYS.flatMap(key => MODELS.map(model => ({ key, model })));
const PATH_RE = /^[0-9]{4}-[0-9]{2}\/[A-Za-z0-9_-]{8,64}\.(jpg|jpeg|png|webp|heic)$/;
const AUDIO_RE = /^[0-9]{4}-[0-9]{2}\/[A-Za-z0-9_-]{8,64}\.(m4a|mp4|aac)$/;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    isRoadDefect: { type: 'BOOLEAN', description: 'false if the photo does not show a road, footpath or drain problem' },
    defectType: {
      type: 'STRING',
      enum: ['pothole', 'paving_defect', 'waterlogging', 'missing_signage', 'debris', 'manhole_cover', 'blocked_drain', 'fallen_tree'],
    },
    severity: { type: 'STRING', enum: ['emergency', 'high', 'medium', 'low'] },
    estimatedWidthM: { type: 'NUMBER' },
    estimatedDepthCm: { type: 'NUMBER' },
    hasTraffic: { type: 'BOOLEAN', description: 'true if it is on a busy road or near a junction' },
    recommendedAction: { type: 'STRING', description: 'one short sentence a citizen understands' },
    summary: { type: 'STRING', description: 'what the photo shows, under 20 words' },
    looksAiGenerated: { type: 'BOOLEAN', description: 'true if the image looks made or edited by AI or a photo editor' },
    isPhotoOfScreen: { type: 'BOOLEAN', description: 'true if this is a photo of a screen, monitor, printout or another photo, not the road itself' },
    authenticityNote: { type: 'STRING', description: 'one short sentence on why it looks real or not' },
  },
  required: [
    'isRoadDefect', 'defectType', 'severity', 'estimatedWidthM', 'estimatedDepthCm', 'hasTraffic', 'recommendedAction', 'summary',
    'looksAiGenerated', 'isPhotoOfScreen', 'authenticityNote',
  ],
};

const VOICE_FIELDS = {
  spokenWords: { type: 'STRING', description: "the speaker's words, written in the script of the language they spoke" },
  spokenLanguage: { type: 'STRING', description: 'language spoken, e.g. Konkani, Marathi, Hindi, English' },
  spokenSummary: { type: 'STRING', description: 'what the speaker reported, in plain English for the road engineer, under 30 words' },
};
const VOICE_SCHEMA = {
  ...SCHEMA,
  properties: { ...SCHEMA.properties, ...VOICE_FIELDS },
  required: [...SCHEMA.required, 'spokenWords', 'spokenLanguage', 'spokenSummary'],
};

const PROMPT =
  'You inspect road damage for an Indian city. Look at the photo and fill every field. ' +
  'Estimate size from nearby objects (kerbs, tyres, feet, bikes). Severity: emergency = can cause a crash or fall now; ' +
  'high = deep or wide, fix within 2 days; medium = fix within a week; low = cosmetic. ' +
  'Categories: manhole_cover = a manhole or drain cover that is open, broken, sunken or sticking up; blocked_drain = a choked ' +
  'roadside drain or gutter; fallen_tree = a tree or large branch blocking the road. ' +
  'If the photo is not of a road, footpath, drain or road sign problem, set isRoadDefect to false. ' +
  'Also check the photo is real: a photo taken of a phone, monitor or TV screen (moire, pixel grid, bezel, glare), of a ' +
  'printout, or an image that looks generated or edited by AI (warped edges, impossible textures, melted objects) must be flagged. ' +
  'Do not flag ordinary blur, night shots or low quality phone photos.';
const VOICE_PROMPT =
  ' A voice note from the person reporting is attached. They may speak Konkani, Marathi, Hindi, English or a mix. ' +
  'Write their words in the script of the language they spoke (Devanagari for Konkani, Marathi and Hindi), ' +
  'name the language, and summarise what they reported in English. Use what they said to pick defectType and severity ' +
  'when the photo alone is unclear.';

const AUDIO_MIME: Record<string, string> = { m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac' };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

function toBase64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);

  if (!KEYS.length) return json({ error: 'The photo check is not set up yet.' }, 503);

  let path: string;
  let audioPath: string | null;
  try {
    const input = await req.json();
    path = String(input.photo_path ?? '');
    audioPath = input.audio_path ? String(input.audio_path) : null;
  } catch {
    return json({ error: 'Send JSON with photo_path' }, 400);
  }
  if (!PATH_RE.test(path)) return json({ error: 'Bad photo_path' }, 400);
  if (audioPath && !AUDIO_RE.test(audioPath)) return json({ error: 'Bad audio_path' }, 400);
  const cacheKey = audioPath ? `${path}|${audioPath}` : path;

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const cached = await db.from('photo_checks').select('result').eq('photo_path', cacheKey).maybeSingle();
  if (cached.data) return json(cached.data.result);

  const file = await db.storage.from('report-photos').download(path);
  if (file.error || !file.data) return json({ error: 'Photo not found' }, 404);
  const bytes = new Uint8Array(await file.data.arrayBuffer());
  if (bytes.length > 5 * 1024 * 1024) return json({ error: 'Photo too large' }, 413);
  const mime = file.data.type || 'image/jpeg';

  const parts: Record<string, unknown>[] = [
    { text: PROMPT + (audioPath ? VOICE_PROMPT : '') },
    { inline_data: { mime_type: mime, data: toBase64(bytes) } },
  ];
  if (audioPath) {
    const audio = await db.storage.from('report-photos').download(audioPath);
    if (audio.error || !audio.data) return json({ error: 'Voice note not found' }, 404);
    const audioBytes = new Uint8Array(await audio.data.arrayBuffer());
    if (audioBytes.length > 2 * 1024 * 1024) return json({ error: 'Voice note too long' }, 413);
    parts.push({ inline_data: { mime_type: AUDIO_MIME[audioPath.split('.').pop()!], data: toBase64(audioBytes) } });
  }

  const body = JSON.stringify({
    contents: [{ role: 'user', parts }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: audioPath ? VOICE_SCHEMA : SCHEMA },
  });
  let res: Response | null = null;
  let model = MODELS[0];
  const t0 = Date.now();
  for (const route of ROUTES) {
    if (Date.now() - t0 > 90_000) break; // the citizen is waiting; file without the check
    model = route.model;
    const key = route.key;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body,
        signal: AbortSignal.timeout(25_000),
      });
    } catch {
      res = null; // timed out: try the next model
      continue;
    }
    if (res.status === 404 || res.status === 403 || res.status >= 500) continue;
    if (res.status === 429 && /quota/i.test((await res.clone().json().catch(() => ({})))?.error?.message ?? '')) continue;
    break;
  }
  if (!res || !res.ok) {
    return json({ error: 'The photo check is busy. Try again in a minute, or file without it.' }, res?.status === 400 ? 502 : 429);
  }

  const out = await res.json();
  const text: string | undefined = out?.candidates?.[0]?.content?.parts?.[0]?.text;
  let result: Record<string, unknown>;
  try {
    result = JSON.parse(text ?? '');
  } catch {
    return json({ error: 'The photo check gave no answer. You can still file the report.' }, 502);
  }
  await db.from('photo_checks').insert({ photo_path: cacheKey, result, model });
  return json(result);
});

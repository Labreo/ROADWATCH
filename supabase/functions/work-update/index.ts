// Proof of Work: a road engineer posts a stage photo for a report.
// POST (Authorization: Bearer <signed-in staff user's token>)
//   { "report_id": 123, "stage": "base_layer", "photo_path": "2026-12/abc123.jpg", "note": "...", "lat": 15.4, "lon": 74.0 }
// Checks, in order: a signed-in user; staff of the authority that owns the report (record_work_update);
// standing within 50 m of the report; stages only move forward; Gemini compares the before photo
// with the new one (same place? stage matches? real photo?). A fake photo is refused at any stage,
// and "completed" is refused unless the AI agrees the repair is done at the same spot.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const MODELS = [Deno.env.get('LLM_MODEL') ?? 'gemini-2.5-flash', 'gemini-flash-latest', 'gemini-3.5-flash', 'gemini-flash-lite-latest'];
const KEYS = [Deno.env.get('GEMINI_API_KEY'), Deno.env.get('GEMINI_API_KEY_2')].filter((k): k is string => !!k);
const ROUTES = KEYS.flatMap(key => MODELS.map(model => ({ key, model })));
const PATH_RE = /^[0-9]{4}-[0-9]{2}\/[A-Za-z0-9_-]{8,64}\.(jpg|jpeg|png|webp|heic)$/;
const STAGES = ['inspected', 'work_started', 'base_layer', 'surface_layer', 'completed'];
const MAX_M = 50;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const STAGE_TEXT: Record<string, string> = {
  inspected: 'an engineer has inspected the damage; the damage is still there',
  work_started: 'work has begun: the area is cleared, cut or marked, or the crew and equipment are on site',
  base_layer: 'the hole has been filled with a base layer (gravel, aggregate, or base course), not yet surfaced',
  surface_layer: 'fresh asphalt or concrete surface has been laid over the patch',
  completed: 'the repair is finished: the surface is level with the road around it and the road is open',
};

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    samePlace: { type: 'BOOLEAN', description: 'true if the two photos show the same spot (same kerb, markings, buildings, trees or road shape)' },
    stageMatches: { type: 'BOOLEAN', description: 'true if the second photo shows the claimed stage' },
    looksAiGenerated: { type: 'BOOLEAN' },
    isPhotoOfScreen: { type: 'BOOLEAN', description: 'a photo of a screen, printout or another photo' },
    note: { type: 'STRING', description: 'one plain sentence a citizen understands about what changed' },
  },
  required: ['samePlace', 'stageMatches', 'looksAiGenerated', 'isPhotoOfScreen', 'note'],
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

function toBase64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function metres(aLat: number, aLon: number, bLat: number, bLon: number) {
  const k = Math.PI / 180;
  const x = (bLon - aLon) * k * Math.cos(((aLat + bLat) / 2) * k);
  const y = (bLat - aLat) * k;
  return Math.hypot(x, y) * 6_371_000;
}

async function gemini(parts: unknown[]): Promise<{ result: Record<string, unknown>; model: string } | null> {
  const body = JSON.stringify({
    contents: [{ role: 'user', parts }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA },
  });
  const t0 = Date.now();
  for (const { key, model } of ROUTES) {
    if (Date.now() - t0 > 60_000) break;
    let res: Response;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body,
        signal: AbortSignal.timeout(25_000),
      });
    } catch {
      continue;
    }
    if (res.status === 404 || res.status === 403 || res.status === 429 || res.status >= 500) continue;
    if (!res.ok) return null;
    const text = (await res.json())?.candidates?.[0]?.content?.parts?.[0]?.text;
    try {
      return { result: JSON.parse(text ?? ''), model };
    } catch {
      return null;
    }
  }
  return null;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: who } = token ? await db.auth.getUser(token) : { data: { user: null } };
  const user = who?.user;
  if (!user || user.is_anonymous) return json({ error: 'Sign in with your staff account first.' }, 401);

  const staff = await db.from('staff').select('authority_id, display_name').eq('user_id', user.id).maybeSingle();
  if (!staff.data) return json({ error: 'This account is not on any authority’s staff list.' }, 403);

  let input: Record<string, unknown>;
  try {
    input = await req.json();
  } catch {
    return json({ error: 'Send JSON' }, 400);
  }
  const reportId = Number(input.report_id);
  const stage = String(input.stage ?? '');
  const photoPath = String(input.photo_path ?? '');
  const note = typeof input.note === 'string' ? input.note.slice(0, 1000) : null;
  const lat = Number(input.lat);
  const lon = Number(input.lon);
  if (!Number.isInteger(reportId) || !STAGES.includes(stage) || !PATH_RE.test(photoPath) || !isFinite(lat) || !isFinite(lon)) {
    return json({ error: 'Need report_id, stage, photo_path, lat and lon.' }, 400);
  }

  const report = await db.from('report_feed').select('id, lat, lon, photo_path, authority_id, category').eq('id', reportId).maybeSingle();
  if (!report.data) return json({ error: 'Report not found' }, 404);
  if (report.data.authority_id !== staff.data.authority_id) {
    return json({ error: 'This report belongs to another authority.' }, 403);
  }
  const distance = metres(lat, lon, report.data.lat, report.data.lon);
  if (distance > MAX_M) {
    return json({ error: `You are ${Math.round(distance)} m from the report. Stand within ${MAX_M} m to post an update.`, distance_m: distance }, 422);
  }

  // Before photo: the latest earlier stage photo, else the citizen's report photo.
  const prev = await db.from('work_updates').select('photo_path, stage').eq('report_id', reportId)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  const beforePath: string | null = prev.data?.photo_path ?? report.data.photo_path ?? null;

  const after = await db.storage.from('report-photos').download(photoPath);
  if (after.error || !after.data) return json({ error: 'Photo not found' }, 404);
  const afterBytes = new Uint8Array(await after.data.arrayBuffer());
  if (afterBytes.length > 5 * 1024 * 1024) return json({ error: 'Photo too large' }, 413);

  let check: Record<string, unknown> | null = null;
  if (KEYS.length) {
    const parts: unknown[] = [];
    let prompt = `You check road repair progress photos for an Indian city. The engineer says the stage is "${stage}": ${STAGE_TEXT[stage]}. `;
    if (beforePath) {
      const before = await db.storage.from('report-photos').download(beforePath);
      if (before.data) {
        prompt += 'Photo 1 is the earlier photo of the damage. Photo 2 is the new photo. Decide whether they show the same spot ' +
          '(angle and light may differ) and whether photo 2 shows the claimed stage. ';
        parts.push({ text: prompt + 'Also flag photo 2 if it is AI-made or a photo of a screen.' });
        parts.push({ inline_data: { mime_type: before.data.type || 'image/jpeg', data: toBase64(new Uint8Array(await before.data.arrayBuffer())) } });
      }
    }
    if (!parts.length) parts.push({ text: prompt + 'There is no earlier photo, so set samePlace to true. Flag the photo if it is AI-made or a photo of a screen.' });
    parts.push({ inline_data: { mime_type: after.data.type || 'image/jpeg', data: toBase64(afterBytes) } });
    const out = await gemini(parts);
    if (out) check = { ...out.result, model: out.model, before_photo: beforePath };
  }

  if (check && (check.looksAiGenerated || check.isPhotoOfScreen)) {
    return json({ error: 'This photo looks like a photo of a screen or an AI image. Take a fresh photo on site.', check }, 422);
  }
  if (stage === 'completed') {
    if (!check) return json({ error: 'The photo check is busy, and a repair can only be closed after it. Try again in a minute.' }, 503);
    if (!check.samePlace || !check.stageMatches) {
      return json({ error: `The photo doesn’t show a finished repair at the same spot. ${check.note ?? ''}`.trim(), check }, 422);
    }
  }

  const { data, error } = await db.rpc('record_work_update', {
    p_report_id: reportId, p_stage: stage, p_photo_path: photoPath, p_note: note,
    p_distance_m: Math.round(distance * 10) / 10, p_check: check, p_user: user.id,
  });
  if (error) return json({ error: error.message }, error.code === '42501' ? 403 : 422);
  return json({ ...data, check });
});

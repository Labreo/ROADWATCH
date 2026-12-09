// Look for potholes in public street-level photos of one road.
//
// POST { "road_id": 428, "max": 12 }   header  x-scan-key: <SCAN_KEY secret>
//
// 1. Ask Mapillary for photos in the ~1 km squares the road passes through.
// 2. Keep photos taken on the road, not checked before, one per 30 m, newest first.
// 3. Gemini looks at each photo; every answer is saved in street_scans.
// 4. A photo that looks damaged gets a second, stricter look from a stronger
//    model; it becomes a candidate only if both agree (street_is_candidate()).
// Candidates only turn into reports once a citizen at the spot confirms them.
//
// POST { "reverify": true, "max": 10 } gives older flagged photos that second look.
//
// Mapillary images are CC BY-SA 4.0. Nothing is copied: only the image id,
// position, date, photographer's username and the AI answer are stored.
import { createClient } from 'jsr:@supabase/supabase-js@2';

// Every (key, model) pair is tried in order; one whose free quota is used up
// (or whose model is retired) is skipped for the rest of the run. A second key
// from another Google project brings its own free quota.
const MODELS = [Deno.env.get('SCAN_MODEL') ?? 'gemini-2.5-flash', 'gemini-flash-latest', 'gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
const KEYS = [Deno.env.get('GEMINI_API_KEY'), Deno.env.get('GEMINI_API_KEY_2')].filter((k): k is string => !!k);
const ROUTES = KEYS.flatMap((key, k) => MODELS.map(model => ({ key, model, id: `key${k + 1}/${model}` })));
const exhausted = new Set<string>();
const GRAPH = 'https://graph.mapillary.com';
const BUDGET_MS = 100_000; // stop starting work here; the Edge Function wall-clock limit is 150 s

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    roadVisible: { type: 'BOOLEAN', description: 'true if the road surface is clearly visible in the photo' },
    isPaved: { type: 'BOOLEAN', description: 'true if the road has an asphalt or concrete surface; false for a dirt or gravel road' },
    hasDefect: { type: 'BOOLEAN', description: 'true only if a defect on the road surface is clearly visible' },
    onCarriageway: { type: 'BOOLEAN', description: 'true if the defect is on the part of the road vehicles drive on, false if beside it' },
    defectType: { type: 'STRING', enum: ['none', 'pothole', 'paving_defect', 'waterlogging', 'debris'] },
    severity: { type: 'STRING', enum: ['none', 'emergency', 'high', 'medium', 'low'] },
    confidence: { type: 'NUMBER', description: '0 to 1: how sure you are that the defect is real' },
    distanceAheadM: { type: 'NUMBER', description: 'rough distance in metres from the camera to the defect, 0 if none' },
    whereInPhoto: { type: 'STRING', description: 'where to look, e.g. "left lane, about 10 m ahead"; empty if none' },
    summary: { type: 'STRING', description: 'what the photo shows about the road, under 20 words' },
  },
  required: ['roadVisible', 'isPaved', 'hasDefect', 'onCarriageway', 'defectType', 'severity', 'confidence', 'distanceAheadM', 'whereInPhoto', 'summary'],
};

const PROMPT =
  'This is a street-level photo taken from a vehicle or by a person on a road in Goa, India. ' +
  'Decide whether the road surface shows a pothole, broken or crumbling paving, standing water covering the road, ' +
  'or debris blocking the road. Be strict: only set hasDefect to true when the defect is clearly visible. ' +
  'These are NOT defects: normal road texture, shadows, wet but intact road, tar patches that are flat, manhole covers, ' +
  'speed breakers, lane paint, unpaved shoulders beside a good road, and blur. ' +
  'If the whole road is unpaved (dirt or gravel), set isPaved to false: an unpaved road is not a paving defect or pothole, ' +
  'but debris blocking it or water covering it still counts. ' +
  'Severity: emergency = can cause a crash or fall now; high = deep or wide; medium = noticeable; low = minor. ' +
  'If there is no defect, use defectType "none", severity "none", confidence for "no defect" near 0, distanceAheadM 0.';

const VERIFY_PROMPT =
  'Second check. Another model thought this street photo from Goa, India shows road damage. Look carefully and be sceptical. ' +
  'Set hasDefect to true only if a pothole, broken or crumbling paving, standing water covering the road, or debris lying ' +
  'on the road is clearly visible on the carriageway (the part vehicles drive on). ' +
  'These are NOT defects: blur, shadows, hairline or minor cracks, worn but intact asphalt, flat patches, garbage or gravel ' +
  'beside the road, unpaved shoulders, speed breakers. Rate severity honestly: minor damage is "low". ' +
  'If there is no defect, use defectType "none", severity "none", distanceAheadM 0.';

/** Same test as street_is_candidate() in SQL, before the second look. */
function looksDamaged(r: Record<string, unknown>) {
  return r.hasDefect === true && r.roadVisible === true && Number(r.confidence) >= 0.7 && r.onCarriageway !== false
    && ['pothole', 'paving_defect', 'waterlogging', 'debris'].includes(String(r.defectType))
    && ['emergency', 'high', 'medium'].includes(String(r.severity))
    && (r.isPaved !== false || ['waterlogging', 'debris'].includes(String(r.defectType)));
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-scan-key',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

function sameSecret(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function toBase64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

interface Picked {
  image_id: string; lon: number; lat: number; captured_at: string | null;
  compass_angle: number | null; creator: string | null; thumb_url: string | null;
}

/**
 * One Gemini call. A model that is out of quota or retired is skipped for the
 * rest of the run; one that is overloaded or slow hands this photo to the next
 * model. Gives up before the run's deadline.
 */
async function askGemini(bytes: Uint8Array, deadline: number, verify = false): Promise<{ result: Record<string, unknown>; model: string }> {
  const data = toBase64(bytes);
  // The second look uses only full models, never the "lite" ones.
  const routes = verify ? ROUTES.filter(r => !r.model.includes('lite')) : ROUTES;
  let last = '';
  const tried = new Set<string>();
  for (let attempt = 0; attempt < 18; attempt++) {
    let route = routes.find(r => !exhausted.has(r.id) && !tried.has(r.id));
    if (!route) {
      tried.clear(); // every route had a hiccup: give the first one another go
      route = routes.find(r => !exhausted.has(r.id));
      if (!route) break;
      await sleep(2000);
    }
    if (Date.now() + 30_000 > deadline) break;
    tried.add(route.id);
    const { key, model, id } = route;
    let res: Response;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: verify ? VERIFY_PROMPT : PROMPT }, { inline_data: { mime_type: 'image/jpeg', data } }] }],
          generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA },
        }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      last = `${id} timed out`;
      continue;
    }
    if (res.status === 429 || res.status >= 500 || res.status === 404 || res.status === 403) {
      const msg: string = (await res.json().catch(() => ({})))?.error?.message ?? '';
      last = `${id} ${res.status}: ${msg.slice(0, 120)}`;
      if (res.status === 404 || res.status === 403 || (res.status === 429 && /quota/i.test(msg))) exhausted.add(id);
      continue;
    }
    if (!res.ok) throw new Error(`${id} ${res.status}`);
    const out = await res.json();
    return { result: JSON.parse(out?.candidates?.[0]?.content?.parts?.[0]?.text ?? ''), model };
  }
  throw new Error(last || 'out of time');
}

async function photoBytes(mly: string, imageId: string) {
  const meta = await fetch(`${GRAPH}/${imageId}?fields=thumb_1024_url`, { headers: { Authorization: `OAuth ${mly}` }, signal: AbortSignal.timeout(10_000) });
  const thumb = meta.ok ? (await meta.json()).thumb_1024_url : null;
  if (!thumb) throw new Error('no thumbnail');
  const pic = await fetch(thumb, { signal: AbortSignal.timeout(10_000) });
  if (!pic.ok) throw new Error(`thumbnail ${pic.status}`);
  return new Uint8Array(await pic.arrayBuffer());
}

/**
 * Fallback for the second look when every full Gemini model is out of free
 * quota: Claude Haiku through the Concentrate.ai gateway (paid per call, about
 * a tenth of a US cent per photo).
 */
async function askConcentrate(bytes: Uint8Array): Promise<{ result: Record<string, unknown>; model: string }> {
  const key = Deno.env.get('CONCENTRATE_API_KEY');
  if (!key) throw new Error('no second-look model left');
  const model = Deno.env.get('VERIFY_MODEL') ?? 'claude-haiku-5-5';
  const keys = Object.keys(SCHEMA.properties);
  const res = await fetch('https://api.concentrate.ai/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      max_tokens: 1200,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: toBase64(bytes) } },
          { type: 'text', text: `${VERIFY_PROMPT} Reply with only one JSON object with exactly these keys: ${keys.join(', ')}. ` +
            'defectType is one of none, pothole, paving_defect, waterlogging, debris; severity is one of none, emergency, high, medium, low; ' +
            'confidence is 0 to 1.' },
        ],
      }],
    }),
    signal: AbortSignal.timeout(40_000),
  });
  if (!res.ok) throw new Error(`concentrate ${res.status}: ${(await res.text()).slice(0, 120)}`);
  const out = await res.json();
  const text: string = out?.content?.find((c: { type: string }) => c.type === 'text')?.text ?? '';
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error(`concentrate gave no JSON (${out?.stop_reason}): ${JSON.stringify(out?.content ?? out).slice(0, 160)}`);
  return { result: JSON.parse(m[0]), model: `concentrate/${model}` };
}

/** Second, stricter look; the answer records both models. */
async function secondLook(bytes: Uint8Array, first: Record<string, unknown>, firstModel: string, deadline: number) {
  let answer: { result: Record<string, unknown>; model: string };
  try {
    answer = await askGemini(bytes, deadline, true);
  } catch {
    answer = await askConcentrate(bytes);
  }
  return {
    result: { ...answer.result, verifiedBy: answer.model, screenedBy: firstModel, firstSummary: first.summary ?? null },
    model: answer.model,
  };
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);

  const scanKey = Deno.env.get('SCAN_KEY');
  if (!scanKey || !sameSecret(req.headers.get('x-scan-key') ?? '', scanKey)) return json({ error: 'Not allowed' }, 401);
  const mly = Deno.env.get('MAPILLARY_TOKEN');
  if (!mly || !KEYS.length) return json({ error: 'Scanner not set up' }, 503);

  let roadId: number, max: number, reverify: boolean;
  try {
    const body = await req.json();
    roadId = Number(body.road_id);
    max = Math.min(40, Math.max(1, Number(body.max ?? 12)));
    reverify = body.reverify === true;
  } catch {
    return json({ error: 'Send JSON with road_id' }, 400);
  }
  if (!reverify && !Number.isInteger(roadId)) return json({ error: 'Bad road_id' }, 400);

  const started = Date.now();
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  if (reverify) {
    // Older answers that saw damage but never had the second look.
    const rows = await db.from('street_scans').select('image_id,result,model')
      .is('report_id', null).eq('result->>hasDefect', 'true').is('result->>verifiedBy', null).limit(max);
    if (rows.error) return json({ error: rows.error.message }, 500);
    const out: unknown[] = [];
    const failures: string[] = [];
    for (const row of rows.data ?? []) {
      if (Date.now() - started > BUDGET_MS) break;
      try {
        const bytes = await photoBytes(mly, row.image_id);
        const { result, model } = await secondLook(bytes, row.result, row.model, started + BUDGET_MS + 30_000);
        const upd = await db.rpc('update_street_verdict', { p_image_id: row.image_id, p_result: result, p_model: model });
        if (upd.error) throw new Error(upd.error.message);
        out.push({ image_id: row.image_id, kept: upd.data, model, defectType: result.defectType, severity: result.severity, summary: result.summary });
      } catch (e) {
        failures.push(`${row.image_id}: ${(e as Error).message}`);
      }
    }
    return json({ reverified: out, failures, seconds: Math.round((Date.now() - started) / 1000) });
  }

  const tiles = await db.rpc('road_scan_tiles', { p_road_id: roadId });
  if (tiles.error) return json({ error: tiles.error.message }, 500);
  if (!tiles.data?.length) return json({ error: 'Road not found' }, 404);

  // 1-2. Square by square: photos Mapillary has there, then the ones on this
  // road, not seen before, spread out, until we have enough for this run.
  const todo: Picked[] = [];
  let photosFound = 0, tilesRead = 0;
  const fields = 'id,geometry,captured_at,compass_angle,creator,is_pano';
  for (const t of tiles.data as { min_lon: number; min_lat: number; max_lon: number; max_lat: number }[]) {
    if (todo.length >= max) break;
    const bbox = [t.min_lon, t.min_lat, t.max_lon, t.max_lat].map(v => v.toFixed(5)).join(',');
    if (Date.now() - started > 30_000) break; // leave time for the photos already picked
    const res = await fetch(`${GRAPH}/images?fields=${fields}&bbox=${bbox}&limit=2000`, {
      headers: { Authorization: `OAuth ${mly}` }, signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return json({ error: `Mapillary ${res.status}` }, 502);
    const found = (await res.json()).data ?? [];
    tilesRead++;
    photosFound += found.length;
    if (!found.length) continue;
    const picked = await db.rpc('pick_street_images', { p_road_id: roadId, p_images: found, p_max: max - todo.length });
    if (picked.error) return json({ error: picked.error.message }, 500);
    todo.push(...((picked.data ?? []) as Picked[]));
  }

  // 3. Gemini, two at a time, until the time budget runs out.
  const candidates: unknown[] = [];
  const failures: string[] = [];
  let checked = 0;
  const queue = [...todo];
  const worker = async () => {
    for (let img = queue.shift(); img; img = queue.shift()) {
      if (Date.now() - started > BUDGET_MS - 25_000) { queue.unshift(img); return; }
      try {
        const bytes = await photoBytes(mly, img.image_id);
        const deadline = started + BUDGET_MS + 30_000;
        let { result, model } = await askGemini(bytes, deadline);
        if (looksDamaged(result)) ({ result, model } = await secondLook(bytes, result, model, deadline));
        const saved = await db.rpc('save_street_scan', {
          p_image_id: img.image_id, p_road_id: roadId, p_lon: img.lon, p_lat: img.lat,
          p_captured_at: img.captured_at, p_compass: img.compass_angle, p_creator: img.creator,
          p_result: result, p_model: model,
        });
        if (saved.error) throw new Error(saved.error.message);
        checked++;
        if (saved.data) candidates.push({ image_id: img.image_id, captured_at: img.captured_at, model, ...result });
      } catch (e) {
        failures.push(`${img.image_id}: ${(e as Error).message}`);
      }
    }
  };
  await Promise.all([worker(), worker()]);

  return json({
    road_id: roadId, tiles: tiles.data.length, tiles_read: tilesRead, photos_found: photosFound, picked: todo.length,
    checked, left_for_next_run: queue.length, quota_used_up: [...exhausted], candidates, failures, seconds: Math.round((Date.now() - started) / 1000),
  });
});

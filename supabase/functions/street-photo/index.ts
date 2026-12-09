// Show a Mapillary photo that the scanner flagged, without copying it.
//
// GET ?id=<mapillary image id>&size=1024|2048  →  302 to Mapillary's own image URL
//
// Mapillary image URLs are signed and expire, so the app asks here each time;
// the access token stays on the server. Only flagged photos are served, so this
// is not an open proxy for Mapillary.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const ID_RE = /^[0-9]{1,30}$/;

Deno.serve(async req => {
  const url = new URL(req.url);
  const id = url.searchParams.get('id') ?? '';
  const size = url.searchParams.get('size') === '2048' ? 2048 : 1024;
  if (!ID_RE.test(id)) return new Response('Bad id', { status: 400 });

  const token = Deno.env.get('MAPILLARY_TOKEN');
  if (!token) return new Response('Not set up', { status: 503 });

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const row = await db.from('street_scans').select('image_id').eq('image_id', id).eq('is_candidate', true).maybeSingle();
  if (!row.data) return new Response('Not found', { status: 404 });

  const meta = await fetch(`https://graph.mapillary.com/${id}?fields=thumb_${size}_url`, {
    headers: { Authorization: `OAuth ${token}` },
  });
  const target = meta.ok ? (await meta.json())[`thumb_${size}_url`] : null;
  if (!target) return new Response('Photo unavailable', { status: 502 });

  return new Response(null, {
    status: 302,
    headers: { Location: target, 'Cache-Control': 'public, max-age=1800', 'Access-Control-Allow-Origin': '*' },
  });
});

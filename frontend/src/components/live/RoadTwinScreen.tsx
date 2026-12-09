'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Building2, Loader2, MapPin, Radio, TriangleAlert } from 'lucide-react';
import { API_BASE, useLive } from '@/services/api';
import { useStore } from '@/store/useStore';
import { Badge, Card, Kpi, KpiRow, Mono } from './ui';
import type { TwinData } from './RoadTwinScene';

const RoadTwinScene = dynamic(() => import('./RoadTwinScene'), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-[var(--surface-2)]" />,
});

interface TwinRoad { id: number; name: string; road_code: string; length_m: number; real_geometry: boolean; defects: number }

const WINDOWS = [100, 250, 500, 1000];

async function fetchTwin(id: number, from: number | null, len: number): Promise<{ text: string; next: TwinData }> {
  const query = `length_m=${len}${from === null ? '' : `&start_m=${Math.round(from)}`}`;
  const res = await fetch(`${API_BASE}/screens/road-twin/${id}?${query}`);
  const text = await res.text();
  if (!res.ok) throw new Error(JSON.parse(text).detail ?? 'Could not load the road.');
  return { text, next: JSON.parse(text) as TwinData };
}

export default function RoadTwinScreen() {
  const roads = useLive<TwinRoad[]>('/screens/road-twin/roads');
  // Opened from a duplicate-report prompt: start on that road and spot, once.
  const focusRef = useRef(useStore.getState().roadTwinFocus);
  const [pickedRoad, setRoadId] = useState<number | null>(() => useStore.getState().roadTwinFocus?.roadId ?? null);
  const roadId = pickedRoad ?? roads.data?.[0]?.id ?? null;
  const [length, setLength] = useState(250);
  const [start, setStart] = useState<number | null>(null); // null = busiest stretch
  const [data, setData] = useState<TwinData | null>(null);
  const [bytes, setBytes] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [layers, setLayers] = useState({ buildings: true, landmarks: true, potholes: true, bumps: true });
  const [fetchingMap, setFetchingMap] = useState<'idle' | 'busy' | 'failed'>('idle');

  const load = useCallback(async (id: number, from: number | null, len: number): Promise<void> => {
    const show = (text: string, next: TwinData) => {
      setBytes(new Blob([text]).size);
      setData(next);
      setStart(next.window.start_m);
      setSelected(null);
    };
    setLoading(true);
    setError(null);
    try {
      const { text, next } = await fetchTwin(id, from, len);
      show(text, next);
      // Buildings for this stretch not cached yet: fetch them, then show the stretch again.
      if (next.missing_tiles.length > 0) {
        setFetchingMap('busy');
        fetch(`${API_BASE}/screens/road-twin/${id}/landmarks?tiles=${next.missing_tiles.slice(0, 4).join(',')}`, { method: 'POST' })
          .then(r => r.json())
          .then(async result => {
            setFetchingMap(result.failed?.length ? 'failed' : 'idle');
            if (result.fetched?.length) {
              const again = await fetchTwin(id, next.window.start_m, len);
              show(again.text, again.next);
            }
          })
          .catch(() => setFetchingMap('failed'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the road.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Changing road or window size reopens on the busiest stretch.
    if (roadId === null) return;
    const focus = focusRef.current;
    const from = focus && focus.roadId === roadId ? Math.max(0, focus.startM - length / 2) : null;
    if (focus) { focusRef.current = null; useStore.getState().setRoadTwinFocus(null); }
    const timer = setTimeout(() => load(roadId, from, length), 0);
    return () => clearTimeout(timer);
  }, [roadId, length, load]);

  const road = roads.data?.find(r => r.id === roadId);
  const total = data?.road.length_m ?? road?.length_m ?? 0;
  const merged = data ? data.reports_in_window - data.potholes.length : 0;
  const perKm = data && data.window.length_m > 0 ? (bytes / 1024) * (1000 / data.window.length_m) : 0;
  const chosen = selected !== null && data ? data.potholes[selected] : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-[var(--foreground)]"><Box className="h-5 w-5 text-[var(--signal-cyan)]" aria-hidden /> Road Twin</h1>
          <p className="text-[13px] text-[var(--fg-dim)] sm:hidden">
            The real road, its buildings and every pothole in 3D. Reports under {data?.duplicate_radius_m ?? 6} m apart are one pothole.
          </p>
          <p className="hidden max-w-2xl text-[13px] text-[var(--fg-dim)] sm:block">
            A 3D model of a whole stretch of road: its real shape, the buildings and landmarks beside it, and every reported pothole on it.
            Reports less than {data?.duplicate_radius_m ?? 6} m apart are one pothole, and each pothole is described by its nearest landmark so anyone can find it.
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <select
            value={roadId ?? ''} onChange={e => { setRoadId(Number(e.target.value)); setStart(null); }}
            className="w-full rounded-md border border-[var(--border-bright)] bg-[var(--surface-2)] px-2 py-1.5 text-[13px] text-[var(--foreground)] sm:w-auto"
            aria-label="Road"
          >
            {(roads.data ?? []).map(r => <option key={r.id} value={r.id}>{r.name} ({(r.length_m / 1000).toFixed(1)} km{r.defects ? `, ${r.defects} reports` : ''})</option>)}
          </select>
          <div className="flex overflow-hidden rounded-md border border-[var(--border-bright)]" role="group" aria-label="Stretch length">
            {WINDOWS.map(w => (
              <button key={w} onClick={() => setLength(w)}
                className={`px-2.5 py-1.5 text-xs ${length === w ? 'bg-[var(--signal-cyan)] font-semibold text-[#04161a]' : 'text-[var(--foreground)]'}`}>
                {w < 1000 ? `${w} m` : '1 km'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {total > length && (
        <div className="flex items-center gap-3 rounded-md border border-[var(--border-bright)] bg-[var(--surface-1)] px-3 py-2">
          <span className="whitespace-nowrap font-mono text-xs text-[var(--fg-dim)]">{Math.round(start ?? 0)} m</span>
          <input
            type="range" min={0} max={Math.max(0, total - length)} step={25} value={start ?? 0}
            onChange={e => setStart(Number(e.target.value))}
            onMouseUp={e => roadId !== null && load(roadId, Number((e.target as HTMLInputElement).value), length)}
            onTouchEnd={e => roadId !== null && load(roadId, Number((e.target as HTMLInputElement).value), length)}
            onKeyUp={e => roadId !== null && load(roadId, Number((e.target as HTMLInputElement).value), length)}
            className="flex-1" aria-label="Position along the road"
          />
          <span className="whitespace-nowrap font-mono text-xs text-[var(--fg-dim)]">{(total / 1000).toFixed(1)} km</span>
          <button onClick={() => roadId !== null && load(roadId, null, length)} className="whitespace-nowrap rounded border border-[var(--border-bright)] px-2 py-1 text-xs text-[var(--foreground)]">
            Busiest stretch
          </button>
        </div>
      )}

      {data && data.resurface_stretches.length > 0 && (
        <div role="status" className="rounded-md border border-orange-400/50 bg-orange-500/10 px-3 py-2 text-[13px] text-orange-100">
          {data.resurface_stretches.map(s => (
            <p key={s.road_start_m}>
              <b>Resurface the whole stretch:</b> {Math.round(s.road_start_m)}–{Math.round(s.road_end_m)} m has {s.potholes} separate potholes ({s.reports} reports) within {data.resurface_rule.window_m} m, so it is flagged for full resurfacing instead of pothole-by-pothole patching.
            </p>
          ))}
          <p className="mt-1 text-xs text-orange-200/80">Rule: {data.resurface_rule.min_potholes} or more open potholes in any {data.resurface_rule.window_m} m of road.</p>
        </div>
      )}

      {error && <p role="alert" className="rounded-md border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-[13px] text-amber-200">{error}</p>}

      {/* On phones the numbers go below the 3D view so the road is on screen first. */}
      <div className="order-last sm:order-none">
      <KpiRow>
        <Kpi title="POTHOLES HERE" value={data?.potholes.length ?? '—'} tone="rose" note={merged > 0 ? `${data?.reports_in_window} reports merged into ${data?.potholes.length}` : `${data?.reports_in_window ?? 0} reports`} />
        <Kpi title="BUILDINGS · LANDMARKS" value={data ? `${data.buildings.length} · ${data.landmarks.length}` : '—'} note={fetchingMap === 'busy' ? 'Fetching from OpenStreetMap…' : fetchingMap === 'failed' ? 'OpenStreetMap busy; reload later' : 'from OpenStreetMap'} />
        <Kpi title="MODEL DATA (MEASURED)" value={bytes ? `${(bytes / 1024).toFixed(1)} KB` : '—'} tone="emerald" note={data ? `for ${data.window.length_m} m · ≈ ${perKm.toFixed(0)} KB per km` : ''} />
        <Kpi title="STRETCH" value={data ? `${data.window.start_m}–${data.window.end_m} m` : '—'} note={data ? `of ${(data.road.length_m / 1000).toFixed(1)} km · ${data.geometry_source === 'openstreetmap' ? 'real road shape' : 'rough shape'}` : ''} />
      </KpiRow>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card
          title={data ? `${data.road.name} · ${data.window.length_m} m` : 'Loading road…'}
          right={
            <div className="flex flex-wrap gap-1">
              {(['buildings', 'landmarks', 'potholes', 'bumps'] as const).map(k => (
                <button key={k} onClick={() => setLayers(l => ({ ...l, [k]: !l[k] }))}
                  className={`rounded px-2 py-0.5 text-[11px] ${layers[k] ? 'bg-[var(--surface-3)] text-[var(--foreground)]' : 'text-[var(--fg-dim)] line-through'}`}>
                  {k === 'bumps' ? 'Bump Radar' : k}
                </button>
              ))}
            </div>
          }
          flush
        >
          <div className="relative h-[420px] sm:h-[460px]">
            {data && <RoadTwinScene data={data} selected={selected} onSelect={setSelected} layers={layers} onHoverBuilding={setHover} />}
            {loading && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/70 text-[13px] text-slate-200">
                <Loader2 className="h-6 w-6 animate-spin text-cyan-400" aria-hidden />
                Loading the road…
              </div>
            )}
            {hover && <p className="pointer-events-none absolute left-2 top-2 rounded bg-black/75 px-2 py-1 text-[11px] text-slate-200">{hover}</p>}
            <p className="pointer-events-none absolute bottom-2 right-2 text-[10px] text-slate-400">{data?.attribution} · drag to orbit, scroll to zoom</p>
          </div>
        </Card>

        <div className="flex flex-col gap-4">
          {chosen && (
            <Card title={chosen.reports > 1 ? `${chosen.reports} reports, one pothole` : `Report #${chosen.report_ids[0]}`} right={<Badge tone={chosen.status === 'open' ? 'rose' : 'emerald'}>{chosen.status}</Badge>}>
              <div className="flex flex-col gap-1.5 text-[13px] text-[var(--foreground)]">
                <p>{chosen.title}</p>
                {chosen.nearest_landmark && (
                  <p className="flex items-center gap-1.5 text-cyan-200"><MapPin className="h-3.5 w-3.5" aria-hidden /> {chosen.nearest_landmark.distance_m} m from {chosen.nearest_landmark.name} <span className="text-xs text-[var(--fg-dim)]">({chosen.nearest_landmark.kind})</span></p>
                )}
                <p className="text-xs text-[var(--fg-dim)]">{chosen.along} m into this stretch · reports {chosen.report_ids.map(id => `#${id}`).join(', ')}</p>
                <p className="text-xs text-[var(--foreground)]">
                  {chosen.confirmations > 0
                    ? `${chosen.confirmations} more ${chosen.confirmations === 1 ? 'person' : 'people'} confirmed this pothole instead of filing a new report.`
                    : 'No one else has confirmed it yet.'}
                </p>
                <p className="text-xs text-[var(--fg-dim)]">
                  About {chosen.width_m} m wide, {chosen.depth_cm} cm deep ({chosen.measured ? 'from a saved 3D scan' : 'estimated from report priority'}).
                </p>
                {chosen.snapped_m > 15 && <p className="text-xs text-amber-300">Report location was {chosen.snapped_m} m from the road and is shown on the road.</p>}
              </div>
            </Card>
          )}

          <Card title="Potholes on this stretch" flush>
            {!data || data.potholes.length === 0 ? (
              <p className="p-4 text-[13px] text-[var(--fg-dim)]">{data ? 'No reported potholes here. Move along the road or pick “Busiest stretch”.' : '—'}</p>
            ) : (
              <ul className="max-h-[300px] divide-y divide-[var(--border-bright)] overflow-y-auto">
                {data.potholes.map((p, i) => (
                  <li key={i}>
                    <button onClick={() => setSelected(i)} className={`flex w-full flex-col gap-0.5 px-4 py-2.5 text-left text-[13px] ${selected === i ? 'bg-[var(--surface-3)]' : ''}`}>
                      <span className="flex items-center justify-between gap-2 text-[var(--foreground)]">
                        <span className="flex items-center gap-1.5"><TriangleAlert className="h-3.5 w-3.5 text-rose-400" aria-hidden /> at {p.along} m</span>
                        {p.reports > 1 ? <Badge tone="amber">{p.reports} reports · 1 pothole</Badge> : <Mono tone="cyan">#{p.report_ids[0]}</Mono>}
                      </span>
                      <span className="text-xs text-[var(--fg-dim)]">{p.nearest_landmark ? `${p.nearest_landmark.distance_m} m from ${p.nearest_landmark.name}` : 'No named landmark nearby'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Landmarks along the stretch" flush>
            {!data || data.landmarks.length === 0 ? (
              <p className="p-4 text-[13px] text-[var(--fg-dim)]">{fetchingMap === 'busy' ? 'Fetching buildings and places from OpenStreetMap…' : data?.landmarks_available === false ? 'OpenStreetMap is busy right now; landmarks appear once it answers.' : 'No named places within 70 m.'}</p>
            ) : (
              <ul className="max-h-[180px] divide-y divide-[var(--border-bright)] overflow-y-auto">
                {data.landmarks.map(m => (
                  <li key={m.id} className="flex justify-between gap-2 px-4 py-1.5 text-xs text-[var(--foreground)]">
                    <span className="flex items-center gap-1.5"><Building2 className="h-3 w-3 text-cyan-300" aria-hidden />{m.name}</span>
                    <span className="text-[var(--fg-dim)]">{m.kind} · {Math.round(m.along)} m</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {data && (data.bumps.length > 0 || data.unplaced_report_ids.length > 0) && (
            <p className="flex items-start gap-1.5 text-xs text-[var(--fg-dim)]">
              <Radio className="mt-0.5 h-3.5 w-3.5 text-amber-400" aria-hidden />
              {data.bumps.length > 0 && `${data.bumps.length} Bump Radar spot(s) on this stretch. `}
              {data.unplaced_report_ids.length > 0 && `${data.unplaced_report_ids.length} report(s) tagged to this road are more than 150 m away from it and are not shown (${data.unplaced_report_ids.map(id => `#${id}`).join(', ')}).`}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { photoUrl, rpc } from './api';
import { supabase } from './supabase';
import type { CityRegion, NearbyReport, Overview, Region, RainOutlook, Report, RoadCard, Scorecard, StaffMe, StreetCandidate, Stretch, WorkUpdate } from './types';

const OPEN = ['pending', 'routed', 'in_progress'];
export const isOpen = (r: { status: string }) => OPEN.includes(r.status);

const FEED = 'id,title,description,category,status,priority,created_at,updated_at,road_id,road_name,authority_name,photo_path,ai,confirmations,detected_by,target_hours,lat,lon,base_priority,riders,near_place,near_place_kind,near_place_m,voice_path';

type FeedRow = Omit<Report, 'coordinates' | 'image_url'> & { lat: number; lon: number };
const toReport = ({ lat, lon, ...r }: FeedRow): Report => ({ ...r, coordinates: [lon, lat], image_url: photoUrl(r.photo_path) });

/** Every open report plus the 200 most recently fixed. */
export function useReports() {
  return useQuery({
    queryKey: ['reports'],
    staleTime: 30_000,
    queryFn: async () => {
      const [open, fixed] = await Promise.all([
        supabase.from('report_feed').select(FEED).in('status', OPEN).order('created_at', { ascending: false }).limit(1000),
        supabase.from('report_feed').select(FEED).eq('status', 'resolved').order('updated_at', { ascending: false }).limit(200),
      ]);
      const error = open.error ?? fixed.error;
      if (error) throw new Error('Can’t load reports. Check your connection and try again.');
      return [...(open.data as unknown as FeedRow[]), ...(fixed.data as unknown as FeedRow[])].map(toReport);
    },
  });
}

/** One report, fetched on its own so links to any report work. */
export function useReport(id: number) {
  return useQuery({
    queryKey: ['reports', id],
    queryFn: async () => {
      const { data, error } = await supabase.from('report_feed').select(FEED).eq('id', id).maybeSingle();
      if (error) throw new Error('Can’t load this report.');
      return data ? toReport(data as unknown as FeedRow) : null;
    },
  });
}

export function useHistory(id: number) {
  return useQuery({
    queryKey: ['reports', id, 'history'],
    queryFn: async () => {
      const { data, error } = await supabase.from('report_events').select('id,status,note,at').eq('report_id', id).order('at');
      if (error) throw new Error('Can’t load the progress.');
      return data as { id: number; status: string; note: string | null; at: string }[];
    },
  });
}

export function useMyReports(enabled: boolean) {
  return useQuery({
    queryKey: ['reports', 'mine'],
    enabled,
    queryFn: async () => (await rpc<FeedRow[]>('my_reports')).map(toReport),
  });
}

/** The regions the City tab can show; Mumbai is sample data, Goa is real. */
export function useRegions() {
  return useQuery({ queryKey: ['regions'], queryFn: () => rpc<CityRegion[]>('city_regions'), staleTime: 60 * 60_000 });
}

export function useOverview(region?: Region) {
  return useQuery({ queryKey: ['overview', region ?? 'all'], queryFn: () => rpc<Overview>('city_overview', { p_region: region ?? null }), staleTime: 60_000 });
}

export function useStretches(region?: Region) {
  return useQuery({ queryKey: ['stretches', region ?? 'all'], queryFn: () => rpc<Stretch[]>('resurface_stretches', { p_region: region ?? null }), staleTime: 60_000 });
}

export function useNearby(lat: number | null, lon: number | null) {
  return useQuery({
    queryKey: ['nearby', lat?.toFixed(5), lon?.toFixed(5)],
    enabled: lat != null && lon != null,
    queryFn: () => rpc<NearbyReport[]>('nearby_reports', { p_lat: lat, p_lon: lon }),
  });
}

/** Refetch reports, the city view and stretches whenever any report changes. */
export function useLiveReports() {
  const queryClient = useQueryClient();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const channel = supabase
      .channel('reports-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'reports' }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          queryClient.invalidateQueries({ queryKey: ['reports'] });
          queryClient.invalidateQueries({ queryKey: ['overview'] });
          queryClient.invalidateQueries({ queryKey: ['stretches'] });
        }, 800);
      })
      .subscribe();
    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [queryClient]);
}

/** Spots the AI flagged in Mapillary street photos, waiting for someone on site. */
export function useStreetCandidates() {
  return useQuery({
    queryKey: ['street'],
    queryFn: () => rpc<StreetCandidate[]>('street_candidates'),
    staleTime: 5 * 60_000,
  });
}

export function useRoadCard(roadId: number | null) {
  return useQuery({
    queryKey: ['road', roadId],
    enabled: roadId != null,
    queryFn: () => rpc<RoadCard | null>('road_card', { p_road_id: roadId }),
    staleTime: 5 * 60_000,
  });
}

export function useScorecards(region?: Region) {
  return useQuery({ queryKey: ['scorecards', region ?? 'all'], queryFn: () => rpc<Scorecard[]>('contractor_scorecards', { p_region: region ?? null }), staleTime: 5 * 60_000 });
}

/**
 * Rain in the next 24 hours from Open-Meteo (free, no key). The position is
 * rounded to about 10 km before it leaves the phone.
 */
export function useRain(lat: number, lon: number) {
  const rlat = Math.round(lat * 10) / 10;
  const rlon = Math.round(lon * 10) / 10;
  return useQuery({
    queryKey: ['rain', rlat, rlon],
    staleTime: 30 * 60_000,
    queryFn: async (): Promise<RainOutlook> => {
      const res = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${rlat}&longitude=${rlon}&hourly=precipitation&forecast_hours=24&timezone=Asia%2FKolkata`,
      );
      if (!res.ok) throw new Error('Weather forecast unavailable.');
      const body = (await res.json()) as { hourly?: { time: string[]; precipitation: number[] } };
      const mm = body.hourly?.precipitation ?? [];
      let peak = 0, peakAt: string | null = null;
      mm.forEach((v, i) => { if (v > peak) { peak = v; peakAt = body.hourly!.time[i]; } });
      return { next24hMm: Math.round(mm.reduce((a, b) => a + (b ?? 0), 0) * 10) / 10, peakHourMm: peak, peakAt };
    },
  });
}

/** Repair stage photos the engineer posted for a report, oldest first. */
export function useWorkUpdates(id: number) {
  return useQuery({
    queryKey: ['reports', id, 'work'],
    queryFn: async () => {
      const { data, error } = await supabase.from('work_updates')
        .select('id,report_id,stage,photo_path,note,distance_m,check,created_at').eq('report_id', id).order('created_at');
      if (error) throw new Error('Can’t load the repair updates.');
      return data as WorkUpdate[];
    },
  });
}

/** The signed-in staff member (null for citizens and quiet accounts). */
export function useStaffMe(userId: string | null) {
  return useQuery({
    queryKey: ['staff', userId],
    enabled: !!userId,
    queryFn: () => rpc<StaffMe | null>('my_staff'),
  });
}

/** Open reports for the staff member's authority, most urgent first. */
export function useStaffQueue(enabled: boolean) {
  return useQuery({
    queryKey: ['reports', 'staff-queue'],
    enabled,
    queryFn: async () => (await rpc<FeedRow[]>('staff_queue')).map(toReport),
  });
}

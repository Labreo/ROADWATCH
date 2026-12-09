export type ReportStatus = 'pending' | 'routed' | 'in_progress' | 'resolved' | 'rejected' | string;

/** A row of the report_feed view, with coordinates and a photo URL added. */
export interface Report {
  id: number;
  title: string;
  description: string;
  category: string;
  status: ReportStatus;
  priority: number;
  created_at: string;
  updated_at: string;
  road_id: number | null;
  road_name: string | null;
  authority_name: string | null;
  photo_path: string | null;
  image_url: string | null;
  /** The photo check's answer when the report had a photo. */
  ai: (Partial<PhotoAnalysis> & StreetPhotoRef) | null;
  confirmations: number;
  detected_by: 'citizen' | 'bump_radar' | 'street_photo';
  target_hours: number;
  /** Priority from the AI or ride severity before people and places raised it. */
  base_priority: number | null;
  /** Different people whose rides felt it. */
  riders: number;
  /** Nearest hospital, school or bus stand within 150 m. */
  near_place: string | null;
  near_place_kind: string | null;
  near_place_m: number | null;
  voice_path: string | null;
  /** [longitude, latitude] */
  coordinates: [number, number];
}

export interface NearbyReport {
  id: number; title: string; category: string; status: ReportStatus; distance_m: number;
  road_id: number | null; road_name: string | null; along_m: number | null; confirmations: number;
}

export type Region = 'goa' | 'mumbai';

export interface CityRegion { region: Region; authorities: number; sample: boolean }

/** What the pitch says we measure, for one region (city_overview, migration 0016). */
export interface Measures {
  days_to_repair: number | null;   // median days, report to first fix, last 365 days
  repairs_counted: number;
  monsoon_year: number;
  monsoon_fixes: number;           // fixed in the 12 months before 1 Jun
  monsoon_held: number;            // ...with no new pothole within 25 m through 30 Sep
  fake_closures: number;           // "marked fixed, but still broken" reports reopened
}

export interface Overview {
  region: Region | null;
  measures: Measures;
  kpi: {
    roads: number; authorities: number; allocated: number; spent: number;
    reports: number; open_reports: number; fixed_reports: number; sla_compliance: number | null;
  };
  corridors: {
    id: number; name: string; code: string; condition: string; authority: string | null;
    contractor: string | null; contractor_blacklisted: boolean | null; open_reports: number;
  }[];
}

export interface Stretch {
  road_id: number; road: string; road_code: string; authority: string;
  start_m: number; end_m: number; potholes: number; reports: number;
}

export interface PhotoAnalysis {
  isRoadDefect: boolean;
  defectType: string; estimatedDepthCm: number; estimatedWidthM: number;
  severity: 'emergency' | 'high' | 'medium' | 'low'; hasTraffic: boolean;
  recommendedAction: string; summary: string;
  looksAiGenerated?: boolean; isPhotoOfScreen?: boolean; authenticityNote?: string;
  /** Present when a voice note was sent with the photo. */
  spokenWords?: string; spokenLanguage?: string; spokenSummary?: string;
  voice_path?: string;
}

export interface WorkUpdate {
  id: number; report_id: number; stage: string; photo_path: string; note: string | null;
  distance_m: number | null; created_at: string;
  check: { samePlace?: boolean; stageMatches?: boolean; note?: string } | null;
}

export interface StaffMe { display_name: string; authority_id: number; authority: string }

export interface VoteResult {
  report_id: number; added: boolean; message: string;
  confirmations?: number; priority?: number; status?: string;
}

export interface RoadCard {
  id: number; name: string; code: string; condition: string; source: 'sample' | 'osm' | 'official';
  length_km: number | null; last_relaid_on: string | null;
  authority: string | null; authority_kind: string | null;
  contractor: { id: number; name: string; blacklisted: boolean; blacklisted_reason: string | null; rating: number | null; source: string } | null;
  project: {
    title: string; status: string; allocated: number | null; spent: number; delay_days: number;
    warranty_end: string | null; under_warranty: boolean; source: string;
  } | null;
  open_reports: number; fixed_reports: number;
}

export interface Scorecard {
  id: number; name: string; code: string | null; blacklisted: boolean; blacklisted_reason: string | null;
  roads: number; projects: number; delayed_projects: number; allocated: number; spent: number;
  open_reports: number; open_under_warranty: number; fixed_reports: number; source: string;
}

export interface RainOutlook { next24hMm: number; peakHourMm: number; peakAt: string | null }

/** Set on reports that started as a flagged Mapillary street photo. */
export interface StreetPhotoRef { mapillary_image_id?: string; mapillary_creator?: string | null; photo_taken?: string | null }

/** A spot the AI flagged in public street photos; unconfirmed until someone on site answers. */
export interface StreetCandidate {
  image_id: string; lon: number; lat: number; road_id: number | null; road_name: string | null;
  captured_at: string | null; creator: string | null; defect_type: string; severity: string;
  confidence: number; summary: string; where_in_photo: string; gone_votes: number;
  /** Photos of the same spot (within 15 m), this one included. */
  photos: number; other_images: string[];
  /** The other photos with their own credit (CC BY-SA needs the right photographer under each). */
  other_photos: { image_id: string; creator: string | null; captured_at: string | null }[];
}

export interface StreetVoteResult { added: boolean; report_id: number | null; message: string }

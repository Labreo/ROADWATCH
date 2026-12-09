export const CATEGORY: Record<string, string> = {
  pothole: 'Pothole', paving_defect: 'Broken paving', waterlogging: 'Waterlogging',
  missing_signage: 'Missing signage', debris: 'Debris',
  manhole_cover: 'Manhole cover', blocked_drain: 'Blocked drain', fallen_tree: 'Fallen tree',
};

/** Repair stages an engineer posts, in order. */
export const STAGES = ['inspected', 'work_started', 'base_layer', 'surface_layer', 'completed'] as const;
export type Stage = (typeof STAGES)[number];

export const STATUS: Record<string, { label: string; tone: 'danger' | 'warning' | 'success' | 'default' }> = {
  pending: { label: 'Reported', tone: 'warning' },
  routed: { label: 'Sent to authority', tone: 'warning' },
  in_progress: { label: 'Being fixed', tone: 'default' },
  resolved: { label: 'Fixed', tone: 'success' },
  rejected: { label: 'Declined', tone: 'danger' },
};

export function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return d < 30 ? `${d} d ago` : new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export const rupees = (n: number) =>
  n >= 1e7 ? `₹${(n / 1e7).toFixed(1)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1)} L` : `₹${Math.round(n).toLocaleString('en-IN')}`;

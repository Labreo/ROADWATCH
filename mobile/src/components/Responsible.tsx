import { Card } from 'heroui-native';
import { BadgeCheck, Building2, HardHat, ShieldAlert } from 'lucide-react-native';
import { Text, View } from 'react-native';

import { rupees } from '@/lib/format';
import type { RoadCard } from '@/lib/types';

const date = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

function Row({ icon, title, body, tone }: { icon: React.ReactNode; title: string; body?: string | null; tone?: 'hazard' | 'fixed' }) {
  return (
    <View className="flex-row gap-3">
      <View className="mt-0.5">{icon}</View>
      <View className="flex-1">
        <Text className={`font-semibold text-[15px] ${tone === 'hazard' ? 'text-hazard' : tone === 'fixed' ? 'text-fixed' : 'text-foreground'}`}>{title}</Text>
        {body ? <Text className="mt-0.5 text-[13px] leading-[18px] text-muted">{body}</Text> : null}
      </View>
    </View>
  );
}

/** Who answers for this road: the owner, the contractor, the money, and the warranty. */
export function Responsible({ road }: { road: RoadCard }) {
  const p = road.project;
  const c = road.contractor;
  const demo = c?.source === 'sample' || p?.source === 'sample';
  return (
    <Card className="mx-4">
      <Card.Body className="gap-3.5">
        <Row
          icon={<Building2 size={18} color="#8C93A3" />}
          title={road.authority ?? 'Owner not known'}
          body={`Owns ${road.name}${road.length_km ? ` (${road.length_km} km)` : ''}${road.last_relaid_on ? `, last relaid ${date(road.last_relaid_on)}` : ''}.`}
        />
        {c ? (
          <Row
            icon={c.blacklisted ? <ShieldAlert size={18} color="#E5484D" /> : <HardHat size={18} color="#8C93A3" />}
            title={c.blacklisted ? `${c.name} (blacklisted)` : c.name}
            tone={c.blacklisted ? 'hazard' : undefined}
            body={c.blacklisted ? c.blacklisted_reason ?? 'Debarred from new works.' : `Contractor for the latest works${c.rating != null ? `, rated ${Number(c.rating).toFixed(1)} of 5` : ''}.`}
          />
        ) : null}
        {p ? (
          <Row
            icon={<Text className="w-[18px] text-center font-bold text-[15px] text-muted">₹</Text>}
            title={`${rupees(p.spent)} spent of ${rupees(p.allocated ?? 0)}`}
            tone={p.allocated != null && p.spent > p.allocated ? 'hazard' : undefined}
            body={`${p.title}${p.delay_days > 0 ? `, ${p.delay_days} days late` : ''}.`}
          />
        ) : null}
        {p?.warranty_end ? (
          <Row
            icon={<BadgeCheck size={18} color={p.under_warranty ? '#30A46C' : '#8C93A3'} />}
            title={p.under_warranty ? `Under warranty until ${date(p.warranty_end)}` : `Warranty ended ${date(p.warranty_end)}`}
            tone={p.under_warranty ? 'fixed' : undefined}
            body={p.under_warranty ? 'The contractor must repair this at no cost to the public. Quote this in an RTI request.' : 'Repairs are now paid from public funds.'}
          />
        ) : null}
        {!c && !p ? (
          <Text className="text-[13px] leading-[18px] text-muted">
            {road.source === 'osm' ? 'Road from OpenStreetMap. Contract and budget records for it are not public yet; an RTI request can ask for them.' : 'No works recorded on this road.'}
          </Text>
        ) : null}
        {demo ? <Text className="text-[12px] text-muted">Contractor and budget figures here are demo data.</Text> : null}
      </Card.Body>
    </Card>
  );
}

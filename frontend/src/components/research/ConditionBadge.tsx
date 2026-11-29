import { Badge } from '@/components/ui';
import { CONDITION_LABEL } from '@/lib/format';
import type { Condition } from '@/types';

export const CONDITION_COLOR: Record<Condition, string> = {
  adaptive: '#3347B0',
  non_adaptive: '#8A5A9E',
};

export function ConditionBadge({ condition }: { condition: Condition | null }) {
  if (!condition) return <Badge>Unassigned</Badge>;
  return (
    <Badge tone={condition === 'adaptive' ? 'pen' : 'fixed'}>{CONDITION_LABEL[condition]}</Badge>
  );
}

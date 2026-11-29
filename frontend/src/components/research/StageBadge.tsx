import { Badge } from '@/components/ui';
import { STAGE_LABEL } from '@/lib/format';
import type { StudyStage } from '@/types';

export function StageBadge({ stage }: { stage: StudyStage }) {
  const tone =
    stage === 'complete'
      ? 'high'
      : stage === 'withdrawn'
        ? 'low'
        : stage === 'learning'
          ? 'mid'
          : 'neutral';
  return <Badge tone={tone}>{STAGE_LABEL[stage]}</Badge>;
}

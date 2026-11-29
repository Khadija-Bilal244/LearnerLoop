import { useQuery } from '@tanstack/react-query';
import { learnService } from '@/services/learn';
import { contentService } from '@/services/content';

export const overviewKey = ['learn-overview'] as const;
export const useOverview = () =>
  useQuery({ queryKey: overviewKey, queryFn: learnService.overview });
export const useContentTree = () =>
  useQuery({ queryKey: ['content-tree'], queryFn: contentService.tree, staleTime: 5 * 60_000 });

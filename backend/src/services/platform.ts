/** Current platform configuration, the active study and the curriculum tree. */
import { CourseModel, PlatformConfigModel, SkillModel, StudyModel, TopicModel } from '../models/index.js';
import { HttpError } from '../lib/errors.js';
import type { ContentTree, PlatformConfig, Skill, StudyProtocol } from '../types/contract.js';

export const DEFAULT_CONFIG: Omit<PlatformConfig, 'version' | 'lockedAt'> = {
  mastery: { lowBelow: 0.5, highAbove: 0.75 },
  session: { durationMin: 25, activityLimit: 14 },
  engagement: {
    inferenceIntervalSec: 10,
    framesPerWindow: 4,
    confidenceThreshold: 0.55,
    highLevels: ['high', 'very_high'],
    retainRawVideo: false,
  },
  tutor: { enabled: true, requestsPerSession: 20, provider: 'set by TUTOR_PROVIDER on the server' },
  student: { showMastery: true },
  practice: { questionsPerSession: 10 },
  engine: { recentErrorStepDown: true },
  content: { minItemsPerDifficulty: 5 },
};

export async function getConfig(): Promise<PlatformConfig> {
  const c = await PlatformConfigModel.findOne().sort({ createdAt: -1, version: -1 }).lean();
  if (!c)
    throw new HttpError(503, 'The platform has not been configured. Run the seed script.', 'NOT_SEEDED');
  return {
    version: c.version,
    lockedAt: c.lockedAt ?? null,
    mastery: c.mastery as PlatformConfig['mastery'],
    session: c.session as PlatformConfig['session'],
    engagement: c.engagement as PlatformConfig['engagement'],
    tutor: c.tutor as PlatformConfig['tutor'],
    student: c.student as PlatformConfig['student'],
    practice: c.practice as PlatformConfig['practice'],
    engine: c.engine as PlatformConfig['engine'],
    content: c.content as PlatformConfig['content'],
  };
}

/** The single active study. The platform runs one study at a time. */
export async function getStudy(): Promise<StudyProtocol & { assignmentSeed: number; contact: string }> {
  const s = await StudyModel.findOne().sort({ createdAt: -1 }).lean();
  if (!s) throw new HttpError(503, 'No study has been set up. Run the seed script.', 'NOT_SEEDED');
  return {
    studyId: s.studyId,
    title: s.title,
    skills: (s.skills ?? []).map((k) => ({
      skillId: k.skillId!,
      name: k.name!,
      assistmentsId: k.assistmentsId ?? undefined,
      prerequisites: k.prerequisites ?? [],
    })),
    topicIds: s.topicIds ?? [],
    inviteCode: s.inviteCode,
    enrollmentOpen: !!s.enrollmentOpen,
    version: s.version,
    lockedAt: s.lockedAt ?? null,
    assignment: s.assignment as StudyProtocol['assignment'],
    primaryOutcomes: s.primaryOutcomes ?? [],
    highEngagementLevels: (s.highEngagementLevels ?? []) as StudyProtocol['highEngagementLevels'],
    confidenceThreshold: s.confidenceThreshold ?? 0.55,
    assignmentSeed: s.assignmentSeed ?? 2026,
    contact: s.contact ?? '',
  };
}

export const publicProtocol = (s: Awaited<ReturnType<typeof getStudy>>): StudyProtocol => {
  const { assignmentSeed: _s, contact: _c, ...rest } = s;
  void _s;
  void _c;
  return rest;
};

export async function getTree(): Promise<ContentTree> {
  const [courses, topics, skills] = await Promise.all([
    CourseModel.find().lean(),
    TopicModel.find().sort({ order: 1 }).lean(),
    SkillModel.find().lean(),
  ]);
  return {
    courses: courses.map((c) => ({
      id: c.id,
      title: c.title,
      description: c.description ?? '',
      status: c.status as 'published',
    })),
    topics: topics.map((t) => ({
      id: t.id,
      courseId: t.courseId,
      title: t.title,
      description: t.description ?? undefined,
      order: t.order ?? 0,
    })),
    skills: skills.map(toSkill),
  };
}

export function toSkill(s: Record<string, unknown>): Skill {
  return {
    id: s.id as string,
    topicId: s.topicId as string,
    name: s.name as string,
    description: (s.description as string) ?? undefined,
    prerequisites: (s.prerequisites as string[]) ?? [],
    assistmentsId: (s.assistmentsId as number) ?? undefined,
    assistmentsSkillId: (s.assistmentsSkillId as string) ?? undefined,
  };
}

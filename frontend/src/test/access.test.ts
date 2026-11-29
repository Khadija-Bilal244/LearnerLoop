import { ACCESS, can, homeFor } from '@/lib/access';

describe('role access', () => {
  it('gives the Content tab to teachers only and Study content to researchers only', () => {
    expect(ACCESS.content).toEqual(['teacher']);
    expect(ACCESS.studyContent).toEqual(['researcher']);
    expect(can('researcher', 'content')).toBe(false);
    expect(can('teacher', 'studyContent')).toBe(false);
  });

  it('keeps study data with researchers and platform settings with admins', () => {
    expect(can('teacher', 'study')).toBe(false);
    expect(can('teacher', 'platform')).toBe(false);
    expect(ACCESS.study).toEqual(['researcher']);
    expect(ACCESS.platform).toEqual(['admin']);
    expect(can('admin', 'content')).toBe(false);
    expect(can('admin', 'studyContent')).toBe(false);
  });

  it('lets teachers, researchers and admins see class insights', () => {
    for (const r of ['teacher', 'researcher', 'admin'] as const)
      expect(can(r, 'classInsights')).toBe(true);
  });

  it('gives students none of the staff permissions', () => {
    for (const p of Object.keys(ACCESS) as (keyof typeof ACCESS)[])
      expect(can('student', p)).toBe(false);
  });

  it('sends each role to its own home', () => {
    expect(homeFor('student')).toBe('/learn');
    expect(homeFor('teacher')).toBe('/teach');
    expect(homeFor('researcher')).toBe('/research');
    expect(homeFor('admin')).toBe('/admin');
  });
});

import { learningGain, masteryBand, normalizedGain, summarizeEngagement } from '@/lib/metrics';

describe('learning gain', () => {
  it('is post minus pre in percentage points', () => {
    expect(learningGain(40, 75)).toBe(35);
    expect(learningGain(80, 70)).toBe(-10);
  });
  it('is missing when a score is missing', () => {
    expect(learningGain(null, 50)).toBeNull();
    expect(learningGain(50, undefined)).toBeNull();
  });
});

describe('normalised gain', () => {
  it('divides by the room to improve', () => {
    expect(normalizedGain(40, 70)).toBeCloseTo(0.5);
  });
  it('is undefined (null) when the pre-test is 100%', () => {
    expect(normalizedGain(100, 100)).toBeNull();
  });
});

describe('engagement summary', () => {
  it('counts only valid windows and excludes the rest', () => {
    const s = summarizeEngagement([
      { quality: 'valid', level: 'high' },
      { quality: 'valid', level: 'very_high' },
      { quality: 'valid', level: 'low' },
      { quality: 'valid', level: 'very_low' },
      { quality: 'no_face' },
      { quality: 'interrupted' },
      { quality: 'low_confidence', level: 'very_low' },
    ]);
    expect(s.totalWindows).toBe(7);
    expect(s.validWindows).toBe(4);
    expect(s.highEngagementPct).toBe(50);
    expect(s.meanOrdinal).toBe(2.5);
    expect(s.excluded).toEqual({ no_face: 1, poor_quality: 0, low_confidence: 1, interrupted: 1 });
  });
  it('reports missing, never zero, when no window is valid', () => {
    const s = summarizeEngagement([{ quality: 'no_face' }, { quality: 'interrupted' }]);
    expect(s.highEngagementPct).toBeNull();
    expect(s.meanOrdinal).toBeNull();
  });
  it('respects the configured high levels', () => {
    const s = summarizeEngagement(
      [
        { quality: 'valid', level: 'high' },
        { quality: 'valid', level: 'very_high' },
      ],
      ['very_high'],
    );
    expect(s.highEngagementPct).toBe(50);
  });
});

describe('mastery band', () => {
  it('uses the documented thresholds', () => {
    expect(masteryBand(0.49)).toBe('low');
    expect(masteryBand(0.5)).toBe('medium');
    expect(masteryBand(0.75)).toBe('medium');
    expect(masteryBand(0.76)).toBe('high');
  });
});

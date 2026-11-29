import { describe as summarize, pearson, tTwoSidedP, welchTTest } from '@/lib/stats';

describe('stats', () => {
  it('describes with sample SD and ignores missing values', () => {
    const d = summarize([2, 4, 4, 4, 5, 5, 7, 9, null]);
    expect(d.n).toBe(8);
    expect(d.mean).toBe(5);
    expect(d.sd).toBeCloseTo(2.138, 3);
    expect(d.median).toBe(4.5);
  });
  it('t distribution p-value matches tables', () => {
    expect(tTwoSidedP(2.228, 10)).toBeCloseTo(0.05, 3);
    expect(tTwoSidedP(0, 5)).toBeCloseTo(1, 6);
  });
  it("Welch's t-test matches a reference result", () => {
    const r = welchTTest([1, 2, 3, 4, 5], [2, 4, 6, 8, 10])!;
    expect(r.t).toBeCloseTo(-1.897, 3);
    expect(r.df).toBeCloseTo(5.882, 2);
    expect(r.p).toBeGreaterThan(0.1);
    expect(r.p).toBeLessThan(0.115);
  });
  it('returns null with fewer than two values per group', () => {
    expect(welchTTest([1], [2, 3])).toBeNull();
  });
  it('pearson r for a perfect line is 1', () => {
    expect(pearson([1, 2, 3, 4], [2, 4, 6, 8])!.r).toBeCloseTo(1);
  });
});

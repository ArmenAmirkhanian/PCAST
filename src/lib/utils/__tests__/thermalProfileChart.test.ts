import { describe, it, expect } from 'vitest';
import {
  hourColor,
  hourDash,
  hourLabelAnnotations,
  MAX_LABELLED_HOURS
} from '../thermalProfileChart';

const series = (temps: number[]) =>
  temps.map((t, i) => ({ hour: i * 6, surfaceTemp: t, surfaceDepth: 0 }));

describe('thermal profile chart styling', () => {
  it('runs blue at placement to red at the last hour', () => {
    expect(hourColor(0)).toBe('hsl(240, 90%, 45%)');
    expect(hourColor(71)).toBe('hsl(0, 90%, 45%)');
  });

  it('gives neighbouring hours different dash patterns', () => {
    expect(hourDash(0)).not.toBe(hourDash(1));
    expect(hourDash(1)).not.toBe(hourDash(2));
    expect(hourDash(4)).toBe(hourDash(0));
  });

  it('labels each line with its hour at the surface end', () => {
    const { annotations } = hourLabelAnnotations(series([60, 80, 100]), 40);
    expect(annotations.map((a) => a.text)).toEqual(['<b>0 h</b>', '<b>6 h</b>', '<b>12 h</b>']);
    expect(annotations.every((a) => a.y === 0)).toBe(true);
  });

  it('keeps well-separated labels on one row', () => {
    const { annotations, extraTopMargin } = hourLabelAnnotations(series([60, 80, 100]), 40);
    expect(new Set(annotations.map((a) => a.yshift)).size).toBe(1);
    expect(extraTopMargin).toBeGreaterThan(0);
  });

  it('stacks labels whose lines end close together', () => {
    const { annotations } = hourLabelAnnotations(series([70, 70.5, 71]), 40);
    expect(new Set(annotations.map((a) => a.yshift)).size).toBe(3);
  });

  it('falls back to the legend when too many hours are plotted', () => {
    const many = series(Array.from({ length: MAX_LABELLED_HOURS + 1 }, (_, i) => 60 + i * 5));
    expect(hourLabelAnnotations(many, 100)).toEqual({ annotations: [], extraTopMargin: 0 });
  });
});

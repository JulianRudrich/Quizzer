import { describe, expect, it } from 'vitest';
import { formatClipTime, parseClipTime } from './clipTime';

describe('clip times', () => {
  it('reads seconds and minutes:seconds with comma or dot', () => {
    expect(parseClipTime('75')).toBe(75_000);
    expect(parseClipTime('75,5')).toBe(75_500);
    expect(parseClipTime('1:15')).toBe(75_000);
    expect(parseClipTime(' 1:15.25 ')).toBe(75_250);
    expect(parseClipTime('0:00,001')).toBe(1);
    expect(parseClipTime('12:00')).toBe(720_000);
  });

  it('refuses everything else', () => {
    for (const text of ['', 'abc', '1:75', '-3', '1:2:3', '1,2345', '360:01']) {
      expect(parseClipTime(text), text).toBeNull();
    }
  });

  it('writes minutes, seconds and only the decimals there are', () => {
    expect(formatClipTime(0)).toBe('0:00');
    expect(formatClipTime(7_000)).toBe('0:07');
    expect(formatClipTime(75_500)).toBe('1:15,5');
    expect(formatClipTime(720_250)).toBe('12:00,25');
    expect(formatClipTime(61_001)).toBe('1:01,001');
  });
});

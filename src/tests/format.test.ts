import { describe, it, expect } from 'vitest';
import { formatBytes, formatEta, percent } from '../utils/format';

describe('format utils', () => {
  it('formats bytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
  });
  it('formats eta', () => {
    expect(formatEta(30)).toBe('30s');
    expect(formatEta(90)).toBe('1m 30s');
  });
  it('percent clamps', () => {
    expect(percent(50, 100)).toBe(50);
    expect(percent(10, 0)).toBe(0);
  });
});

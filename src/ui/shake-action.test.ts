import { describe, expect, it } from 'vitest';
import { sanitize } from './settings';

describe('shake action setting (owner, 2026-12-10)', () => {
  it('defaults to Reseat and keeps Panic', () => {
    expect(sanitize({}).shakeAction).toBe(0);
    expect(sanitize({ shakeAction: 1 }).shakeAction).toBe(1);
  });
  it('anything else is Reseat', () => {
    for (const v of [2, -1, '1', null, NaN]) expect(sanitize({ shakeAction: v }).shakeAction).toBe(0);
  });
});

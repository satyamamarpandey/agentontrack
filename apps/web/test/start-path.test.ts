import { describe, expect, it } from 'vitest';
import { hasStartCommand } from '../lib/release';

describe('agentontrack start is named only for versions that have it', () => {
  it('is 1.0.0-rc.12 and later', () => {
    for (const v of ['1.0.0-rc.12', '1.0.0-rc.13', '1.0.0', '1.0.1-rc.1', '1.1.0']) expect(hasStartCommand(v), v).toBe(true);
    for (const v of ['', '1.0.0-rc.3', '1.0.0-rc.9', '1.0.0-rc.11', '0.9.0', 'latest']) expect(hasStartCommand(v), v).toBe(false);
  });
});

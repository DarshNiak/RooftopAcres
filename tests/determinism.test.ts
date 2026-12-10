import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// §3.4 / §29.2: nothing non-deterministic may appear inside src/sim/.
const BANNED = /Math\.(random|sin|cos|tan|atan2?|pow|exp|log|hypot|cbrt)\b|\*\*|Date\.now|performance\.now|new Date\(/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : []; });
}

describe('determinism rules', () => {
  it('src/sim uses no wall clock, Math.random or transcendental Math', () => {
    for (const f of files(join(__dirname, '../src/sim'))) {
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        const code = /^\s*(\*|\/\*)/.test(line) ? '' : line.replace(/\/\/.*$/, '');
        expect(BANNED.test(code), `${f}:${i + 1}: ${line.trim()}`).toBe(false);
      });
    }
  });
});

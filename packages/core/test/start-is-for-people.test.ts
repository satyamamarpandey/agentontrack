import { describe, expect, it } from 'vitest';
import { classifyCommand } from '../src/classify.js';

describe('agentontrack start is for a person, not an agent', () => {
  it('is refused however the program is spelled', () => {
    for (const c of ['agentontrack start', 'aot start', 'agentontrack.cmd start', 'npx @agentontrack/cli start', 'echo y | agentontrack --root . start', "& 'C:\\Users\\u\\.x\\agentontrack.cmd' start"]) {
      expect(classifyCommand(c).effects.map((e) => e.kind), c).toContain('self.tamper');
    }
  });

  it('is refused when the folder before it has spaces', () => {
    for (const c of ['agentontrack --root "C:\\My Projects" start', "aot --project 'my app' start", 'agentontrack --root "C:\\My Projects\\" start', 'agentontrack --root /home/u/"My Projects" approve x', 'agentontrack --root My\\ Projects start', 'bash -c "agentontrack --root \\"My Projects\\" start"']) {
      expect(classifyCommand(c).effects.map((e) => e.kind), c).toContain('self.tamper');
    }
  });

  it('leaves a project\'s own start scripts alone', () => {
    for (const c of ['npm start', 'pnpm run start', 'node dist/cli.mjs start', 'docker start web']) {
      expect(classifyCommand(c).effects.map((e) => e.kind), c).not.toContain('self.tamper');
    }
  });
});

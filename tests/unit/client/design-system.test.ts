// @vitest-environment node
// Guards for the design system conventions (CLAUDE.md "Design system"): Mantine components instead of raw HTML,
// colours from the theme instead of literals, styles in CSS modules instead of inline <style> blocks.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');
const SRC = path.join(ROOT, 'src');

function files(dir: string, ext: RegExp): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return files(full, ext);
    return ext.test(entry.name) ? [full] : [];
  });
}

const rel = (file: string) => path.relative(ROOT, file);
const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const TSX = files(SRC, /\.tsx$/);

/** Files allowed to hold colour literals, and why. */
const COLOR_LITERAL_ALLOWED = new Set([
  'src/client/theme.ts', // the palettes themselves
  'src/components/settings/stats/ai-provider-registry.tsx', // third-party brand logos (official colours)
  'src/lib/matches/teams.ts', // default team colours stored in match_teams.color (also used by the Discord bot)
  'src/lib/tournaments/bracket.ts', // same, for tournament teams
  'src/lib/series/entrant-import.ts', // example in a validation message
]);

describe('design system', () => {
  it('uses Mantine components instead of raw layout / text / media elements', () => {
    // form, svg (icons) and br have no Mantine counterpart and stay.
    const raw = /<(div|span|p|h[1-6]|img|button|input|select|textarea|table|ul|ol|li|label|a|pre|code|strong|b|em|i|small)(\s|>|\/)/;
    const offenders = TSX.filter((file) => raw.test(stripComments(fs.readFileSync(file, 'utf8')))).map(rel);
    expect(offenders).toEqual([]);
  });

  it('takes colours from the theme (no hex / rgb literals in components)', () => {
    const literal = /['"`][^'"`\n]*(#[0-9a-fA-F]{3,8}\b|rgba?\()/;
    const offenders = files(SRC, /\.(ts|tsx)$/)
      .filter((file) => !COLOR_LITERAL_ALLOWED.has(rel(file)) && !file.endsWith('.d.ts'))
      .filter((file) => literal.test(stripComments(fs.readFileSync(file, 'utf8'))))
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it('keeps styles in CSS modules (no inline <style> blocks)', () => {
    const offenders = TSX.filter((file) => /<style[\s>]/.test(fs.readFileSync(file, 'utf8'))).map(rel);
    expect(offenders).toEqual([]);
  });

  it('has no Tailwind utility classes (Tailwind was removed)', () => {
    const utility = /className="[^"]*\b(flex|grid|hidden|block|mx-auto|container|cursor-pointer|hover:|md:|p[xy]?-\d|m[xy]?-\d|gap-\d|text-(xs|sm|lg|xl)|bg-|rounded|shadow)/;
    const offenders = TSX.filter((file) => utility.test(fs.readFileSync(file, 'utf8'))).map(rel);
    expect(offenders).toEqual([]);
  });
});

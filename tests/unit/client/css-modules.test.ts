import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** Every .css file under src/ (CSS modules and globals). */
function cssFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return cssFiles(full);
    return entry.name.endsWith('.css') ? [full] : [];
  });
}

/** CSS with comments removed, so a comment that mentions the function does not count. */
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

describe('stylesheets', () => {
  // The production build (Lightning CSS) lowers light-dark() to --lightningcss-light/dark variables that are only
  // defined next to a color-scheme rule in the same sheet. Mantine switches themes with data-mantine-color-scheme,
  // so the lowered declaration is invalid in the built app (dev keeps light-dark() and looks fine): the event cards
  // rendered with a transparent background. Use a light default plus
  // `:where([data-mantine-color-scheme='dark']) .x { ... }` instead.
  it('do not use light-dark()', () => {
    const offenders = cssFiles(path.resolve(__dirname, '../../../src'))
      .filter((file) => /light-dark\(/.test(stripComments(fs.readFileSync(file, 'utf8'))))
      .map((file) => path.relative(process.cwd(), file));
    expect(offenders).toEqual([]);
  });
});

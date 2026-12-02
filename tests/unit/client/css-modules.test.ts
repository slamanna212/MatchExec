// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '../../../src');

/** Every .css file under src/ (CSS modules and globals). */
function cssFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return cssFiles(full);
    return entry.name.endsWith('.css') ? [full] : [];
  });
}

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

describe('stylesheets', () => {
  // Stylesheets use postcss-preset-mantine helpers (light-dark(), @mixin dark/hover/larger-than, rem(), alpha()).
  // Without the preset, the production build lowers light-dark() to --lightningcss-light/dark variables that are
  // never defined (Mantine switches schemes with data-mantine-color-scheme), which once left every card transparent.
  it('compile with the Mantine PostCSS preset (no helper left unprocessed)', async () => {
    const config = require('../../../postcss.config.cjs') as { plugins: Record<string, object> };
    const plugins = Object.entries(config.plugins).map(([name, options]) => {
      const plugin = require(name) as (opts: object) => postcss.AcceptedPlugin;
      return plugin(options);
    });
    const leftovers: string[] = [];
    for (const file of cssFiles(SRC)) {
      const { css } = await postcss(plugins).process(fs.readFileSync(file, 'utf8'), { from: file });
      const found = stripComments(css).match(/light-dark\(|@mixin|\brem\(|\balpha\(|\$mantine-/g);
      if (found) leftovers.push(`${path.relative(process.cwd(), file)}: ${[...new Set(found)].join(', ')}`);
    }
    expect(leftovers).toEqual([]);
  });

  it('do not use !important (Mantine styles are layered, see providers.tsx)', () => {
    const offenders = cssFiles(SRC)
      .filter((file) => stripComments(fs.readFileSync(file, 'utf8')).includes('!important'))
      .map((file) => path.relative(process.cwd(), file));
    expect(offenders).toEqual([]);
  });
});

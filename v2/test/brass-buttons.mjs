import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../portal/brass-buttons.css', import.meta.url), 'utf8');
const view = readFileSync(new URL('../portal/main.tsx', import.meta.url), 'utf8');
const shared = readFileSync(new URL('../public/brass-buttons.css', import.meta.url), 'utf8');

function contrast(a, b) {
  const luminance = hex => {
    const channels = hex.match(/[0-9a-f]{2}/gi).map(part => parseInt(part, 16) / 255);
    const linear = channels.map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
    return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
  };
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}

test('portal loads the original brass button layer after its base styles', () => {
  assert.match(view, /import '\.\/style\.css';\s*import '\.\/brass-buttons\.css';/);
  assert.match(css, /--brass-copper:\s*#e28941;/);
  assert.equal(shared, css, 'join gate must serve the same button sheet as the portal');
  assert.match(css, /--brass-copper-hover:\s*#f6a657;/);
  assert.ok(contrast('e28941', '1e1916') >= 4.5, 'copper primary must have legible dark text');
  assert.ok(contrast('211d1a', 'f6dcbd') >= 4.5, 'dark secondary must have legible light text');
});

test('reusable and existing buttons cover their interaction and accessibility states', () => {
  for (const selector of ['.brass-button--primary', '.brass-button--secondary', '.primary', '.subtle',
    '.brass-button:hover:not(:disabled)', '.brass-button:active:not(:disabled)',
    '.brass-button:focus-visible', '.brass-button:disabled', '.primary:disabled',
    '.subtle:disabled', '.brass-button--small']) {
    assert.ok(css.includes(selector), `missing ${selector}`);
  }
  assert.match(css, /border-radius:\s*2px;/);
  assert.match(css, /cursor:\s*not-allowed;/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});

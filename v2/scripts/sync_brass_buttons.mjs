import { copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The dashboard bundles this sheet; the standalone OAuth page needs the same
// button component as a self-hosted static file allowed by its strict CSP.
const source = fileURLToPath(new URL('../portal/brass-buttons.css', import.meta.url));
const target = fileURLToPath(new URL('../public/brass-buttons.css', import.meta.url));
copyFileSync(source, target);

// CI guard against accidentally publishing live OmniBot credentials or data.
// This is intentionally conservative and prints paths/rules, never matched text.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const paths = execFileSync('git', ['ls-files', '-z', '--', 'v2', '.github'], { cwd: repo })
  .toString('utf8').split('\0').filter(Boolean);
const failures = [];
const patterns = [
  ['Discord token', /(?:mfa\.[A-Za-z0-9_-]{20,}|[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{20,})/],
  ['GitHub token', /gh[pousr]_[A-Za-z0-9_]{20,}/],
  ['API key', /(?:sk-|gsk_)[A-Za-z0-9_-]{20,}/],
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['nonempty secret env', /^(?:DISCORD_TOKEN|DISCORD_OAUTH_CLIENT_SECRET|GROQ_API_KEY|OMNIBOT_MC_KEY|PORTAL_ACCESS_CODE)=[ \t]*[^# \t\r\n][^\r\n]*$/m],
];
for (const path of paths) {
  if (/^v2\/(?:data\/|.*\.sqlite(?:-|$)|.*\.env(?:\..*)?$)/.test(path) && path !== 'v2/.env.example') failures.push(`${path}: private runtime path`);
  if (/^v2\/deploy\/.*\.conf$/.test(path)) failures.push(`${path}: host configuration`);
  if (!/\.(?:mjs|js|json|ts|tsx|html|css|svg|ya?ml|md|example|sh|py)$/.test(path)) continue;
  const text = readFileSync(resolve(repo, path), 'utf8');
  for (const [name, regex] of patterns) if (regex.test(text)) failures.push(`${path}: ${name}`);
}
if (failures.length) { console.error(failures.join('\n')); process.exitCode = 1; }
else console.log(`Checked ${paths.length} tracked source files; no recognized secret/runtime data files.`);

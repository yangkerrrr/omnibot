import { fileURLToPath } from 'node:url';
import { scriptRenderer } from '../dist/bot/roadmap.js';
import { applyRoadmapReview, prepareRoadmapReview, previewRoadmapReview } from '../dist/bot/roadmap-review.js';

const renderer = scriptRenderer(fileURLToPath(new URL('./render_roadmap_png.mjs', import.meta.url)));
const usage = 'Usage: node scripts/roadmap_review.mjs prepare ABS_DRAFT ABS_REVIEW | preview ABS_LIVE ABS_REVIEW | apply ABS_LIVE ABS_REVIEW --expect-current SHA256 --expect-candidate SHA256';

try {
  const [action, first, second, ...rest] = process.argv.slice(2);
  let result;
  if (action === 'prepare' && first && second && rest.length === 0) {
    result = await prepareRoadmapReview(first, second);
  } else if (action === 'preview' && first && second && rest.length === 0) {
    result = await previewRoadmapReview(first, second);
  } else if (action === 'apply' && first && second && rest.length === 4 &&
      rest[0] === '--expect-current' && rest[2] === '--expect-candidate') {
    result = await applyRoadmapReview({
      dataPath: first, candidatePath: second,
      expectedCurrentSha256: rest[1], expectedCandidateSha256: rest[3],
      render: renderer,
    });
  } else throw new Error(usage);
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error('Roadmap review did not complete: ' + (error instanceof Error ? error.message : 'unknown error'));
  process.exitCode = 1;
}

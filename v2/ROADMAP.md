# OmniBot roadmap rendering and reviewed snapshots

The roadmap is a **public progress summary**, not a transcript, live server log, or automatic mirror of private tickets. Keep the authoritative JSON, saved Discord-message state, review files and backups in the existing protected Xeon data directory, outside Git. An active five-minute publisher can faithfully re-render stale input; its success alone does not prove the data is current.

## Font rendering (container and isolated tests)

The container already installs the Debian `fonts-dejavu-core` package. The PNG renderer explicitly loads the four DejaVu Sans/Sans Mono regular/bold font files from `/usr/share/fonts/truetype/dejavu`, sets the corresponding SVG font families, and disables system-font discovery. It checks actual text ink before rendering the pages and fails if fonts are absent, malformed or non-rendering. Do not mount host fonts; there is no font download at runtime. The exact font bytes, SVG/PNG scripts and font helper feed the built-in renderer revision so a change repaints the existing roadmap even if the JSON is unchanged.

For non-container **development only**, set `ROADMAP_FONT_DIR` to the absolute directory containing the same four DejaVu TTFs. Install/extract the official package locally or through the operating system's package manager; do not commit copied font binaries. The normal CI and image build test the real renderer with packaged fonts. After a TypeScript build, run `npm run test:roadmap`; the regression asserts that 90 vs 97 synthetic features are identical under simulated no-font rasterization but distinct with actual rendered glyph pixels in the numerical count region.

An operator-specified custom `ROADMAP_RENDERER` is still supported. It must own and fingerprint any additional rendering dependencies; the shared built-in revision function automatically covers packaged fonts only for the built-in renderer.

## Reviewed snapshot workflow on the Xeon

Use the current dedicated roadmap directory as **one authority**. The protected timer/publisher must keep using that exact `roadmap.json` as `dataPath` and its existing saved message state as `statePath`. If the bot's slash-command edits are enabled for the same roadmap, point their data/state paths at the very same files; never operate two independent writers/publishers against one post. Existing slash-command edits and the reviewed updater use the same adjacent exclusive writer lock. The periodic reader sees a whole atomic file, never a partially written JSON document.

1. Prepare a **new**, human-reviewed draft containing only public roadmap facts, stable IDs, concise notes, and a newer UTC `updated_at`. Never include credentials, player/ticket details, private data or unapproved milestones. The helper does not scrape any external data or infer completion; a staff/operator review remains necessary.
2. From the reviewed image, run the preparation command against the explicitly protected paths. The resulting canonical file is not yet approved. Inspect its exact entire contents and diff on the host, not just the counts:

   ```sh
   node /app/scripts/roadmap_review.mjs prepare /app/data/roadmap/draft.json /app/data/roadmap/reviewed.json
   node /app/scripts/roadmap_review.mjs preview /app/data/roadmap/roadmap.json /app/data/roadmap/reviewed.json
   ```

   The file paths above are **examples**; use the actual existing mounted roadmap directory, not a second directory or message. Preview prints exact old/candidate SHA-256s, timestamps, item counts, and changed/added/removed IDs without dumping message contents. Canonical preparation rejects unexpected fields and never overwrites an existing review file. Inspect the generated canonical review artifact before approval.

3. After an operator has confirmed that exact diff and the public text, apply with both reviewed SHA-256s (fill variables from the verified preview response):

   ```sh
   node /app/scripts/roadmap_review.mjs apply /app/data/roadmap/roadmap.json /app/data/roadmap/reviewed.json \
     --expect-current "$CURRENT_SHA" --expect-candidate "$CANDIDATE_SHA"
   ```

   The command refuses stale or mismatched inputs, separate-writer lock contention, noncanonical/linked/oversized review files, timestamp-only or rolled-back versions, and invalid/render-failing candidates. It locks the live writer path, runs the real renderer through all candidate pages, rechecks the exact live digest, saves a verified exclusive permission-0600 backup, fsyncs files/directories on Linux, and atomically replaces just the data file. It does **not** write saved message state, talk to Discord, trigger any bot restart, change the database, or enable another service. The lock is removed on normal exit; an interrupted lock must be reconciled by an operator before removal. Do not remove it while another writer is active.

4. The existing Xeon timer consumes the new file and edits the same saved roadmap message on its next run. Verify the exact channel/message marker, updated attachments and a following no-change sweep. To correct an erroneous update, prepare a new reviewed version based on the protected backup with a current newer UTC timestamp and the **current** expected digest. Do not blindly restore saved message state or retry a failed apply without rechecking the files. Keep backups outside Git and prune only under the operator's retention policy.

### Existing dedicated publisher integration

The built-in bot publisher now calls `roadmapRendererRevision`. The Xeon-specific existing update-only wrapper can also use these same reviewed source scripts after the matching image is deployed and the wrapper is reviewed:

```js
import { roadmapRendererRevision } from '/app/scripts/roadmap_fonts.mjs';
// keep the existing exact channel/guild/message guards and send-disabled transport
const script = '/app/scripts/render_roadmap_png.mjs';
const publisher = new RoadmapPublisher({
  dataPath,
  statePath,
  render: scriptRenderer(script),
  rendererRevision: () => roadmapRendererRevision(script),
});
```

Preserve the current target and state file. No new Discord message or second updater is necessary. Do not execute a feature-branch script or change the live wrapper just because a PR test passed; first verify the exact release image with its normal gated deployment and then deliberately change the local wrapper. This repository includes only a safe candidate implementation and documentation, not host configuration or roadmap runtime data.

// Writes update.json, the list of versions Pane's updater reads (see updater.js). It's attached to each release,
// so every Pane can fetch it as an ordinary download, which GitHub's hourly API limit doesn't cover.
//   node scripts/update-info.js <tag> <notes.md> <out.json> <file>...
// The files are the ones this release will carry. Earlier releases come from GitHub, through gh.
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const [tag, notes, out, ...files] = process.argv.slice(2);
if (!tag || !notes || !out || !files.some((f) => f.endsWith('.dmg')) || !files.some((f) => path.basename(f) === 'Pane-Setup.exe')) {
  console.error('Usage: node scripts/update-info.js <tag> <notes.md> <out.json> <Pane.dmg> <Pane-Setup.exe> [patches...]');
  process.exit(1);
}
const REPO = process.env.PANE_REPO || 'HFang1012/Pane-Mac';

const current = {
  tag_name: tag,
  body: fs.readFileSync(notes, 'utf8'),
  assets: files.map((f) => ({
    name: path.basename(f),
    size: fs.statSync(f).size,
    sha256: crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),
    browser_download_url: `https://github.com/${REPO}/releases/download/${tag}/${path.basename(f)}`,
  })),
};
// Only the newest release's files are ever downloaded, so earlier ones just need their notes.
const earlier = JSON.parse(execFileSync('gh', ['api', `repos/${REPO}/releases?per_page=20`], { maxBuffer: 64 * 1024 * 1024 }))
  .filter((r) => !r.draft && !r.prerelease && r.tag_name !== tag)
  .map((r) => ({ tag_name: r.tag_name, body: r.body || '', assets: [] }));

fs.writeFileSync(out, JSON.stringify({ releases: [current, ...earlier] }));
console.log(`Wrote ${path.basename(out)}: ${tag} and ${earlier.length} earlier releases`);

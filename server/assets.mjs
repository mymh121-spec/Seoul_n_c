import {createHash} from 'node:crypto';
import {readdir, readFile} from 'node:fs/promises';
import {extname} from 'node:path';

const staticDir = new URL('../dist/', import.meta.url);
const types = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript'};

export async function readAssets() {
  const files = await readdir(staticDir, {withFileTypes: true});
  const assets = new Map();
  for (const file of files) {
    const mime = types[extname(file.name)];
    if (!file.isFile() || !mime) continue;
    const body = await readFile(new URL(file.name, staticDir), 'utf8');
    const hash = createHash('sha256').update(body).digest('hex').slice(0, 24);
    assets.set('/' + file.name, {body, type: mime + '; charset=utf-8', etag: '"' + hash + '"'});
  }
  return assets;
}

export async function readMeetingPlaces() {
  // Browser and API use the same allowlist, including source-backed venue coordinates.
  for (const file of ['data.js', 'venues.js', 'planner.js', 'stop-index.js', 'meet-places.js']) {
    await import(new URL(file, staticDir));
  }
  return globalThis.NIGHT_MEET_PLACES;
}

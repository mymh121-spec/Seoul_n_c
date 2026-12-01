import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {openLocalDb} from '../server/local-db.mjs';
import {readAssets, readMeetingPlaces} from '../server/assets.mjs';
import {serveSite} from '../server/site.mjs';
import {handleMeetups} from '../server/meetups.mjs';

const port = Number(process.argv[2] || 8000);
const localDir = new URL('../.local/', import.meta.url);
await mkdir(localDir, {recursive: true});
const db = openLocalDb(process.env.NIGHT_MEET_DB || fileURLToPath(new URL('meetups.sqlite', localDir)));
const [assets, places] = await Promise.all([readAssets(), readMeetingPlaces()]);

// Each local browser profile acts as a separate test participant. Hosted Sites
// uses its own authenticated identity header and never enables this local cookie.
const server = createServer(async (incoming, outgoing) => {
  try {
    const base = `http://${incoming.headers.host}`;
    const hostname = new URL(base).hostname;
    if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
      outgoing.writeHead(400).end();
      return;
    }
    const isApi = incoming.url.startsWith('/api/meetups');
    let id = /(?:^|;\s*)night_local=([a-f0-9-]{36})(?:;|$)/.exec(incoming.headers.cookie || '')?.[1];
    if (isApi && !id) {
      id = randomUUID();
      outgoing.setHeader('Set-Cookie', `night_local=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800`);
    }
    const init = {method: incoming.method, headers: incoming.headers};
    if (!['GET', 'HEAD'].includes(incoming.method)) Object.assign(init, {body: incoming, duplex: 'half'});
    const request = new Request(new URL(incoming.url, base), init);
    const response = await serveSite(request, {db, userId: id, places, assets, meetups: handleMeetups,
      availability: globalThis.NIGHT_MEET_AVAILABILITY});
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error('Request failed:', error.message);
    if (!outgoing.headersSent) outgoing.writeHead(500);
    outgoing.end();
  }
});
server.listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${server.address().port}`));
server.on('close', () => db.close());

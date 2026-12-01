import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {readAssets, readMeetingPlaces} from '../server/assets.mjs';

// Sites accepts a self-contained Worker module. Embed the existing static build so
// direct HTML, script and lazy-loaded dataset requests retain their original URLs.
const [assets, places, router, api] = await Promise.all([
  readAssets(), readMeetingPlaces(),
  readFile(new URL('../server/site.mjs', import.meta.url), 'utf8'),
  readFile(new URL('../server/meetups.mjs', import.meta.url), 'utf8'),
]);
if (!places?.length || !assets.has('/index.html')) throw new Error('Missing meeting places or page');
const implementation = [router, api].join('\n').replace(/^export (?=(?:async )?function )/gm, '');
const worker = `const assets = new Map(${JSON.stringify([...assets])});
const places = ${JSON.stringify(places.map(({id, hours, activeDates}) => ({id, hours, activeDates})))};
${assets.get('/planner.js').body}
const availability = ${globalThis.NIGHT_MEET_AVAILABILITY.toString()};
${implementation}
export default {
  fetch(request, env) {
    return serveSite(request, {db: env.DB, userId: request.headers.get('oai-authenticated-user-id'),
      places, assets, meetups: handleMeetups, availability});
  }
};\n`;
const output = new URL('../dist/server/', import.meta.url);
await mkdir(output, {recursive: true});
await writeFile(new URL('index.js', output), worker);
console.log(`Built Worker with ${assets.size} assets and ${places.length} meeting places`);

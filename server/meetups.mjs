const MINUTE = 60_000;
const WEEK = 7 * 24 * 60 * MINUTE;
const projectedMeeting = `
  SELECT m.id, m.title, m.place_id AS placeId, m.starts_at AS startsAt,
         m.duration, m.capacity, m.cancelled,
         1 + (SELECT COUNT(*) FROM meetup_guests g WHERE g.meetup_id = m.id) AS count,
         CASE WHEN m.host_id = ?1 THEN 'host'
              WHEN EXISTS (SELECT 1 FROM meetup_guests g WHERE g.meetup_id = m.id AND g.user_id = ?1)
                THEN 'joined' ELSE NULL END AS mine
    FROM meetups m`;

function reply(status, body) {
  return Response.json(body, {status, headers: {'Cache-Control': 'private, no-store'}});
}

function failure(status, error) {
  return reply(status, {error});
}

function publicMeeting(row) {
  const {id, title, placeId, startsAt, duration, capacity, count, mine} = row;
  return {id, title, placeId, startsAt, duration, capacity, count, mine};
}

function readMeeting(db, userId, id) {
  return db.prepare(projectedMeeting + ' WHERE m.id = ?2').bind(userId, id).first();
}

async function listMeetings(db, userId, now) {
  // The host occupies the first seat. Started meetings stay visible to their own group.
  const {results} = await db.prepare(projectedMeeting + `
    WHERE m.cancelled = 0 AND m.starts_at > ?2 - 180 * 60000
      AND (m.starts_at > ?2 OR (mine IS NOT NULL AND m.starts_at + m.duration * 60000 > ?2))
    ORDER BY m.starts_at, m.id`).bind(userId, now).all();
  return reply(200, {meetups: results.map(publicMeeting), signedIn: Boolean(userId)});
}

async function createMeeting(request, db, userId, now, places, availability) {
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
    return failure(415, '모임은 JSON 형식으로 보내 주세요.');
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return failure(400, '모임 내용을 다시 확인해 주세요.');
  const {requestId, placeId, startsAt, duration, capacity} = body;
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (typeof requestId !== 'string' || !/^[\w-]{8,100}$/.test(requestId)) return failure(400, '모임 요청 번호를 확인해 주세요.');
  if ([...title].length < 2 || [...title].length > 60 || /[\u0000-\u001f\u007f]/u.test(title)) {
    return failure(400, '모임 이름을 두 글자에서 60자 사이로 적어 주세요.');
  }
  const place = places.find(item => item.id === placeId);
  if (!place) return failure(400, '목록에서 모일 장소를 골라 주세요.');
  if (!Number.isInteger(duration) || duration < 10 || duration > 180) return failure(400, '모임 시간은 10분에서 180분 사이로 정해 주세요.');
  if (!Number.isInteger(capacity) || capacity < 2 || capacity > 12) return failure(400, '본인을 포함한 정원은 2명에서 12명 사이입니다.');
  if (!Number.isSafeInteger(startsAt)) return failure(400, '시작 일시를 확인해 주세요.');

  // A retry can arrive after its meeting starts. Resolve its existing key first.
  const findByKey = () => db.prepare(projectedMeeting + ' WHERE m.host_id = ?1 AND m.request_key = ?2')
    .bind(userId, requestId).first();
  let row = await findByKey();
  let status = 200;
  if (!row) {
    if (startsAt <= now || startsAt > now + WEEK) return failure(400, '현재부터 7일 이내의 미래 시각을 골라 주세요.');
    if (availability?.(place, startsAt, duration) === 'closed') {
      return failure(400, '이 장소의 운영시간 안에 모임이 끝나도록 시작 일시와 소요 시간을 조정해 주세요.');
    }
    const inserted = await db.prepare(`
      INSERT INTO meetups (id, host_id, request_key, title, place_id, starts_at, duration, capacity)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (host_id, request_key) DO NOTHING`)
      .bind(crypto.randomUUID(), userId, requestId, title, placeId, startsAt, duration, capacity).run();
    row = await findByKey();
    status = inserted.meta.changes ? 201 : 200;
  }
  if (row.title !== title || row.placeId !== placeId || row.startsAt !== startsAt ||
      row.duration !== duration || row.capacity !== capacity) {
    return failure(409, '같은 요청 번호로 다른 모임이 이미 등록됐습니다.');
  }
  if (row.cancelled) return failure(409, '이미 취소한 모임입니다.');
  return reply(status, {meetup: publicMeeting(row)});
}

async function memberAction(db, userId, id, action, now) {
  if (action === 'cancel') {
    const row = await readMeeting(db, userId, id);
    if (!row) return failure(404, '모임을 찾을 수 없습니다.');
    if (row.mine !== 'host') return failure(403, '모임을 만든 분만 취소할 수 있습니다.');
    if (!row.cancelled && row.startsAt + row.duration * MINUTE <= now) return failure(409, '이미 끝난 모임입니다.');
    await db.prepare('UPDATE meetups SET cancelled = 1 WHERE id = ? AND host_id = ?').bind(id, userId).run();
    return reply(200, {id, cancelled: true});
  }
  if (action === 'join') {
    // One SQL write checks eligibility and takes a seat, including under concurrent joins.
    await db.prepare(`
      INSERT INTO meetup_guests (meetup_id, user_id)
      SELECT m.id, ?1 FROM meetups m
       WHERE m.id = ?2 AND m.host_id <> ?1 AND m.cancelled = 0 AND m.starts_at > ?3
         AND (SELECT COUNT(*) FROM meetup_guests g WHERE g.meetup_id = m.id) < m.capacity - 1
      ON CONFLICT (meetup_id, user_id) DO NOTHING`).bind(userId, id, now).run();
  } else {
    await db.prepare(`
      DELETE FROM meetup_guests WHERE meetup_id = ?1 AND user_id = ?2
        AND EXISTS (SELECT 1 FROM meetups m WHERE m.id = ?1 AND m.cancelled = 0
                       AND m.starts_at + m.duration * 60000 > ?3)`).bind(id, userId, now).run();
  }
  const row = await readMeeting(db, userId, id);
  if (!row || row.cancelled) return failure(404, '모집 중인 모임을 찾을 수 없습니다.');
  if (row.startsAt + row.duration * MINUTE <= now) return failure(409, '이미 끝난 모임입니다.');
  if (action === 'leave' && row.mine === 'host') return failure(409, '모임을 만든 분은 모임 취소를 이용해 주세요.');
  if (action === 'join' && !row.mine) {
    return failure(409, row.startsAt <= now ? '이미 시작한 모임입니다.' : '모임의 정원이 찼습니다.');
  }
  return reply(200, {meetup: publicMeeting(row)});
}

export async function handleMeetups(request, database, userId, {places = [], now = Date.now(), availability} = {}) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '');
  const match = path.match(/^\/api\/meetups\/([\w-]{1,100})\/(join|leave|cancel)$/);
  if (path !== '/api/meetups' && !match) return failure(404, '이 주소에서 모임을 찾을 수 없습니다.');
  const viewer = userId || null;
  if (request.method !== 'GET' && request.method !== 'POST') return failure(405, '지원하지 않는 요청입니다.');
  if (request.method === 'GET' && match) return failure(405, '참여 변경은 POST로 보내 주세요.');
  if (request.method === 'POST') {
    if (!viewer) return failure(401, '로그인한 후 모임에 참여할 수 있습니다.');
    if (request.headers.get('Origin') !== url.origin) return failure(403, '같은 사이트에서 다시 시도해 주세요.');
  }
  try {
    // Keep reads after a mutation on a consistent D1 session if read replicas are enabled.
    const db = database.withSession?.('first-primary') ?? database;
    if (request.method === 'GET') return await listMeetings(db, viewer, now);
    if (!match) return await createMeeting(request, db, viewer, now, places, availability);
    return await memberAction(db, viewer, match[1], match[2], now);
  } catch {
    return failure(503, '모임 저장소에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
  }
}

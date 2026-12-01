const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, unlinkSync, rmdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const origin = 'http://localhost:8000';
const now = Date.UTC(2026, 11, 1, 16);
const places = [{id: 'hongdae'}];
const proposal = {title: '홍대에서 산책', placeId: 'hongdae', startsAt: now + 5 * 60000,
  duration: 40, capacity: 2, requestId: 'test-meetup-uuid'};

async function setup(t, filename, availability) {
  const {handleMeetups} = await import('../server/meetups.mjs');
  const {openLocalDb} = await import('../server/local-db.mjs');
  const db = openLocalDb(filename);
  t.after(() => db.close());
  return async function call(method, suffix = '', user = null, body, when = now, from = origin) {
    const headers = {Origin: from};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const request = new Request(origin + '/api/meetups' + suffix, {method, headers, body: JSON.stringify(body)});
    const response = await handleMeetups(request, db, user, {places, now: when, availability});
    return {status: response.status, ...await response.json()};
  };
}

test('모임 등록을 재시도해도 하나만 생기고 호스트 한 자리를 차지한다', async t => {
  const call = await setup(t);
  const [a, b] = await Promise.all([call('POST', '', 'owner', proposal), call('POST', '', 'owner', proposal)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 201]);
  assert.equal(a.meetup.id, b.meetup.id);
  assert.equal(a.meetup.count, 1);
  assert.equal(a.meetup.mine, 'host');
  const publicList = await call('GET');
  assert.equal(publicList.meetups.length, 1);
  assert.equal(publicList.signedIn, false);
  assert.equal(publicList.meetups[0].mine, null);
  assert.deepEqual(Object.keys(publicList.meetups[0]).sort(),
    ['id', 'title', 'placeId', 'startsAt', 'duration', 'capacity', 'count', 'mine'].sort());
  const changed = await call('POST', '', 'owner', {...proposal, capacity: 5});
  assert.equal(changed.status, 409);
});

test('마지막 한 자리를 동시에 신청하면 한 명만 합류하고 이탈하면 자리가 다시 열린다', async t => {
  const call = await setup(t);
  const {meetup} = await call('POST', '', 'owner', proposal);
  const room = '/' + meetup.id;
  const outcomes = await Promise.all(['first', 'second'].map(user => call('POST', room + '/join', user)));
  assert.deepEqual(outcomes.map(result => result.status).sort(), [200, 409]);
  const winner = outcomes[0].status === 200 ? 'first' : 'second';
  const next = winner === 'first' ? 'second' : 'first';
  assert.equal((await call('POST', room + '/join', winner)).meetup.count, 2);
  assert.equal((await call('POST', room + '/leave', 'owner')).status, 409);
  assert.equal((await call('POST', room + '/cancel', winner)).status, 403);
  assert.equal((await call('POST', room + '/leave', winner)).meetup.count, 1);
  assert.equal((await call('POST', room + '/leave', winner)).meetup.count, 1);
  assert.equal((await call('POST', room + '/join', next)).meetup.mine, 'joined');
  assert.equal((await call('POST', room + '/cancel', 'owner')).cancelled, true);
  assert.equal((await call('POST', room + '/cancel', 'owner')).cancelled, true);
  assert.equal((await call('POST', room + '/join', next)).status, 404);
  assert.equal((await call('GET', '', 'owner')).meetups.length, 0);
});

test('시작과 종료 경계에서 모집을 닫고 진행 중인 모임은 참가자에게만 보인다', async t => {
  const call = await setup(t);
  const {meetup} = await call('POST', '', 'owner', proposal);
  const enroll = '/' + meetup.id + '/join';
  await call('POST', enroll, 'guest');
  const start = proposal.startsAt;
  const end = start + proposal.duration * 60000;
  assert.equal((await call('GET', '', 'other', undefined, start)).meetups.length, 0);
  assert.equal((await call('POST', enroll, 'other', undefined, start)).status, 409);
  for (const user of ['owner', 'guest']) {
    assert.equal((await call('GET', '', user, undefined, end - 1)).meetups.length, 1);
    assert.equal((await call('GET', '', user, undefined, end)).meetups.length, 0);
  }
});

test('공유 모임은 같은 출처와 인증이 필요하고 등록값을 제한한다', async t => {
  const call = await setup(t);
  assert.equal((await call('POST', '', null, proposal)).status, 401);
  assert.equal((await call('POST', '', 'owner', proposal, now, 'https://elsewhere.example')).status, 403);
  for (const fields of [{placeId: 'absent'}, {startsAt: now}, {startsAt: now + 8 * 86400000},
    {title: ' '}, {capacity: 1}, {duration: 0}, {requestId: 'x'}]) {
    assert.equal((await call('POST', '', 'owner', {...proposal, ...fields})).status, 400);
  }
  assert.equal((await call('GET', '', 'owner')).meetups.length, 0);
});

test('공식 운영시간과 겹치지 않는 새 모임은 거절하고 기존 생성 요청의 재시도는 유지한다', async t => {
  let status = 'closed';
  let checks = 0;
  const call = await setup(t, undefined, (place, start, duration) => {
    assert.equal(place.id, proposal.placeId);
    assert.equal(start, proposal.startsAt);
    assert.equal(duration, proposal.duration);
    checks++;
    return status;
  });
  assert.equal((await call('POST', '', 'owner', proposal)).status, 400);
  status = 'unknown';
  const created = await call('POST', '', 'owner', proposal);
  assert.equal(created.status, 201);
  status = 'closed';
  const retried = await call('POST', '', 'owner', proposal);
  assert.equal(retried.status, 200);
  assert.equal(retried.meetup.id, created.meetup.id);
  assert.equal(checks, 2);
});

test('다른 데이터베이스 연결에서 모임과 잔여 자리를 공유한다', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'seoul-night-meets-'));
  const file = join(directory, 'meetups.sqlite');
  try {
    await t.test('두 HTTP 클라이언트가 같은 파일 사용', async sub => {
      const host = await setup(sub, file);
      const visitor = await setup(sub, file);
      const {meetup} = await host('POST', '', 'host', proposal);
      assert.equal((await visitor('GET')).meetups[0].id, meetup.id);
      await visitor('POST', '/' + meetup.id + '/join', 'visitor');
      assert.equal((await host('GET', '', 'host')).meetups[0].count, 2);
    });
    await t.test('서버 연결을 새로 열어도 유지', async sub => {
      const reopened = await setup(sub, file);
      assert.equal((await reopened('GET', '', 'visitor')).meetups[0].mine, 'joined');
    });
  } finally {
    unlinkSync(file);
    rmdirSync(directory);
  }
});

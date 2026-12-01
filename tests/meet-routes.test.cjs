const test = require('node:test');
const assert = require('node:assert/strict');
for (const file of ['data', 'observations', 'venues', 'planner', 'nearby', 'stop-index', 'meet-places', 'meet-routes']) {
  require('../dist/' + file + '.js');
}

const {findRoutes, findWalk, origins, venueStatus} = globalThis.NIGHT_MEETING_ROUTES;
const places = globalThis.NIGHT_MEET_PLACES;
const kst = (day, clock) => Date.parse(day + 'T' + clock + '+09:00');
const trip = {originId: '신사', placeId: 'hongdae-station',
  departAt: kst('2026-11-21', '01:30'), startsAt: kst('2026-11-21', '02:40'), referenceDay: '20261121'};

test('같은 모임에 신사에서는 N75, 구로에서는 N51로 도착한다', () => {
  for (const [originId, route, board, exit, distance] of [
    ['신사', 'N75', '22183', '13144', 394], ['구로', 'N51', '17105', '14015', 27],
  ]) {
    const [result] = findRoutes({...trip, originId});
    assert.equal(result.route, route);
    assert.equal(result.from.id, board);
    assert.equal(result.to.id, exit);
    assert.equal(Math.round(result.distanceMeters), distance);
    assert.equal(result.boardAt, kst('2026-11-21', '01:45'));
    assert.ok(result.arriveAt <= trip.startsAt);
    assert.equal(findRoutes({...trip, originId, startsAt: result.arriveAt}).length, 1);
    assert.equal(findRoutes({...trip, originId, startsAt: result.arriveAt - 1}).length, 0);
  }
});

test('상권과 실제 장소 좌표를 양끝에 적용하고, 운행이 수록된 같은 방면만 표시한다', () => {
  for (const origin of origins) {
    const center = globalThis.NIGHT_STOP_INDEX.centers[origin.id];
    for (const place of places) {
      const routes = findRoutes({...trip, originId: origin.id, placeId: place.id});
      assert.equal(routes.length, new Set(routes.map(r => r.route)).size);
      for (const result of routes) {
        const toCoord = [result.to.lon, result.to.lat];
        assert.equal(result.distanceMeters, globalThis.NIGHT_RADIUS.distanceMeters(toCoord, place.coord));
        assert.ok(result.distanceMeters <= 1000);
        assert.ok(center.stops.some(s => s.route === result.route && s.seq === result.from.seq));
        assert.ok(result.from.seq < result.to.seq);
        assert.notEqual(result.from.id, result.to.id);
        assert.ok(result.arriveAt > result.boardAt && result.arriveAt <= trip.startsAt);
      }
    }
  }
  assert.deepEqual(findRoutes({...trip, originId: '압구정'}), []);
});

test('실제 모임의 서울 날짜를 유지하고, 자정 이후 실제로 수록된 다음 날 관측만 쓴다', () => {
  const midnight = {...trip, placeId: 'feather', departAt: kst('2026-12-26', '23:40'), startsAt: kst('2026-12-27', '02:40')};
  const [route] = findRoutes(midnight);
  assert.equal(route.boardAt, kst('2026-12-27', '00:15'));
  assert.ok(route.arriveAt < midnight.startsAt);
  assert.deepEqual(findRoutes({...midnight, referenceDay: '20261122'}), []);
  assert.deepEqual(findRoutes({...midnight, startsAt: kst('2026-12-28', '02:40')}), []);
  assert.deepEqual(findRoutes({...midnight, originId: '없는 상권'}), []);
  assert.deepEqual(findRoutes({...midnight, referenceDay: '없는 기록'}), []);
});

test('활동별 영업과 시즌 종료는 모임 실제 날짜 및 체류 전체에 적용한다', () => {
  assert.equal(venueStatus('dartflex-hongdae', kst('2026-11-21', '00:20'), 40), 'open');
  assert.equal(venueStatus('dartflex-hongdae', kst('2026-11-21', '00:20:30'), 40), 'closed');
  assert.equal(venueStatus('dartflex-hongdae', kst('2026-11-21', '02:40'), 40), 'closed');
  assert.equal(venueStatus('dartflex-hongdae', kst('2026-11-22', '01:20'), 40), 'open');
  const photo = 'myeongdong-winter-photo';
  assert.equal(venueStatus(photo, kst('2026-11-05', '17:00'), 20), 'closed');
  assert.equal(venueStatus(photo, kst('2026-11-06', '17:00'), 20), 'open');
  assert.equal(venueStatus(photo, kst('2027-01-31', '23:40'), 20), 'open');
  assert.equal(venueStatus(photo, kst('2027-01-31', '23:40'), 21), 'closed');
  assert.equal(venueStatus(photo, kst('2027-02-01', '17:00'), 20), 'closed');
  assert.equal(venueStatus('cream-lp', trip.startsAt, 40), 'unknown');
  assert.deepEqual(findRoutes({...trip, placeId: photo}), []);
});

test('명동역에 이미 온 사람은 불이 켜진 시간에 포스트타워 앞으로 걸어서 합류한다', () => {
  const near = {originId: '명동', placeId: 'myeongdong-winter-photo', duration: 20,
    departAt: kst('2026-12-01', '22:50'), startsAt: kst('2026-12-01', '23:15')};
  const result = findWalk(near);
  assert.equal(result.mode, 'walk');
  assert.ok(result.walkMinutes > 0);
  assert.ok(result.distanceMeters > 0 && result.distanceMeters <= 1000);
  assert.equal(result.arriveAt, near.departAt + result.walkMinutes * 60000);
  assert.equal(findWalk({...near, startsAt: result.arriveAt}).arriveAt, result.arriveAt);
  assert.equal(findWalk({...near, startsAt: result.arriveAt - 1}), null);
  assert.equal(findWalk({...near, originId: '신사'}), null);
  assert.equal(findWalk({...near, startsAt: kst('2026-12-02', '23:15')}), null);
  assert.equal(findWalk({...near, startsAt: kst('2026-12-02', '00:20')}), null);
  assert.equal(findWalk({...near, departAt: kst('2026-12-01', '21:00')}), null);
});

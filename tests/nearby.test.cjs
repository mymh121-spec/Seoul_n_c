const test = require('node:test');
const assert = require('node:assert/strict');

require('../dist/stop-index.js');
require('../dist/nearby.js');
require('../dist/data.js');
require('../dist/observations.js');
require('../dist/planner.js');

const {centers, radiusMeters, directionNames} = globalThis.NIGHT_STOP_INDEX;
const {distanceMeters, directPairs, uniqueStops} = globalThis.NIGHT_RADIUS;

test('공개 인덱스의 모든 승하차 후보는 대표역 직선 1,000m 이내에 있다', () => {
  assert.equal(radiusMeters, 1000);
  for (const center of Object.values(centers)) {
    for (const stop of center.stops) {
      const distance = distanceMeters(center.coord, [stop.lon, stop.lat]);
      assert.ok(distance <= radiusMeters, center.name + ' ' + stop.id);
      assert.ok(Math.abs(distance - stop.distance) < 1);
      assert.match(stop.id, /^\d{5}$/);
      assert.ok(directionNames[stop.route][stop.direction]);
    }
    assert.equal(uniqueStops(center).length, new Set(center.stops.map(stop => stop.id)).size);
  }
  for (const key of ['압구정', '압구정로데오']) assert.equal(centers[key].stops.length, 0);
});

test('신사 N75와 구로 N51은 500m를 넘어 새로 들어오고 홍대입구로 이어진다', () => {
  for (const [center, route] of [['신사', 'N75'], ['구로', 'N51']]) {
    const stops = centers[center].stops.filter(stop => stop.route === route);
    assert.ok(stops.length > 0);
    assert.ok(stops.every(stop => stop.distance > 500));
    assert.ok(directPairs(centers[center], centers['홍대입구']).some(pair => pair.from.route === route));
  }
  assert.ok(centers['구로디지털단지'].stops.some(stop => stop.route === 'N61' && stop.distance > 500));
});

test('직통 후보는 같은 방면에서 나중에 도착하는 다른 정류소로 제한한다', () => {
  const stop = (id, seq, distance, direction = 0) => ({id, seq, distance, direction, route: 'N51'});
  const origin = {stops: [stop('17105', 17, 692), stop('17001', 18, 892)]};
  const invalid = {stops: [stop('17105', 21, 100), stop('17001', 16, 50), stop('14015', 31, 150, 1)]};
  assert.deepEqual(directPairs({stops: [origin.stops[0]]}, invalid), []);
  assert.deepEqual(directPairs(origin, origin), []);
  const destination = {stops: [stop('14010', 29, 240), stop('14015', 31, 150)]};
  const [pair, second] = directPairs(origin, destination);
  assert.equal(pair.from.id, '17105');
  assert.equal(pair.to.id, '14015');
  assert.equal(second, undefined);
});

test('반경 확장으로 추가된 두 시연에서 첫 도보와 홍대 및 신촌 숙소 도착을 계산한다', () => {
  const {plan, format} = globalThis.NIGHT_PLANNER;
  for (const [id, boardId, arrival, hotelArrival] of [
    ['sinsa-hongdae', '22183', '02:33', '02:24'],
    ['guro-station-hongdae', '17105', '02:14', '02:20'],
  ]) {
    const trip = plan(globalThis.NIGHT_DATA, globalThis.NIGHT_OBSERVATIONS, id, '20261121', '01:30', 30);
    assert.equal(trip.nightlife.leg.from.id, boardId);
    assert.equal(format(trip.nightlife.leg.board), '01:45');
    assert.equal(format(trip.nightlife.arrival), arrival);
    const direct = trip.modes[0].options.find(option => option.hotel.name === '메이븐 신촌 호텔');
    assert.equal(format(direct.arrival), hotelArrival);
  }
});

test('숙소 검색은 하차 좌표에서 계산하며 반올림 전에 1km 경계를 적용한다', () => {
  const stop = {lon: 127, lat: 37.5};
  const hotel = meters => ({name: String(meters), coord: [127, 37.5 + meters / 6371000 * 180 / Math.PI]});
  const lodgings = [hotel(1000.1), hotel(999.9), hotel(20)];
  const matches = globalThis.NIGHT_RADIUS.nearbyLodgings(stop, lodgings, radiusMeters);
  assert.deepEqual(matches.map(match => match.hotel.name), ['20', '999.9']);
});

test('가산 디지털단지오거리 실제 하차 정류소에서 허가 숙소를 찾는다', () => {
  require('../dist/lodging-index.js');
  const stop = centers['가산디지털단지'].stops.find(visit => visit.id === '17389');
  const matches = globalThis.NIGHT_RADIUS.nearbyLodgings(stop, globalThis.NIGHT_LODGINGS, radiusMeters);
  const hHotel = matches.find(item => item.hotel.addr.includes('디지털로11길 18'));
  const mari = matches.find(item => item.hotel.addr.includes('디지털로11길 12'));
  assert.ok(hHotel.distance < 100);
  assert.ok(mari.distance < 120);
  assert.ok(matches.some(item => item.distance > 500));
  assert.ok(new Set(matches.map(item => item.hotel.id)).size === matches.length);
});

test('숙소 유형과 객실 형태는 별개이며 유형별 결과 합과 거리 순서를 유지한다', () => {
  require('../dist/lodging-index.js');
  const {filterLodgings, nearbyLodgings} = globalThis.NIGHT_RADIUS;
  const stop = centers['가산디지털단지'].stops.find(visit => visit.id === '17389');
  const matches = nearbyLodgings(stop, globalThis.NIGHT_LODGINGS, radiusMeters);
  const groups = ['private', 'guest', 'unknown'].map(kind => filterLodgings(matches, kind));
  assert.equal(groups.flat().length, matches.length);
  for (const [i, list] of groups.entries()) {
    assert.ok(list.length > 0);
    assert.ok(list.every((item, index) => !index || item.distance >= list[index - 1].distance));
    assert.ok(list.every(item => item.hotel.stayKind === ['private', 'guest', 'unknown'][i]));
  }
  assert.ok(groups[0].some(item => item.hotel.name === '에이치호텔'));
  assert.ok(groups[1].some(item => item.hotel.name === '가리봉 호스텔'));
  const guesthouse = globalThis.NIGHT_LODGINGS.find(hotel => hotel.name === '서울뷰');
  assert.equal(guesthouse.stayKind, 'guest');
  assert.match(guesthouse.rooms, /개인실.*도미토리/);
  assert.match(guesthouse.facilities, /라운지/);
  assert.match(guesthouse.facilityUrl, /^https:/);
});

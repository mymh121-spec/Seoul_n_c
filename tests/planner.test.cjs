const test = require('node:test');
const assert = require('node:assert/strict');

require('../dist/data.js');
require('../dist/observations.js');
require('../dist/venues.js');
require('../dist/planner.js');

const {plan, format} = globalThis.NIGHT_PLANNER;
const observations = globalThis.NIGHT_OBSERVATIONS;
const routes = globalThis.NIGHT_DATA;

function compare(day, time, stay = 30, records = observations) {
  return plan(routes, records, 'west', day, time, stay).modes;
}

test('압구정로데오에서 강남과 건대는 서로 다른 방면 정류소를 사용한다', () => {
  const expectations = [
    ['apgujeong-rodeo', '23169', 25, '22167', '02:38'],
    ['apgujeong-rodeo-konkuk', '23168', 27, '05217', '02:20'],
  ];
  for (const [key, fromId, walk, toId, time] of expectations) {
    const {scenario, nightlife} = plan(routes, observations, key, '20261121', '01:30', 30, 'nightlife');
    const {from, to} = nightlife.leg;
    assert.equal(from.id, fromId);
    assert.equal(globalThis.NIGHT_PLANNER.walk(scenario.originCoord, [from.lon, from.lat]), walk);
    assert.equal(to.id, toId);
    assert.equal(format(nightlife.arrival), time);
  }
});

test('구로디지털단지에서 가산 숙소로 가는 경로에는 재승차가 없다', () => {
  const {nightlife, modes} = plan(routes, observations, 'guro-digital-gasan', '20261121', '01:30', 60);
  assert.equal(nightlife, null);
  assert.equal(modes.length, 1);
  const hotel = modes[0].options.find(item => item.hotel.name === '가산 H호텔');
  assert.equal(hotel.finalLeg.from.id, '21114');
  assert.equal(hotel.finalLeg.to.id, '17389');
  assert.equal(format(hotel.arrival), '01:52');
});

test('같은 출발 조건의 장소와 체류 선택을 바꿔도 공통 N버스 구간은 재사용한다', () => {
  const calculate = globalThis.NIGHT_PLANNER.prepare(routes, observations, 'sinsa-gangnam', '20261121', '01:30');
  const a = calculate(30, 'lodging', globalThis.NIGHT_VENUES.south[0]);
  const b = calculate(90, 'lodging', globalThis.NIGHT_VENUES.south[1]);
  assert.strictEqual(a.nightlife.leg, b.nightlife.leg);
  assert.strictEqual(a.modes[0].options[0].finalLeg, b.modes[0].options[0].finalLeg);
  assert.notEqual(a.nightlife.arrival, b.nightlife.arrival);
});

test('제비다방에 01:22 도착하면 30분은 영업시간에 들고 60분은 마감을 넘긴다', () => {
  const venue = globalThis.NIGHT_VENUES.west.find(place => place.id === 'jebi');
  for (const [duration, expected] of [[30, 'open'], [60, 'closed']]) {
    const {nightlife, modes} = plan(routes, observations, 'west', '20261121', '00:25', duration, 'lodging', venue);
    assert.equal(format(nightlife.arrival), '01:22');
    assert.equal(nightlife.hoursStatus, 'open');
    assert.equal(modes[1].stayStatus, expected);
    assert.ok(modes[1].reachable > 0);
  }
});

function fromItaewon(hours, {stay = 30, day = '20261121', time = '01:30', coord = routes.scenarios.west.viaCoord} = {}) {
  return plan(routes, observations, 'west', day, time, stay, 'lodging', {coord, hours});
}

test('선택 장소를 하차 후 목적지와 체류 후 재승차 출발지에 모두 반영한다', () => {
  const venue = fromItaewon(null, {coord: [126.909, 37.5499]});
  const station = fromItaewon(null);
  assert.equal(venue.nightlife.walkTime, 29);
  assert.equal(venue.nightlife.arrival, 162);
  assert.equal(venue.modes[1].leave, 192);
  assert.equal(format(venue.modes[1].options[0].finalLeg.board), '04:30');
  assert.equal(format(station.modes[1].options[0].finalLeg.board), '03:30');
  assert.equal(venue.modes[0].options[0].arrival, station.modes[0].options[0].arrival);
});

test('금요일 영업이 토요일 새벽까지 이어지면 마감 시각까지 머물 수 있다', () => {
  const hours = {5: [['18:00', '02:45']], 6: []};
  const visit = fromItaewon(hours);
  assert.equal(visit.nightlife.arrival, 135);
  assert.equal(visit.nightlife.hoursStatus, 'open');
  assert.equal(visit.modes[1].leave, 165);
  assert.equal(visit.modes[1].stayStatus, 'open');
  const late = fromItaewon(hours, {stay: 31});
  assert.equal(late.nightlife.hoursStatus, 'open');
  assert.equal(late.modes[1].stayStatus, 'closed');
  assert.ok(late.modes[1].reachable > 0);
  assert.equal(fromItaewon({5: [['18:00', '02:15']], 6: []}).nightlife.hoursStatus, 'closed');
});

test('운영일 자료의 누락과 공개된 휴무를 구분한다', () => {
  assert.equal(fromItaewon(null).nightlife.hoursStatus, 'unknown');
  assert.equal(fromItaewon({6: []}).nightlife.hoursStatus, 'unknown');
  assert.equal(fromItaewon({5: [], 6: []}).nightlife.hoursStatus, 'closed');
  assert.equal(fromItaewon({6: [['02:00', '03:00']]}).nightlife.hoursStatus, 'open');
  assert.equal(fromItaewon({5: [], 6: []}, {day: '20261122', time: '23:55'}).nightlife.hoursStatus, 'unknown');
});

test('다음 날 도착에는 실제 도착일 요일을 적용하고 주말의 자정 경계를 잇는다', () => {
  const visit = fromItaewon({6: [['23:30', '02:30']], 0: []}, {time: '23:55'});
  assert.ok(visit.nightlife.arrival >= 1440);
  assert.equal(visit.nightlife.hoursStatus, 'open');
  assert.equal(visit.modes[1].stayStatus, 'open');
  const continuous = {5: [], 6: [['02:00', '24:00']], 0: [['00:00', '01:00']]};
  assert.equal(fromItaewon(continuous, {stay: 22 * 60}).modes[1].stayStatus, 'open');
  continuous[6] = [['02:00', '15:00'], ['15:05', '24:00']];
  assert.equal(fromItaewon(continuous, {stay: 22 * 60}).modes[1].stayStatus, 'closed');
});

test('다른 상권을 목적지로 고르면 숙소 목록 없이도 경로가 완성된다', () => {
  const data = structuredClone(routes);
  delete data.scenarios.west.hotels;
  const {nightlife, modes} = plan(data, observations, 'west', '20261121', '01:30', 30, 'nightlife');
  assert.deepEqual(modes, []);
  assert.equal(format(nightlife.arrival), '02:14');
});

test('신촌까지 다시 탈 버스가 없어도 홍대 도착과 하차 후 도보를 안내한다', () => {
  const {nightlife, modes} = plan(routes, observations, 'west', '20261121', '02:30', 60);
  assert.equal(modes[1].reachable, 0);
  assert.equal(nightlife.leg.to.id, '14016');
  assert.equal(format(nightlife.leg.arrive), '03:59');
  assert.equal(nightlife.walkTime, 2);
  assert.equal(format(nightlife.arrival), '04:01');
});

test('강남 상권 도착 시각은 이후 체류 시간과 무관하다', () => {
  for (const stay of [30, 60, 90]) {
    const {nightlife, modes} = plan(routes, observations, 'south', '20261121', '00:25', stay);
    assert.equal(nightlife.leg.from.id, '05230');
    assert.equal(nightlife.leg.to.id, '22167');
    assert.equal(format(nightlife.arrival), '01:00');
    assert.equal(modes[1].leave, nightlife.arrival + stay);
  }
});

test('첫 구간을 계산할 수 없으면 상권 도착 시각도 미산출로 둔다', () => {
  const {nightlife} = plan(routes, observations, 'west', '20261122', '23:55', 30);
  assert.equal(nightlife.arrival, null);
  assert.equal(nightlife.leg.reason, '다음 날 운행 기록 미수록');
});

test('홍대에 더 머물면 실제 관측 시간대에 가능한 연결이 달라진다', () => {
  const [direct, via] = compare('20261121', '02:30', 60);
  assert.equal(direct.reachable, 3);
  assert.equal(format(direct.options[0].arrival), '04:00');
  assert.equal(via.reachable, 0);
  assert.match(via.options[0].reason, /이후 승차 추정 편 없음/);
  assert.equal(via.firstLeg.to.id, '14016');
  assert.equal(via.options[0].finalLeg.from.id, '14015');
});

test('저녁과 자정 직전 출발은 다음 날 운행 기록에서 승차를 찾는다', () => {
  for (const time of ['20:00', '23:55']) {
    const [direct] = compare('20261121', time);
    assert.equal(format(direct.options[0].finalLeg.board), '다음 날 00:30');
    assert.equal(format(direct.options[0].arrival), '다음 날 00:59');
  }
});

test('마지막 날 밤의 자료 누락은 운행 횟수 0과 구분한다', () => {
  const [direct, via] = compare('20261122', '23:55');
  assert.equal(direct.options[0].arrival, null);
  assert.equal(direct.options[0].reason, '다음 날 운행 기록 미수록');
  assert.match(via.options[0].reason, /첫 이동 구간.*다음 날 운행 기록 미수록/);
});

test('관측 날짜가 불연속이면 다다음 날 자료를 대신 쓰지 않는다', () => {
  const records = {20261120: observations['20261120'], 20261122: observations['20261122']};
  const [direct] = compare('20261120', '23:55', 30, records);
  assert.equal(direct.options[0].reason, '다음 날 운행 기록 미수록');
});

test('연도가 바뀌어도 다음 달 1일의 자료를 사용한다', () => {
  const records = {20261231: observations['20261121'], 20270101: observations['20261122']};
  const [direct] = compare('20261231', '23:55', 30, records);
  assert.equal(format(direct.options[0].finalLeg.board), '다음 날 00:30');
});

test('새벽 경유 시간이 길어져도 다음 밤으로 건너뛰지 않는다', () => {
  const [, via] = compare('20261121', '01:00', 12 * 60);
  assert.ok(via.firstLeg.arrive > 0);
  assert.equal(via.reachable, 0);
  assert.match(via.options[0].reason, /이후 승차 추정 편 없음/);
});

test('정류소의 행 자체가 없으면 해당 시간대 0회 관측과 구분한다', () => {
  const day = structuredClone(observations['20261121']);
  delete day.N72.counts[134];
  const [direct] = compare('20261121', '02:30', 30, {20261121: day});
  assert.equal(direct.options[0].reason, '승차 정류소 운행 횟수 자료 미수록');
});

const test = require('node:test');
const assert = require('node:assert/strict');

require('../dist/data.js');
require('../dist/observations.js');
require('../dist/planner.js');

const {plan, format} = globalThis.NIGHT_PLANNER;
const observations = globalThis.NIGHT_OBSERVATIONS;
const routes = globalThis.NIGHT_DATA;

function compare(day, time, stay = 30, records = observations) {
  return plan(routes, records, 'west', day, time, stay).modes;
}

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

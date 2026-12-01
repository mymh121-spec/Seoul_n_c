const data = globalThis.NIGHT_DATA;
const observations = globalThis.NIGHT_OBSERVATIONS;
const planner = globalThis.NIGHT_PLANNER;
const get = id => document.getElementById(id);
const safe = value => String(value).replace(/[&<>"']/g, character =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[character]));

function drawMap(scenario, route) {
  const path = route.stops.filter(stop => stop.seq >= scenario.start && stop.seq <= Math.max(scenario.finish, scenario.mid));
  const returnPath = route.stops.filter(stop => stop.seq >= scenario.returnFrom && stop.seq <= scenario.returnTo);
  const coords = path.concat(returnPath).map(stop => [stop.lon, stop.lat]).concat(scenario.hotels.map(hotel => hotel.coord));
  const x = coords.map(point => point[0]), y = coords.map(point => point[1]);
  const minX = Math.min(...x), minY = Math.min(...y);
  const maxX = Math.max(...x), maxY = Math.max(...y);
  const project = ([lon, lat]) => [77 + (lon-minX)/(maxX-minX)*254, 179 - (lat-minY)/(maxY-minY)*128];
  const plot = stop => project([stop.lon, stop.lat]);
  const nodes = [[scenario.start, scenario.origin], [scenario.mid, scenario.via], [scenario.finish, scenario.zone]];
  get('map').innerHTML = `<svg viewBox="0 0 420 230" role="img" aria-label="${safe(scenario.name)} ${scenario.route} 노선 개요">
    <defs><pattern id="grid" width="22" height="22" patternUnits="userSpaceOnUse"><path d="M 22 0 L 0 0 0 22" fill="none" stroke="#283344" stroke-width="1"/></pattern></defs>
    <rect width="420" height="230" fill="url(#grid)"/>
    <g fill="#a4f7d3"><rect x="18" y="16" width="45" height="25" rx="7" fill="#263c3a"/><text x="40.5" y="33" text-anchor="middle" font-size="13" font-weight="700">${scenario.route}</text></g>
    <polyline points="${path.map(plot).join(' ')}" fill="none" stroke="#3f7767" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <polyline points="${path.map(plot).join(' ')}" fill="none" stroke="#a4f7d3" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    ${returnPath.length ? `<polyline points="${returnPath.map(plot).join(' ')}" fill="none" stroke="#ffd17d" stroke-width="3" stroke-dasharray="4 3"/>` : ''}
    ${nodes.map(([seq,label]) => {
      const [px,py] = plot(path.find(stop => stop.seq === seq));
      const anchor = px > 280 ? 'end' : 'start';
      const tx = px + (anchor === 'end' ? -10 : 10);
      return `<circle cx="${px}" cy="${py}" r="6" fill="#131922" stroke="#a4f7d3" stroke-width="3"/><text x="${tx}" y="${py+23}" text-anchor="${anchor}" paint-order="stroke" stroke="#141a22" stroke-width="5" fill="#f4f6fd" font-size="17" font-weight="700">${safe(label)}</text>`;
    }).join('')}
  </svg>`;
}

let currentPlan;
let activeButton;

function point(name, coordinates) {
  return `${encodeURIComponent(name)},${coordinates[1]},${coordinates[0]}`;
}

function stopPoint(stop) {
  return point(stop.name, [stop.lon, stop.lat]);
}

function walkLink(start, end) {
  return `<a href="https://map.kakao.com/link/by/walk/${start}/${end}" target="_blank" rel="noopener noreferrer">도보 길찾기</a>`;
}

function hotelGuide(hotel) {
  return hotel.url ? ` <a href="${safe(hotel.url)}" target="_blank" rel="noopener noreferrer">숙소 안내 확인</a>` : '';
}

function stopName(stop) {
  return `${safe(stop.name)} <small>정류소 ${safe(stop.id)}</small>`;
}

function boarding(leg) {
  return leg.board === null ? safe(leg.reason) : `${planner.format(leg.board)} 추정 · 해당 시간대 ${leg.recorded}회 기록`;
}

function comparisonCard(mode, index, scenario, stay) {
  const lead = mode.detour ? mode.firstLeg : mode.options[0].finalLeg;
  const viaArrival = mode.detour && lead.arrive !== null
    ? `<p class="via-stop">${safe(scenario.via)}에서 내리는 시각 <b>${planner.format(lead.arrive)} 예상</b><br>${stopName(lead.to)}</p>` : '';
  const rows = mode.options.map((item, hotelIndex) => {
    const available = item.arrival !== null;
    return `<li><strong>${safe(item.hotel.name)}</strong>
      <span class="arrival">${available ? planner.format(item.arrival) + ' 도착 예상' : '도착 미산출'}</span>
      <small class="row-note">${available ? safe(item.finalLeg.to.name) + ' 하차 · 도보 약 ' + item.walkTime + '분' : safe(item.reason)}</small>
      ${available ? `<button class="select-trip" type="button" data-mode="${index}" data-hotel="${hotelIndex}" aria-pressed="false" aria-label="${safe(item.hotel.name)}, ${mode.detour ? '경유' : '직행'} 경로 보기">경로 보기</button>` : ''}
    </li>`;
  }).join('');
  return `<article class="option"><div class="option-head">
    <h2>${mode.detour ? safe(scenario.via) + '에서 ' + stay + '분 더 보내기' : '지금 숙소로 가기'}</h2>
    <span class="count">연결 추정 ${mode.reachable}곳</span></div>
    <p class="path">${safe(scenario.origin)} → ${mode.detour ? safe(scenario.via) + ' → ' : ''}${safe(scenario.zone)} · ${safe(scenario.route)}</p>
    <p class="route-detail">첫 승차 <b>${safe(lead.from.name)} ${safe(lead.from.id)}</b><br>${boarding(lead)}</p>
    ${viaArrival}
    <ul class="rows">${rows}</ul></article>`;
}

function step(time, title, content) {
  return `<li><span class="step-time">${safe(time)}</span><div><strong>${title}</strong><p>${content}</p></div></li>`;
}

function rideSteps(leg, route) {
  return step(planner.format(leg.board), `${safe(route)} 승차`, stopName(leg.from))
    + step(planner.format(leg.arrive), `${safe(route)} 하차`, stopName(leg.to));
}

function openTrip(button) {
  const {scenario, modes, time, stay, day} = currentPlan;
  const mode = modes[Number(button.dataset.mode)];
  const item = mode.options[Number(button.dataset.hotel)];
  const first = mode.firstLeg || item.finalLeg;
  const via = point(scenario.via, scenario.viaCoord);
  const hotel = item.hotel;
  const steps = [step(time, safe(scenario.origin) + ' 출발',
    `상권 기준점에서 ${stopName(first.from)}까지 걸어요. ${walkLink(point(scenario.origin, scenario.originCoord), stopPoint(first.from))}`)];
  if (mode.detour) {
    steps.push(rideSteps(first, scenario.route));
    steps.push(step(planner.format(mode.leave - stay), safe(scenario.via) + '에서 ' + stay + '분 머무르기',
      `하차 정류장에서 상권 기준점까지 ${walkLink(stopPoint(first.to), via)}`));
    steps.push(step(planner.format(mode.leave), safe(scenario.via) + ' 출발',
      `${scenario.returnFrom ? '반대 방면' : '같은 방면'} ${stopName(item.finalLeg.from)}에서 다시 타요. ${walkLink(via, stopPoint(item.finalLeg.from))}`));
  }
  steps.push(rideSteps(item.finalLeg, scenario.route));
  steps.push(step(planner.format(item.arrival), safe(hotel.name) + ' 도착',
    `${safe(hotel.addr)} · 하차 후 도보 약 ${item.walkTime}분 · ${walkLink(stopPoint(item.finalLeg.to), point(hotel.name, hotel.coord))}`));

  if (activeButton) activeButton.setAttribute('aria-pressed', 'false');
  activeButton = button;
  button.setAttribute('aria-pressed', 'true');
  get('trip-title').textContent = hotel.name + '까지 가는 길';
  get('trip-body').innerHTML = `<p class="trip-meta">${Number(day.slice(4, 6))}월 ${Number(day.slice(6))}일 출발 · ${safe(scenario.route)} · ${mode.detour ? safe(scenario.via) + ' 경유' : '직행'} · 운행 기록 기반 예상 시각</p>
    <ol class="steps">${steps.join('')}</ol>
    <p class="check-in"><strong>입실 전 확인</strong> ${safe(hotel.note)}${hotelGuide(hotel)}</p>`;
  get('itinerary').hidden = false;
  get('trip-title').focus();
}

function render() {
  const scenarioKey = get('scenario').value;
  const scenario = data.scenarios[scenarioKey];
  drawMap(scenario, data.routes[scenario.route]);
  get('zone').textContent = scenario.zone;
  get('hotels').innerHTML = scenario.hotels.map(hotel => `<article class="hotel">
    <h3>${safe(hotel.name)}</h3><p>${safe(hotel.addr)}</p>
    <p>${safe(hotel.note)}</p>${hotelGuide(hotel)}</article>`).join('');
  get('itinerary').hidden = true;
  get('trip-body').replaceChildren();
  activeButton = null;
  currentPlan = null;
  const time = get('time').value;
  if (!time) {
    get('results').innerHTML = '<p class="notice">경로를 비교하려면 출발 시각을 입력해 주세요.</p>';
    return;
  }
  const day = get('day').value;
  const stay = Number(document.querySelector('input[name=stay]:checked').value);
  currentPlan = {...planner.plan(data, observations, scenarioKey, day, time, stay), time, stay, day};
  get('results').innerHTML = currentPlan.modes.map((mode, i) => comparisonCard(mode, i, scenario, stay)).join('');
}

get('results').addEventListener('click', event => {
  const button = event.target.closest('.select-trip');
  if (button) openTrip(button);
});
get('back-to-options').addEventListener('click', () => {
  activeButton?.focus();
});
get('scenario').addEventListener('change', render);
get('day').addEventListener('change', render);
get('time').addEventListener('input', render);
document.querySelectorAll('input[name=stay]').forEach(control => control.addEventListener('change', render));
render();

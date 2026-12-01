const data = globalThis.NIGHT_DATA;
const observations = globalThis.NIGHT_OBSERVATIONS;
const planner = globalThis.NIGHT_PLANNER;
const stopIndex = globalThis.NIGHT_STOP_INDEX;
const radius = globalThis.NIGHT_RADIUS;
const get = id => document.getElementById(id);
const safe = value => String(value).replace(/[&<>"']/g, character =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[character]));

function drawMap(scenario, route, nightlifeOnly, venue) {
  const end = nightlifeOnly ? scenario.mid : Math.max(scenario.finish, scenario.mid);
  const path = route.stops.filter(stop => stop.seq >= scenario.start && stop.seq <= end);
  const returnPath = nightlifeOnly ? [] : route.stops.filter(stop => stop.seq >= scenario.returnFrom && stop.seq <= scenario.returnTo);
  const coords = path.concat(returnPath).map(stop => [stop.lon, stop.lat]);
  coords.push(scenario.originCoord, scenario.viaCoord);
  if (!nightlifeOnly) coords.push(...scenario.hotels.map(hotel => hotel.coord));
  const x = coords.map(point => point[0]), y = coords.map(point => point[1]);
  const minX = Math.min(...x), minY = Math.min(...y);
  const maxX = Math.max(...x), maxY = Math.max(...y);
  const project = ([lon, lat]) => [77 + (lon-minX)/(maxX-minX)*254, 179 - (lat-minY)/(maxY-minY)*128];
  const plot = stop => project([stop.lon, stop.lat]);
  const pickup = route.stops.find(stop => stop.seq === (scenario.returnFrom || scenario.mid));
  const dropoff = route.stops.find(stop => stop.seq === scenario.mid);
  const nodes = [[scenario.start, scenario.origin]];
  if (!scenario.lodgingOnly) nodes.push([scenario.mid, scenario.via]);
  if (!nightlifeOnly) nodes.push([scenario.finish, scenario.zone]);
  const destination = nightlifeOnly ? scenario.via : scenario.zone;
  get('map').innerHTML = `<svg viewBox="0 0 420 230" role="img" aria-label="${safe(scenario.origin)}에서 ${safe(destination)}까지 ${scenario.route} 노선 개요">
    <defs><pattern id="grid" width="22" height="22" patternUnits="userSpaceOnUse"><path d="M 22 0 L 0 0 0 22" fill="none" stroke="#283344" stroke-width="1"/></pattern></defs>
    <rect width="420" height="230" fill="url(#grid)"/>
    <g fill="#a4f7d3"><rect x="18" y="16" width="45" height="25" rx="7" fill="#263c3a"/><text x="40.5" y="33" text-anchor="middle" font-size="13" font-weight="700">${scenario.route}</text></g>
    <polyline points="${path.map(plot).join(' ')}" fill="none" stroke="#3f7767" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <polyline points="${path.map(plot).join(' ')}" fill="none" stroke="#a4f7d3" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <polyline points="${project(scenario.originCoord)} ${plot(path[0])}" fill="none" stroke="#ffd17d" stroke-width="2" stroke-dasharray="3 2"/>
    ${nightlifeOnly || venue ? `<polyline points="${plot(dropoff)} ${project(scenario.viaCoord)} ${nightlifeOnly ? '' : plot(pickup)}" fill="none" stroke="#ffd17d" stroke-width="2" stroke-dasharray="3 2"/>` : ''}
    ${returnPath.length ? `<polyline points="${returnPath.map(plot).join(' ')}" fill="none" stroke="#a4f7d3" stroke-width="3" stroke-dasharray="4 3"/>` : ''}
    ${nodes.map(([seq,label]) => {
      let [px,py] = plot(path.find(stop => stop.seq === seq));
      if (seq === scenario.start) [px,py] = project(scenario.originCoord);
      if ((nightlifeOnly || venue) && seq === scenario.mid) [px,py] = project(scenario.viaCoord);
      const anchor = px > 280 ? 'end' : 'start';
      const tx = px + (anchor === 'end' ? -10 : 10);
      return `<circle cx="${px}" cy="${py}" r="6" fill="#131922" stroke="#a4f7d3" stroke-width="3"/><text x="${tx}" y="${py+23}" text-anchor="${anchor}" paint-order="stroke" stroke="#141a22" stroke-width="5" fill="#f4f6fd" font-size="17" font-weight="700">${safe(label)}</text>`;
    }).join('')}
  </svg>`;
}

let currentPlan;
let activeButton;
let queryKey;
let compute;

const arrivalHours = {open: '안내 영업시간 안', closed: '안내 영업시간 밖', unknown: '영업시간 확인 필요'};
const stayHours = {open: '선택한 체류 시간 전체가 안내 영업시간에 포함됩니다.',
  closed: '선택한 시간만큼 머무르면 안내 영업시간을 벗어납니다.',
  unknown: '이 시간만큼 머물 수 있는지 확인이 필요합니다.'};

function updateVenueChoices(key, scenario, lodging) {
  const group = get('venue-choices');
  const venues = globalThis.NIGHT_VENUES[scenario.venueArea || key] || [];
  const options = [null, ...venues];
  get('venue-heading').textContent = scenario.via + (lodging ? '에서 들를 곳' : '에서 갈 곳');
  if (group.dataset.corridor !== key) {
    group.innerHTML = options.map(venue => `<label class="venue-choice">
      <input type="radio" name="venue" value="${venue ? safe(venue.id) : 'station'}" ${venue ? '' : 'checked'}>
      <span><strong>${safe(venue?.name || scenario.viaPoint)}</strong><small>${safe(venue?.kind || '상권 기준점')}</small>
      <span class="venue-arrival"></span></span></label>`).join('');
    group.dataset.corridor = key;
  }
  group.querySelectorAll('.venue-arrival').forEach((status, i) => {
    if (!compute) { status.textContent = ''; return; }
    const venue = options[i];
    const {nightlife} = compute(0, 'nightlife', venue);
    status.textContent = nightlife.arrival === null ? '도착 추정 불가'
      : planner.format(nightlife.arrival) + ' 예상' + (venue ? ' · ' + arrivalHours[nightlife.hoursStatus] : '');
    status.classList.toggle('unavailable', !!venue && nightlife.hoursStatus === 'closed');
  });
  const choice = group.querySelector(':checked').value;
  const venue = venues.find(item => item.id === choice);
  get('venue-info').hidden = !venue;
  if (venue) {
    const schedule = venue.schedule.map(({label, from, to}) =>
      `${label} ${from}~${to < from ? '익일 ' : ''}${to}`).join(' / ');
    get('venue-info').innerHTML = `<strong>${safe(venue.name)}</strong> · ${safe(venue.address)}<br>
      ${safe(schedule || '영업시간 미확인')} ${safe(venue.note || '')}
      <a href="${safe(venue.url)}" target="_blank" rel="noopener noreferrer">${safe(venue.source)} 안내</a>
      · 당일 휴무와 마지막 입장은 현장 확인`;
  }
  return venue;
}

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

function nightlifeCard({scenario, nightlife, venue}) {
  const {leg, arrival, walkTime} = nightlife;
  return `<article class="option next-zone">
    <div><h2>${safe(scenario.origin)} → ${safe(scenario.via)}</h2>
      <p class="path">${safe(scenario.route)} · ${stopName(leg.from)} 승차 · ${stopName(leg.to)} 하차</p></div>
    ${arrival === null ? `<p class="unavailable">${safe(leg.reason)}</p>` :
      `<div class="zone-action"><p><b>${planner.format(arrival)} 도착 예상</b><br>${safe(scenario.viaPoint)} · 하차 후 도보 약 ${walkTime}분</p>
       <button type="button" class="select-trip" data-nightlife aria-pressed="false">${safe(venue?.name || scenario.via)}까지 경로 보기</button></div>`}
  </article>`;
}

function comparisonCard(mode, index, scenario, stay, venue) {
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
    <h2>${mode.detour ? safe(venue?.name || scenario.via) + '에서 ' + stay + '분 더 보내기' : '지금 숙소로 가기'}</h2>
    <span class="count">교통 연결 ${mode.reachable}곳</span></div>
    <p class="path">${safe(scenario.origin)} → ${mode.detour ? safe(scenario.via) + ' → ' : ''}${safe(scenario.zone)} · ${safe(scenario.route)}</p>
    <p class="route-detail">첫 승차 <b>${safe(lead.from.name)} ${safe(lead.from.id)}</b><br>${boarding(lead)}</p>
    ${viaArrival}
    ${mode.detour && venue && mode.leave !== null ? `<p class="stay-note ${mode.stayStatus === 'closed' ? 'unavailable' : ''}">${stayHours[mode.stayStatus]}</p>` : ''}
    <ul class="rows">${rows}</ul></article>`;
}

function step(time, title, content) {
  return `<li><span class="step-time">${safe(time)}</span><div><strong>${title}</strong><p>${content}</p></div></li>`;
}

function rideSteps(leg, route) {
  return step(planner.format(leg.board), `${safe(route)} 승차`, stopName(leg.from))
    + step(planner.format(leg.arrive), `${safe(route)} 하차`, stopName(leg.to));
}

function startStep(scenario, time, from) {
  const minutes = planner.walk(scenario.originCoord, [from.lon, from.lat]);
  return step(time, safe(scenario.origin) + ' 출발',
    `${safe(scenario.originPoint || scenario.origin)}에서 ${stopName(from)}까지 도보 약 ${minutes}분 · ${walkLink(point(scenario.originPoint || scenario.origin, scenario.originCoord), stopPoint(from))}`);
}

function showTrip(button, title, description, steps, footer) {
  const {scenario, day} = currentPlan;
  if (activeButton) activeButton.setAttribute('aria-pressed', 'false');
  activeButton = button;
  button.setAttribute('aria-pressed', 'true');
  get('trip-title').textContent = title;
  get('trip-body').innerHTML = `<p class="trip-meta">${Number(day.slice(4, 6))}월 ${Number(day.slice(6))}일 출발 · ${safe(scenario.route)} · ${safe(description)} · 운행 기록 기반 예상 시각</p>
    <ol class="steps">${steps.join('')}</ol>${footer}`;
  get('itinerary').hidden = false;
  get('trip-title').focus();
}

function openNightlifeTrip(button) {
  const {scenario, nightlife, time, venue} = currentPlan;
  const {leg, walkTime, arrival} = nightlife;
  const steps = [
    startStep(scenario, time, leg.from),
    rideSteps(leg, scenario.route),
    step(planner.format(arrival), safe(scenario.viaPoint) + ' 도착',
      `${venue ? safe(venue.address) + ' · ' + arrivalHours[nightlife.hoursStatus] : '상권 기준점까지'} · 도보 약 ${walkTime}분 · ${walkLink(stopPoint(leg.to), point(scenario.viaPoint, scenario.viaCoord))}`),
  ];
  const destination = venue?.name || scenario.via;
  showTrip(button, destination + '까지 가는 길', '상권 간 이동', steps,
    `<button type="button" class="text-button" id="continue-to-hotel">${safe(destination)} 체류 후 숙소 경로 비교</button>`);
}

function openHotelTrip(button) {
  const {scenario, modes, time, stay, venue} = currentPlan;
  const mode = modes[Number(button.dataset.mode)];
  const item = mode.options[Number(button.dataset.hotel)];
  const first = mode.firstLeg || item.finalLeg;
  const via = point(scenario.viaPoint, scenario.viaCoord);
  const hotel = item.hotel;
  const steps = [startStep(scenario, time, first.from)];
  if (mode.detour) {
    steps.push(rideSteps(first, scenario.route));
    steps.push(step(planner.format(mode.leave - stay), safe(venue?.name || scenario.via) + '에서 ' + stay + '분 체류 가정',
      `하차 정류장에서 ${safe(scenario.viaPoint)}까지 ${walkLink(stopPoint(first.to), via)} ${venue ? stayHours[mode.stayStatus] : ''}`));
    steps.push(step(planner.format(mode.leave), safe(venue?.name || scenario.via) + ' 출발',
      `${scenario.returnFrom ? '반대 방면' : '같은 방면'} ${stopName(item.finalLeg.from)}에서 다시 타요. ${walkLink(via, stopPoint(item.finalLeg.from))}`));
  }
  steps.push(rideSteps(item.finalLeg, scenario.route));
  steps.push(step(planner.format(item.arrival), safe(hotel.name) + ' 도착',
    `${safe(hotel.addr)} · 하차 후 도보 약 ${item.walkTime}분 · ${walkLink(stopPoint(item.finalLeg.to), point(hotel.name, hotel.coord))}`));

  showTrip(button, hotel.name + '까지 가는 길', mode.detour ? scenario.via + ' 경유' : '직행', steps,
    `<p class="check-in"><strong>입실 전 확인</strong> ${safe(hotel.note)}${hotelGuide(hotel)}</p>`);
}

function render() {
  const scenarioKey = get('scenario').value;
  const corridor = data.scenarios[scenarioKey];
  get('goal').options[0].disabled = Boolean(corridor.lodgingOnly);
  if (corridor.lodgingOnly) get('goal').value = 'lodging';
  const nightlifeOnly = get('goal').value === 'nightlife';
  const time = get('time').value;
  const day = get('day').value;
  const nextKey = `${scenarioKey}/${day}/${time}`;
  if (nextKey !== queryKey) {
    compute = time ? planner.prepare(data, observations, scenarioKey, day, time) : null;
    queryKey = nextKey;
  }
  get('place-picker').hidden = Boolean(corridor.lodgingOnly);
  const venue = corridor.lodgingOnly ? null : updateVenueChoices(scenarioKey, corridor, !nightlifeOnly);
  const scenario = venue ? {...corridor, viaPoint: venue.name, viaCoord: venue.coord} : corridor;
  get('access-note').hidden = !corridor.sourceNote;
  get('access-note').textContent = corridor.sourceNote || '';
  get('stay-control').hidden = nightlifeOnly || Boolean(corridor.lodgingOnly);
  get('lodging').hidden = nightlifeOnly;
  get('hotel-notice').hidden = nightlifeOnly;
  drawMap(scenario, data.routes[scenario.route], nightlifeOnly, venue);
  if (!nightlifeOnly) {
    get('zone').textContent = scenario.zone;
    get('hotels').innerHTML = scenario.hotels.map(hotel => `<article class="hotel">
      <h3>${safe(hotel.name)}</h3><p>${safe(hotel.addr)}</p>
      <p>${safe(hotel.note)}</p>${hotelGuide(hotel)}</article>`).join('');
  }
  get('itinerary').hidden = true;
  get('trip-body').replaceChildren();
  activeButton = null;
  currentPlan = null;
  if (!time) {
    document.querySelectorAll('.stay-result').forEach(label => { label.textContent = ''; });
    get('results').innerHTML = '<p class="notice">경로를 보려면 출발 시각을 입력해 주세요.</p>';
    return;
  }
  const stay = Number(document.querySelector('input[name=stay]:checked').value);
  let selectedPlan;
  if (nightlifeOnly) {
    selectedPlan = compute(stay, 'nightlife', venue);
  } else if (corridor.lodgingOnly) {
    selectedPlan = compute(0, 'lodging');
  } else {
    for (const radio of document.querySelectorAll('input[name=stay]')) {
      const minutes = Number(radio.value);
      const routePlan = compute(minutes, 'lodging', venue);
      const detour = routePlan.modes[1];
      let label = '교통 연결 예상';
      if (detour.reachable === 0) {
        label = detour.options.every(item => item.reason.includes('이후 승차 추정 편 없음')) ? '승차 추정 편 없음' : '교통 자료 부족';
      } else if (venue) {
        label = {open: '체류 후 연결 예상', closed: '영업시간 밖', unknown: '운영 확인 필요'}[detour.stayStatus];
      }
      radio.parentElement.querySelector('.stay-result').textContent = label;
      if (stay === minutes) selectedPlan = routePlan;
    }
  }
  currentPlan = {...selectedPlan, scenario, venue, time, stay, day};
  get('results').innerHTML = nightlifeOnly ? nightlifeCard(currentPlan)
    : currentPlan.modes.map((mode, i) => comparisonCard(mode, i, scenario, stay, venue)).join('');
}

get('results').addEventListener('click', event => {
  const button = event.target.closest('.select-trip');
  if (!button) return;
  if (button.hasAttribute('data-nightlife')) openNightlifeTrip(button);
  else openHotelTrip(button);
});
get('trip-body').addEventListener('click', event => {
  if (!event.target.closest('#continue-to-hotel')) return;
  get('goal').value = 'lodging';
  render();
  document.querySelector('input[name=stay]:checked').focus();
});
get('back-to-options').addEventListener('click', () => {
  activeButton?.focus();
});
get('goal').addEventListener('change', render);
get('venue-choices').addEventListener('change', render);
get('scenario').addEventListener('change', render);
get('day').addEventListener('change', render);
get('time').addEventListener('input', render);
document.querySelectorAll('input[name=stay]').forEach(control => control.addEventListener('change', render));

const coverage = Object.entries(data.scenarios).map(([key, scenario]) => {
  const from = data.routes[scenario.route].stops.find(stop => stop.seq === scenario.start);
  const coord = [from.lon, from.lat];
  const distance = radius.distanceMeters(scenario.originCoord, coord);
  const mid = data.routes[scenario.route].stops.find(stop => stop.seq === scenario.mid);
  const exitDistance = radius.distanceMeters(scenario.viaCoord, [mid.lon, mid.lat]);
  const outside = distance > stopIndex.radiusMeters || (!scenario.lodgingOnly && exitDistance > stopIndex.radiusMeters);
  return {key, scenario, from, distance, outside, walk: planner.walk(scenario.originCoord, coord)};
});

function updateCoverage(preferred = get('scenario').value) {
  const shown = coverage.filter(row => !row.outside || get('include-outside').checked);
  get('scenario').replaceChildren();
  for (const {key, scenario, outside} of shown) {
    const destination = scenario.lodgingOnly ? scenario.zone + ' 숙소 직행' : scenario.via + ' · ' + scenario.zone;
    const suffix = outside ? ', 1km 밖 도보' : '';
    get('scenario').add(new Option(`${scenario.origin} → ${destination} (${scenario.route}${suffix})`, key));
  }
  if (shown.some(row => row.key === preferred)) get('scenario').value = preferred;
  get('coverage-rows').innerHTML = shown.map(({key, scenario, from, distance, walk}) => {
    const button = (goal, label) => `<button type="button" class="table-link" data-key="${safe(key)}" data-goal="${goal}">${safe(label)}</button>`;
    return `<tr><th scope="row">${safe(scenario.origin)}</th><td>직선 ${Math.round(distance)}m · 도보 약 ${walk}분<br>${stopName(from)}</td>
      <td>${safe(scenario.route)}</td><td>${scenario.lodgingOnly ? '숙소 직행' : button('nightlife', scenario.via)}</td>
      <td>${button('lodging', scenario.zone)}<br><small>${safe(scenario.hotels.map(h => h.name).join(', '))}</small></td></tr>`;
  }).join('');
}

function centerLabel(center) {
  return center.line ? `${center.name} (${center.line})` : center.name;
}

function nearStopList(center, stops) {
  const entries = stops.map(({stop, routes}) =>
    `<li><b>${safe(stop.name)}</b> ${safe(stop.id)} · ${Math.round(stop.distance)}m · ${safe([...routes].join(', '))}</li>`).join('');
  return `<section><h3>${safe(centerLabel(center))} · ${stops.length}곳</h3>
    ${entries ? `<ul>${entries}</ul>` : '<p>반경 안에 N버스 정류소가 없습니다.</p>'}</section>`;
}

let lodgingDataPromise;
let nearbyHotelCount = 8;
let nearbyHotelMatches;
let selectedLodgingStop;
let preferredLodgingKind = 'all';
let commonSpaceOnly = false;
try {
  const previous = sessionStorage.getItem('night.lodging.kind');
  if (Object.hasOwn(radius.lodgingKinds, previous)) preferredLodgingKind = previous;
  commonSpaceOnly = sessionStorage.getItem('night.lodging.common') === 'true';
} catch { /* Current-page preferences also work without browser storage. */ }

function loadLodgings() {
  if (!lodgingDataPromise) {
    lodgingDataPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'lodging-index.js';
      script.onload = () => resolve(globalThis.NIGHT_LODGINGS);
      script.onerror = () => {
        script.remove();
        lodgingDataPromise = undefined;
        reject(new Error('lodging-index.js'));
      };
      document.head.append(script);
    });
  }
  return lodgingDataPromise;
}

function updateLodgingFilter(select, matches) {
  const counts = {all:matches.length, private:0, guest:0, unknown:0};
  for (const {hotel} of matches) counts[radius.kindOfLodging(hotel)]++;
  const kinds = Object.keys(counts).filter(kind => kind !== 'unknown' || counts.unknown > 0 || preferredLodgingKind === 'unknown');
  select.replaceChildren(...kinds.map(kind => new Option(radius.lodgingKinds[kind] + ' (' + counts[kind] + '곳)', kind)));
  select.value = preferredLodgingKind;
  const checkbox = select.closest('.lodging-filter').querySelector('[data-lodging-common]');
  checkbox.closest('label').hidden = preferredLodgingKind !== 'guest';
  checkbox.checked = commonSpaceOnly;
}

function lodgingResults(matches, limit, fromName, fromPoint) {
  const verifiedCommon = preferredLodgingKind === 'guest' && commonSpaceOnly;
  const filtered = radius.filterLodgings(matches, preferredLodgingKind, verifiedCommon);
  const visible = filtered.slice(0, limit);
  const kindLabel = radius.lodgingKinds[preferredLodgingKind] + (verifiedCommon ? ' · 공용 공간 확인' : '');
  const count = `<p><strong>${safe(fromName)}에서 직선 1km 이내 · ${safe(kindLabel)} ${filtered.length}곳</strong></p>`;
  const entries = visible.map(({hotel, distance}) => {
    const category = radius.lodgingKinds[radius.kindOfLodging(hotel)];
    const evidence = hotel.stayEvidence || '숙소 유형을 확인할 자료 없음';
    const features = [hotel.rooms, hotel.facilities].filter(value => typeof value === 'string' && value.trim());
    const source = typeof hotel.facilityUrl === 'string' && hotel.facilityUrl.startsWith('https://')
      ? ` · <a href="${safe(hotel.facilityUrl)}" target="_blank" rel="noopener noreferrer">시설 안내</a>` : '';
    return `<li><div><b>${safe(hotel.name)}</b> · ${Math.round(distance)}m
      <small>${safe(category)} · ${safe(evidence)} · 등록 업종 ${safe(hotel.type)}</small>
      <small>${safe(hotel.addr)}</small>${features.length ? '<small>' + safe(features.join(' · ')) + source + '</small>' : ''}</div>${walkLink(fromPoint, point(hotel.name, hotel.coord))}</li>`;
  });
  const empty = verifiedCommon ? '이 위치에서 1km 이내에 공용 공간이 확인된 숙소가 없어요. 선택을 풀면 다른 게스트하우스·호스텔도 볼 수 있습니다.' : matches.length
    ? '선택한 유형의 숙소가 없습니다. 다른 유형이나 전체 숙소를 선택하세요.'
    : '이 위치에서 직선 1km 이내에 좌표로 확인된 숙소가 없습니다.';
  return {html:count + (entries.length ? '<ul class="near-hotel-list">' + entries.join('') + '</ul>' : '<p>' + empty + '</p>'),
    hasMore:visible.length < filtered.length};
}

function showNearbyHotels() {
  updateLodgingFilter(get('near-kind'), nearbyHotelMatches);
  get('near-kind-control').hidden = false;
  const result = lodgingResults(nearbyHotelMatches, nearbyHotelCount, selectedLodgingStop.name, stopPoint(selectedLodgingStop));
  get('near-hotels').innerHTML = result.html;
  get('more-near-hotels').hidden = !result.hasMore;
}

async function updateNearbyHotels() {
  const destination = stopIndex.centers[get('near-destination').value];
  const stop = destination.stops.find(item => item.id === get('lodging-stop').value);
  selectedLodgingStop = stop;
  nearbyHotelMatches = undefined;
  nearbyHotelCount = 8;
  get('near-kind-control').hidden = true;
  get('more-near-hotels').hidden = true;
  if (!get('near-lodging').open) return;
  if (!stop) {
    get('near-hotels').textContent = '이 상권의 1km 반경 안에서 선택할 N버스 정류소가 없습니다.';
    return;
  }
  get('near-hotels').textContent = '숙소를 찾고 있습니다…';
  try {
    const lodgings = await loadLodgings();
    if (stop !== selectedLodgingStop) return;
    nearbyHotelMatches = radius.nearbyLodgings(stop, lodgings, stopIndex.radiusMeters);
    showNearbyHotels();
  } catch {
    if (stop === selectedLodgingStop) get('near-hotels').textContent = '숙소 자료를 불러오지 못했습니다. 이 항목을 닫았다가 다시 열어 주세요.';
  }
}

function renderNearby() {
  const origin = stopIndex.centers[get('near-origin').value];
  const destination = stopIndex.centers[get('near-destination').value];
  const starts = radius.uniqueStops(origin);
  const ends = radius.uniqueStops(destination);
  const routes = radius.directPairs(origin, destination);
  let message = '';
  if (origin === destination) message = '다른 도착 상권을 고르면 직통 후보를 볼 수 있습니다.';
  else if (!starts.length || !ends.length) {
    const missing = [!starts.length && origin.name, !ends.length && destination.name].filter(Boolean);
    message = missing.join(', ') + ' 기준 1km 안에 N버스 정류소가 없습니다.';
  } else if (!routes.length) message = '양쪽에 정류소가 있지만 같은 방면으로 순서대로 지나는 직통 후보가 없습니다.';
  get('near-results').innerHTML = `<p><strong>출발 정류소 ${starts.length}곳 · 도착 정류소 ${ends.length}곳</strong></p>` +
    (message ? `<p>${safe(message)}</p>` : `<ul class="near-routes">${routes.map(({from, to}) =>
      `<li><b>${safe(from.route)}</b><div>${stopName(from)} 승차 → ${stopName(to)} 하차
      <small>${safe(stopIndex.directionNames[from.route][from.direction])} 방면 · 출발역에서 ${Math.round(from.distance)}m · 도착역까지 ${Math.round(to.distance)}m (직선)</small>
      <small>출발역에서 ${walkLink(point(origin.name, origin.coord), stopPoint(from))} · 도착역까지 ${walkLink(stopPoint(to), point(destination.name, destination.coord))}</small></div></li>`).join('')}</ul>
      <p class="near-meta">같은 노선·방면에서 양끝 직선거리 합이 가장 짧은 정류소 쌍입니다. 아래 시연 구간에서는 과거 운행 기록으로 추정한 승차 시각도 볼 수 있습니다.</p>`);
  get('near-stops').innerHTML = nearStopList(origin, starts) + (origin === destination ? '' : nearStopList(destination, ends));
  const stopSelect = get('lodging-stop');
  stopSelect.replaceChildren(...ends.map(({stop, routes}) => new Option(`${stop.name} (${stop.id}) · ${[...routes].join(', ')}`, stop.id)));
  stopSelect.disabled = !ends.length;
  if (routes.length) stopSelect.value = routes[0].to.id;
  updateNearbyHotels();
}

for (const [key, center] of Object.entries(stopIndex.centers)) {
  for (const id of ['near-origin', 'near-destination']) get(id).add(new Option(centerLabel(center), key));
}
get('near-origin').value = '구로';
get('near-destination').value = '홍대입구';
get('near-origin').addEventListener('change', renderNearby);
get('near-destination').addEventListener('change', renderNearby);
get('near-lodging').addEventListener('toggle', updateNearbyHotels);
document.addEventListener('change', event => {
  if (event.target.matches('select[data-lodging-kind]')) {
    if (!Object.hasOwn(radius.lodgingKinds, event.target.value)) return;
    preferredLodgingKind = event.target.value;
  } else if (event.target.matches('input[data-lodging-common]')) {
    commonSpaceOnly = event.target.checked;
  } else return;
  try {
    sessionStorage.setItem('night.lodging.kind', preferredLodgingKind);
    sessionStorage.setItem('night.lodging.common', String(commonSpaceOnly));
  } catch { /* Optional browser storage. */ }
  nearbyHotelCount = 8;
  if (nearbyHotelMatches && selectedLodgingStop && get('near-lodging').open) showNearbyHotels();
  document.dispatchEvent(new Event('night:lodging-kind'));
});
get('lodging-stop').addEventListener('change', updateNearbyHotels);
get('more-near-hotels').addEventListener('click', () => { nearbyHotelCount += 8; showNearbyHotels(); });
get('include-outside').addEventListener('change', () => { updateCoverage(); render(); });
get('coverage-rows').addEventListener('click', event => {
  const button = event.target.closest('button[data-key]');
  if (!button) return;
  get('scenario').value = button.dataset.key;
  get('goal').value = button.dataset.goal;
  get('coverage').open = false;
  render();
  get('scenario').focus();
});
updateCoverage();
renderNearby();
render();

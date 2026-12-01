(() => {
  const panel = document.getElementById('after-meeting');
  const {centers, radiusMeters, directionNames} = globalThis.NIGHT_STOP_INDEX;
  const {distanceMeters, directPairs, nearbyLodgings} = globalThis.NIGHT_RADIUS;
  let selected;
  let routesByArea;
  let hotels;
  let hotelLimit;

  // A route may visit the same stop twice in different directions.
  const visits = new Map();
  for (const center of Object.values(centers)) {
    for (const stop of center.stops) visits.set(stop.route + '/' + stop.seq, stop);
  }

  function destinations(place) {
    const stops = [];
    for (const stop of visits.values()) {
      const distance = distanceMeters(place.coord, [stop.lon, stop.lat]);
      if (distance <= radiusMeters) stops.push({...stop, distance});
    }
    const result = new Map();
    for (const [area, center] of Object.entries(centers)) {
      if (area === place.areaKey) continue;
      const pairs = directPairs({stops}, center);
      if (pairs.length) result.set(area, pairs);
    }
    return result;
  }

  function showRoutes() {
    const area = document.getElementById('after-area').value;
    const pairs = routesByArea.get(area);
    const center = centers[area];
    const place = selected.place;
    document.getElementById('after-choices').innerHTML = `<ul class="near-routes">${pairs.map(({from, to}) =>
      `<li><b>${safe(from.route)}</b><div>${stopName(from)} 승차 → ${stopName(to)} 하차
      <small>${safe(directionNames[from.route][from.direction])} 방면 · 모임 장소에서 ${Math.round(from.distance)}m · 하차 후 ${Math.round(to.distance)}m</small>
      <small>승차까지 ${walkLink(point(place.name, place.coord), stopPoint(from))} · 도착지까지 ${walkLink(stopPoint(to), point(center.name, center.coord))}</small></div></li>`).join('')}</ul>
      <p class="near-meta">양쪽에서 1km 안에 타고 내리는 직통 노선입니다. 모임 종료 시각의 실제 배차는 정류소에서 확인하세요.</p>`;
  }

  function showHotels() {
    const place = selected.place;
    updateLodgingFilter(document.getElementById('after-kind'), hotels);
    const result = lodgingResults(hotels, hotelLimit, place.name, point(place.name, place.coord));
    document.getElementById('after-choices').innerHTML = result.html +
      (result.hasMore ? '<button type="button" id="after-more" class="text-button">숙소 더 보기</button>' : '');
  }

  document.addEventListener('night:after-meetup', async ({detail}) => {
    const place = globalThis.NIGHT_MEET_PLACES.find(item => item.id === detail.placeId);
    if (!place || !Number.isFinite(detail.endsAt)) return;
    const selection = {place, goal: detail.goal};
    selected = selection;
    const lodging = detail.goal === 'lodging';
    const when = new Intl.DateTimeFormat('ko-KR', {timeZone: 'Asia/Seoul', month: 'long', day: 'numeric',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(detail.endsAt);
    panel.hidden = false;
    panel.innerHTML = `<h2>${lodging ? '모임 후 근처 숙소' : '모임 후 한 곳 더'}</h2>
      <p class="nearby-intro">${safe(when)} 종료 예정 · ${safe(place.name)}에서 출발</p>
      <div id="after-options"></div><div id="after-choices"></div>`;
    panel.focus();
    panel.scrollIntoView({block: 'start'});
    const choices = document.getElementById('after-choices');
    if (lodging) {
      hotels = undefined;
      choices.textContent = '주변 숙소를 찾고 있어요.';
      try {
        const records = await loadLodgings();
        if (selection !== selected) return;
        hotels = nearbyLodgings({lon: place.coord[0], lat: place.coord[1]}, records, radiusMeters);
        hotelLimit = 5;
        document.getElementById('after-options').innerHTML = '<div class="lodging-filter"><label>찾는 숙소 유형<select id="after-kind" data-lodging-kind></select></label><label class="common-space" hidden><input type="checkbox" id="after-common" data-lodging-common>공용 공간이 확인된 숙소만</label></div><p class="near-meta">개인실·도미토리, 공용 공간 이용, 새벽 입실과 빈방은 숙소에 확인하세요.</p>';
        showHotels();
      } catch {
        if (selection === selected) choices.textContent = '숙소 자료를 불러오지 못했어요. 숙소 찾기를 다시 눌러 주세요.';
      }
      return;
    }
    routesByArea = destinations(place);
    if (!routesByArea.size) {
      choices.textContent = '이 모임 장소에서 1km 안에 탈 수 있는 수록 직통 경로가 없어요.';
      return;
    }
    const keys = [...routesByArea.keys()];
    document.getElementById('after-options').innerHTML = `<label>다음 상권<select id="after-area">${keys.map(key =>
      `<option value="${safe(key)}">${safe(centers[key].name)}</option>`).join('')}</select></label>`;
    showRoutes();
  });
  panel.addEventListener('change', event => { if (event.target.id === 'after-area') showRoutes(); });
  document.addEventListener('night:lodging-kind', () => {
    if (selected?.goal !== 'lodging' || !hotels || !document.getElementById('after-kind')) return;
    hotelLimit = 5;
    showHotels();
  });
  panel.addEventListener('click', event => {
    if (event.target.id !== 'after-more') return;
    hotelLimit += 10;
    showHotels();
  });
})();

(() => {
  const el = id => document.getElementById(id);
  const panel = el('meetups');
  const engine = globalThis.NIGHT_MEETING_ROUTES;
  const places = new Map(globalThis.NIGHT_MEET_PLACES.map(place => [place.id, place]));
  const minute = 60000;
  const day = 1440 * minute;
  const practiceStart = Date.parse('2026-11-21T01:30:00+09:00');
  const practice = [
    {id: 'walk-hongdae', title: '홍대 밤거리 40분 같이 걷기', placeId: 'hongdae-station', startsAt: practiceStart + 70 * minute, duration: 40, capacity: 3, count: 2, mine: null},
    {id: 'drink-feather', title: '깃털에서 위스키 한 잔', placeId: 'feather', startsAt: practiceStart + 95 * minute, duration: 30, capacity: 4, count: 1, mine: null},
  ];
  const dateFormat = new Intl.DateTimeFormat('ko-KR', {timeZone: 'Asia/Seoul', month:'short', day:'numeric'});
  const timeFormat = new Intl.DateTimeFormat('ko-KR', {timeZone: 'Asia/Seoul', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
  let mode = 'demo';
  let shared = [];
  let sharedReady = false;
  let signedIn = false;
  let refreshVersion = 0;
  let writing = false;
  let createAttempt;
  const recentKey = 'night.meet.recent.v1';

  const node = (tag, value, className) => {
    const element = document.createElement(tag);
    if (value !== undefined) element.textContent = value;
    if (className) element.className = className;
    return element;
  };
  const kstValue = epoch => new Date(epoch + 9 * 60 * minute).toISOString().slice(0, 16);
  const readKst = value => value ? Date.parse(value + '+09:00') : NaN;
  const departTime = () => readKst(el('meet-depart').value);
  const clock = () => mode === 'demo' ? (Number.isFinite(departTime()) ? departTime() : practiceStart) : Date.now();
  const time = epoch => timeFormat.format(epoch);
  const arrivalTime = epoch => time(Math.round(epoch / minute) * minute);
  const stamp = epoch => dateFormat.format(epoch) + ' ' + time(epoch);
  const ends = item => item.startsAt + item.duration * minute;
  const rows = () => mode === 'demo' ? practice : shared;
  const authenticated = () => mode === 'demo' || (sharedReady && signedIn);
  const status = message => { el('meet-status').textContent = message; };
  const makeId = () => globalThis.crypto?.randomUUID?.() ?? ('night_' + Date.now() + '_' + Math.random().toString(36).slice(2));

  function recentPlaces() {
    try {
      const values = JSON.parse(sessionStorage.getItem(recentKey) || '[]');
      return Array.isArray(values) ? values.filter(item => places.has(item.placeId) && Number.isFinite(item.endsAt)) : [];
    } catch { return []; }
  }

  // Keep just the previous place and finish time so the participant can still
  // plan the next leg after the shared listing closes.
  function rememberPlaces() {
    const now = Date.now();
    const confirmed = shared.filter(item => item.mine).map(item => ({id:item.id, placeId:item.placeId, endsAt:ends(item)}));
    const finished = recentPlaces().filter(item => item.endsAt <= now && item.endsAt >= now - 6 * 60 * minute);
    try { sessionStorage.setItem(recentKey, JSON.stringify([...finished, ...confirmed])); } catch { /* storage is optional */ }
  }

  function action(label, type, id, primary = false) {
    const button = node('button', label, primary ? 'meet-primary' : 'text-button');
    button.type = 'button';
    button.dataset.action = type;
    button.dataset.id = id;
    button.disabled = writing;
    return button;
  }

  function onward(placeId, endsAt) {
    const actions = node('div', undefined, 'meet-card-actions');
    for (const [goal, label] of [['nightlife','한 곳 더 가기'], ['lodging','숙소 찾기']]) {
      const button = action(label, goal, placeId);
      button.dataset.endsAt = String(endsAt);
      actions.append(button);
    }
    return actions;
  }

  function placeNotes(place) {
    const text = [place.kind, place.note].filter(Boolean);
    if (place.kind !== '역 일대' && !place.hours && !place.note) text.push('방문 전 운영시간을 확인하세요.');
    const note = node('span', text.join(' · '));
    if (place.url?.startsWith('https://')) {
      note.append(' · ');
      const link = node('a', place.source || '장소 안내');
      link.href = place.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      note.append(link);
    }
    return note;
  }

  function showPlaceNote() {
    const place = places.get(el('meet-place').value);
    if (place) el('meet-place-note').replaceChildren(placeNotes(place));
  }

  function buildCard(item, route, now) {
    const place = places.get(item.placeId);
    const card = node('article', undefined, 'meet-card');
    card.dataset.meetId = item.id;
    const head = node('div', undefined, 'meet-card-head');
    head.append(node('h4', item.title), node('span', item.mine === 'host' ? '내가 연 모임' : item.mine === 'joined' ? '합류한 모임' : item.count >= item.capacity ? '정원 마감' : (item.capacity-item.count) + '명 더'));
    const placeLine = node('p');
    if (place) {
      const link = node('a', place.name);
      link.href = 'https://map.kakao.com/link/map/' + encodeURIComponent(place.name) + ',' + place.coord[1] + ',' + place.coord[0];
      link.target = '_blank'; link.rel = 'noopener noreferrer';
      placeLine.append(link);
    }
    card.append(head, placeLine, node('p', stamp(item.startsAt) + ' 시작 · ' + item.duration + '분 · ' + item.count + '/' + item.capacity + '명'));
    if (place?.note && place.kind !== '역 일대') {
      const note = node('p');
      note.append(placeNotes(place));
      card.append(note);
    }
    if (route?.mode === 'walk') {
      card.append(node('p', route.from.name + '에서 모임까지 바로 걷기', 'meet-itinerary'),
        node('p', '직선 ' + Math.round(route.distanceMeters) + 'm · 도보 약 ' + route.walkMinutes + '분 · ' + arrivalTime(route.arriveAt) + ' 도착 예상'));
    } else if (route) {
      card.append(node('p', route.route + ' ' + time(route.boardAt) + ' ' + route.from.name + ' 승차 · ' + route.to.name + ' 하차', 'meet-itinerary'),
        node('p', '하차 후 직선 ' + Math.round(route.distanceMeters) + 'm · 도보 약 ' + route.walkMinutes + '분 · ' + arrivalTime(route.arriveAt) + ' 도착 예상'));
    } else if (!item.mine) {
      const closed = place && engine.venueStatus(place.id, item.startsAt, item.duration) === 'closed';
      card.append(node('p', closed ? '활동 시간이 공개된 운영시간을 벗어나요.' : '선택한 출발지와 시각에서 시작 전에 도착할 경로를 찾지 못했어요.'));
    }
    const actions = node('div', undefined, 'meet-card-actions');
    if (item.mine) {
      card.append(onward(item.placeId, ends(item)));
      const host = item.mine === 'host';
      actions.append(action(host ? '모임 취소' : '합류 취소', host ? 'cancel' : 'leave', item.id));
      if (item.startsAt <= now) card.append(node('p', time(ends(item)) + ' 종료 예정'));
    } else if (route && item.count < item.capacity && item.startsAt > now) {
      const join = action(mode === 'demo' ? '연습으로 합류' : '나도 합류할게요', 'join', item.id, true);
      join.disabled = !authenticated() || writing;
      actions.append(join);
    }
    if (actions.childElementCount) card.append(actions);
    return card;
  }

  function render() {
    const focused = document.activeElement?.closest('#meetups button[data-action]');
    const focusAction = focused && {...focused.dataset};
    const now = clock();
    const departAt = mode === 'demo' ? departTime() : Math.max(departTime(), now);
    const available = [];
    const mine = [];
    for (const item of [...rows()].sort((a,b) => a.startsAt - b.startsAt)) {
      if (ends(item) <= now || (!item.mine && item.startsAt <= now)) continue;
      let route;
      if (Number.isFinite(departAt) && departAt <= item.startsAt) {
        const request = {originId:el('meet-origin').value, placeId:item.placeId, departAt, startsAt:item.startsAt, duration:item.duration, referenceDay:'20261121'};
        const walk = engine.findWalk(request);
        const bus = engine.findRoutes(request)[0];
        route = walk && (!bus || walk.arriveAt <= bus.arriveAt) ? walk : bus;
      }
      if (item.mine) mine.push(buildCard(item, route, now));
      else if ((route && item.count < item.capacity) || el('meet-all').checked) available.push(buildCard(item, route, now));
    }
    const empty = mode === 'live' && !sharedReady ? '' : el('meet-all').checked ? '현재 모집 중인 모임이 없어요.' : '시작 전에 도착할 수 있는 모집이 없어요. 출발 시각을 바꾸거나 모임을 열어 보세요.';
    el('meet-list').replaceChildren(...(available.length ? available : [node('p', empty, 'meet-empty')]));
    el('meet-own-list').replaceChildren(...mine);
    el('meet-own').hidden = !mine.length;
    const last = mode === 'live' && sharedReady && signedIn
      ? recentPlaces().filter(item => item.endsAt <= now && item.endsAt >= now - 6 * 60 * minute).sort((a,b) => b.endsAt - a.endsAt)[0]
      : null;
    el('meet-recent').hidden = !last;
    if (last) el('meet-recent').replaceChildren(node('p', '이 탭에서 최근 끝난 모임 · ' + places.get(last.placeId).name + ' · ' + time(last.endsAt)), onward(last.placeId,last.endsAt));
    el('meet-create').hidden = !authenticated();
    el('meet-signin').hidden = mode !== 'live' || !sharedReady || signedIn;
    el('meet-submit').disabled = writing;
    for (const button of [el('meet-live'), el('meet-demo'), el('meet-refresh')]) button.disabled = writing;
    if (focusAction && !writing) {
      const replacement = Array.from(panel.querySelectorAll('button[data-action]')).find(button =>
        button.dataset.id === focusAction.id && button.dataset.action === focusAction.action && !button.disabled);
      replacement?.focus({preventScroll:true});
    }
  }

  async function api(path = '', payload) {
    if (location.protocol === 'file:') throw new Error('실제 모집은 공유 서버에서 열 수 있어요. 이 파일에서는 연습 모임을 이용하세요.');
    const init = {headers:{'Accept':'application/json'}, cache:'no-store', credentials:'same-origin'};
    if (payload !== undefined) {
      init.method = 'POST'; init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(payload);
    }
    let response;
    try {
      response = await fetch('/api/meetups' + path, {...init, signal:AbortSignal.timeout(12000)});
    } catch {
      throw new Error('공유 서버의 응답을 받지 못했어요. 목록을 새로고침해서 현재 상태를 확인해 주세요.');
    }
    if (!response.headers.get('Content-Type')?.includes('application/json')) throw new Error('공유 서버에 연결할 수 없어요. 목록을 다시 불러오거나 연습 모임을 이용하세요.');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '모임 정보를 불러오지 못했어요.');
    return data;
  }

  async function refresh(message = '', quiet = false) {
    const version = ++refreshVersion;
    if (mode !== 'live') return;
    if (!quiet) status('실제 모집을 불러오고 있어요…');
    try {
      const data = await api();
      if (version !== refreshVersion || mode !== 'live') return;
      if (!Array.isArray(data.meetups)) throw new Error('공유 모임 목록을 읽을 수 없어요.');
      shared = data.meetups;
      sharedReady = true;
      signedIn = data.signedIn === true;
      if (signedIn) rememberPlaces();
      else {
        try { sessionStorage.removeItem(recentKey); } catch { /* storage is optional */ }
      }
      if (!quiet) status(message || (signedIn ? '실제 모집 목록을 갱신했어요.' : '목록을 둘러보거나 로그인해서 모임을 열고 참여하세요.'));
    } catch (error) {
      if (version !== refreshVersion || mode !== 'live') return;
      sharedReady = false; signedIn = false; shared = [];
      status([message, error.message].filter(Boolean).join(' '));
    }
    render();
  }

  function switchMode(next) {
    mode = next;
    refreshVersion++;
    const demo = mode === 'demo';
    const start = demo ? practiceStart : Date.now();
    sharedReady = false;
    signedIn = false;
    shared = [];
    el('after-meeting').hidden = true;
    el('meet-demo').setAttribute('aria-pressed', String(demo));
    el('meet-live').setAttribute('aria-pressed', String(!demo));
    el('meet-refresh').hidden = demo;
    el('meet-mode-note').textContent = demo
      ? '연습용 참가자와 11월 21일 운행 기록으로 체험합니다. 새로고침하면 연습 기록이 초기화됩니다.'
      : '다른 이용자와 모집 인원과 남은 자리를 공유합니다. 도착 시각은 과거 운행 패턴을 적용한 예상치입니다.';
    el('meet-depart').value = kstValue(start);
    el('meet-model-note').textContent = demo
      ? '도착 예상은 2026년 11월 21일 토요일 운행 기록을 기준으로 계산합니다.'
      : '예정 출발 일시를 바꿔 다른 날도 찾아보세요. 과거 시각을 고르면 현재 시각부터 11월 21일 토요일의 운행 패턴으로 계산합니다.';
    el('meet-create').open = false;
    el('meet-form').reset();
    showPlaceNote();
    el('meet-start').value = kstValue(start + 90 * minute);
    el('meet-create-summary').textContent = el('meet-submit').textContent = demo ? '연습 모임 만들기' : '실제 모임 만들기';
    createAttempt = null;
    status('');
    render();
    if (!demo) refresh();
  }

  async function mutate(operation, id, payload) {
    if (writing || !authenticated()) return;
    writing = true;
    render();
    try {
      if (mode === 'demo') {
        const item = practice.find(item => item.id === id);
        if (operation === 'create') practice.push({...payload, id:makeId(), count:1, mine:'host'});
        else if (operation === 'join' && item && !item.mine && item.count < item.capacity && item.startsAt > clock()) { item.count++; item.mine = 'joined'; }
        else if (operation === 'leave' && item?.mine === 'joined') { item.count--; item.mine = null; }
        else if (operation === 'cancel' && item?.mine === 'host') practice.splice(practice.indexOf(item), 1);
        else throw new Error('지금은 이 모임을 변경할 수 없어요.');
      } else {
        await api(operation === 'create' ? '' : '/' + encodeURIComponent(id) + '/' + operation, payload || {});
      }
      if (operation === 'create') {
        el('meet-create').open = false;
        el('meet-title').value = '';
        createAttempt = null;
      }
      const message = {create:'모임을 만들었어요.',join:'합류했어요.',leave:'합류를 취소했어요.',cancel:'모임을 취소했어요.'}[operation];
      if (mode === 'live') await refresh(message); else status('연습 모임 · ' + message);
    } catch (error) {
      if (mode === 'live') await refresh(error.message); else status(error.message);
    } finally { writing = false; render(); }
  }

  for (const origin of engine.origins) el('meet-origin').add(new Option(origin.label, origin.id));
  el('meet-origin').value = '신사';
  for (const place of places.values()) el('meet-place').add(new Option(place.name, place.id));
  el('meet-place').value = 'hongdae-station';
  for (const [id,title] of [['dartflex-hongdae','홍대에서 다트 한 판'], ['cream-lp','LP 신청곡 한 곡씩'], ['myeongdong-winter-photo','명동 야경 사진 서로 찍어주기']]) {
    if (!places.has(id)) continue;
    const button = node('button',title,'text-button');
    button.type = 'button';
    button.addEventListener('click', () => {
      el('meet-title').value = title;
      el('meet-place').value = id;
      showPlaceNote();
      el('meet-start').focus();
    });
    el('meet-presets').append(button);
  }
  el('meet-place').addEventListener('change', showPlaceNote);
  el('meet-demo').addEventListener('click', () => { if (mode !== 'demo') switchMode('demo'); });
  el('meet-live').addEventListener('click', () => { if (mode !== 'live') switchMode('live'); });
  el('meet-refresh').addEventListener('click', () => refresh());
  for (const id of ['meet-origin','meet-depart','meet-all']) el(id).addEventListener('change', render);
  el('meet-form').addEventListener('submit', event => {
    event.preventDefault();
    const payload = {title:el('meet-title').value.trim(), placeId:el('meet-place').value, startsAt:readKst(el('meet-start').value), duration:Number(el('meet-duration').value), capacity:Number(el('meet-capacity').value)};
    if (payload.title.length < 2) { status('활동 이름은 두 글자 이상 적어 주세요.'); el('meet-title').focus(); return; }
    const now = clock();
    if (!Number.isFinite(payload.startsAt) || payload.startsAt <= now || payload.startsAt > now + 7 * day) { status('시작 일시는 지금부터 7일 이내의 미래 시간으로 골라 주세요.'); el('meet-start').focus(); return; }
    if (engine.venueStatus(payload.placeId, payload.startsAt, payload.duration) === 'closed') { status('이 모임 시간은 장소의 정규 영업시간을 벗어나요. 시작 시각이나 장소를 바꿔 주세요.'); el('meet-start').focus(); return; }
    const signature = JSON.stringify(payload);
    if (!createAttempt || createAttempt.signature !== signature) createAttempt = {signature, requestId:makeId()};
    mutate('create', null, {...payload, requestId:createAttempt.requestId});
  });
  panel.addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const {action: type, id, endsAt} = button.dataset;
    if (type === 'lodging' || type === 'nightlife') {
      document.dispatchEvent(new CustomEvent('night:after-meetup', {detail:{goal:type,placeId:id,endsAt:Number(endsAt)}}));
    } else if (type !== 'cancel' || mode === 'demo' || confirm('다른 참가자에게도 이 모임이 닫힙니다. 모임을 취소할까요?')) mutate(type, id);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && mode === 'live' && !writing) refresh('', true);
  });
  setInterval(() => {
    if (document.visibilityState === 'visible' && mode === 'live' && sharedReady && !writing) refresh('', true);
  }, 30000);
  switchMode('demo');
})();

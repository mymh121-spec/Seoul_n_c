(() => {
  const format = value => {
    const rounded = Math.round(value);
    const minutes = rounded % 1440;
    const days = Math.floor(rounded / 1440);
    const prefix = days === 0 ? '' : days === 1 ? '다음 날 ' : days + '일 뒤 ';
    return prefix + String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
  };
  const coord = stop => [stop.lon, stop.lat];
  const meters = (a, b) => Math.hypot((a[0] - b[0]) * 88300, (a[1] - b[1]) * 111100);
  const walk = (a, b) => Math.ceil(meters(a, b) * 1.25 / 70);
  const stop = (route, seq) => route.stops.find(entry => entry.seq === seq);

  function planningDay(observations, day, minute) {
    const offset = Math.floor(minute / 1440);
    if (offset === 0) return observations[day];
    const date = new Date(Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6) + offset));
    return observations[date.toISOString().slice(0, 10).replaceAll('-', '')];
  }

  function leg(route, name, observations, day, fromSeq, toSeq, departure, pickup, nightEndHour) {
    const stops = route.stops.filter(entry => entry.seq >= fromSeq && entry.seq <= toSeq);
    const from = stops[0], to = stops.at(-1);
    const ready = departure + walk(pickup, coord(from));
    const firstHour = Math.floor(ready / 60);
    let board = null;
    let recorded = 0;
    for (let hour = firstHour; hour < nightEndHour && board === null; hour++) {
      const snapshot = planningDay(observations, day, hour * 60)?.[name];
      if (!snapshot) {
        const reason = hour >= 24 ? '다음 날 운행 기록 미수록' : '선택한 날짜 운행 기록 미수록';
        return {from, to, board, arrive:null, reason};
      }
      const counts = snapshot.counts?.[fromSeq];
      if (!counts) return {from, to, board, arrive:null, reason:'승차 정류소 운행 횟수 자료 미수록'};
      recorded = counts[hour % 24] ?? 0;
      for (let bus = 0; bus < recorded; bus++) {
        const candidate = hour * 60 + (bus + 0.5) * 60 / recorded;
        if (candidate >= ready) {
          board = candidate;
          break;
        }
      }
    }

    if (board === null) return {from, to, board, arrive:null, reason:'이 밤의 운행 기록에 이후 승차 추정 편 없음'};

    let arrive = board;
    for (let i = 1; i < stops.length; i++) {
      const snapshot = planningDay(observations, day, arrive)?.[name];
      if (!snapshot) return {from, to, board, recorded, arrive:null, reason:'이동 중 날짜의 운행 기록 미수록'};
      const segment = snapshot.segments?.[stops[i - 1].seq]?.[stops[i].seq];
      const seconds = segment?.[1][Math.floor(arrive / 60) % 24] || segment?.[0];
      if (!seconds) return {from, to, board, recorded, arrive:null, reason:'구간 운행시간 자료 부족'};
      arrive += seconds / 60;
    }
    return {from, to, board, recorded, arrive, reason:''};
  }

  function plan(data, observations, key, day, time, stay, goal = 'lodging') {
    const scenario = data.scenarios[key];
    const route = data.routes[scenario.route];
    const [hours, minutes] = time.split(':').map(Number);
    const departure = hours * 60 + minutes;
    // Noon separates consecutive nights. All legs share the night the user selected.
    const nightEndHour = hours < 12 ? 12 : 36;
    const ride = (from, to, start, pickup) => leg(route, scenario.route, observations, day, from, to, start, pickup, nightEndHour);
    const intermediate = ride(scenario.start, scenario.mid, departure, scenario.originCoord);
    const walkTime = walk(coord(intermediate.to), scenario.viaCoord);
    const nightlife = {
      leg: intermediate,
      walkTime,
      arrival: intermediate.arrive === null ? null : intermediate.arrive + walkTime,
    };
    if (goal === 'nightlife') return {scenario, route, nightlife, modes: []};
    const leave = nightlife.arrival === null ? null : nightlife.arrival + stay;
    const modes = [false, true].map(detour => {
      const from = detour ? scenario.returnFrom || scenario.mid : scenario.start;
      const finish = detour && scenario.returnTo ? scenario.returnTo : scenario.finish;
      const near = detour && scenario.returnTo ? finish : scenario.near;
      const start = detour ? leave : departure;
      const pickup = detour ? scenario.viaCoord : scenario.originCoord;
      const options = scenario.hotels.map(hotel => {
        const to = [near, finish].reduce((closest, seq) =>
          meters(hotel.coord, coord(stop(route, seq))) < meters(hotel.coord, coord(stop(route, closest))) ? seq : closest);
        const finalLeg = start === null ? {from:stop(route, from), to:stop(route, to), board:null, arrive:null, reason:'첫 이동 구간 · ' + intermediate.reason} : ride(from, to, start, pickup);
        const walkTime = walk(coord(finalLeg.to), hotel.coord);
        const arrival = finalLeg.arrive === null ? null : finalLeg.arrive + walkTime;
        return {hotel, finalLeg, arrival, walkTime, reason:finalLeg.reason};
      });
      return {detour, options, reachable:options.filter(item => item.arrival !== null).length, firstLeg:detour ? intermediate : null, leave};
    });
    return {scenario, route, nightlife, modes};
  }

  globalThis.NIGHT_PLANNER = {plan, format};
})();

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

  function clockMinute(time) {
    const [hour, minute] = time.split(':').map(Number);
    return hour * 60 + minute;
  }

  function visitStatus(hours, day, arrival, duration = 0) {
    if (!hours || arrival === null) return 'unknown';
    const weekday = new Date(Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6))).getUTCDay();
    const end = arrival + Math.max(duration, 1);
    const openingWindows = [];
    const unknownWindows = [];
    // A previous evening's opening hours may extend past midnight.
    for (let offset = Math.floor(arrival / 1440) - 1; offset <= Math.floor((end - 1) / 1440); offset++) {
      const midnight = offset * 1440;
      const schedule = hours[(weekday + offset + 7) % 7];
      if (!Array.isArray(schedule)) {
        unknownWindows.push([midnight, midnight + 2 * 1440]);
        continue;
      }
      for (const [startTime, endTime] of schedule) {
        const start = clockMinute(startTime);
        const close = clockMinute(endTime);
        openingWindows.push([midnight + start, midnight + close + (close < start ? 1440 : 0)]);
      }
    }

    let status = 'open';
    for (let minute = arrival; minute < end; minute++) {
      if (openingWindows.some(([open, close]) => open <= minute && minute < close)) continue;
      if (!unknownWindows.some(([start, limit]) => start <= minute && minute < limit)) return 'closed';
      status = 'unknown';
    }
    return status;
  }

  function planningDay(observations, day, minute) {
    const offset = Math.floor(minute / 1440);
    if (offset === 0) return observations[day];
    const date = new Date(Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6) + offset));
    return observations[date.toISOString().slice(0, 10).replaceAll('-', '')];
  }

  function leg(route, name, observations, day, fromSeq, toSeq, ready, nightEndHour) {
    const stops = route.stops.filter(entry => entry.seq >= fromSeq && entry.seq <= toSeq);
    const from = stops[0], to = stops.at(-1);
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

  function prepare(data, observations, key, day, time) {
    const scenario = data.scenarios[key];
    const route = data.routes[scenario.route];
    const departure = clockMinute(time);
    // Noon separates consecutive nights. All legs share the night the user selected.
    const nightEndHour = departure < 12 * 60 ? 12 : 36;
    const rides = new Map();
    function ride(from, to, start, pickup) {
      const ready = start + walk(pickup, coord(stop(route, from)));
      const id = `${from}/${to}/${ready}`;
      if (!rides.has(id)) rides.set(id, leg(route, scenario.route, observations, day, from, to, ready, nightEndHour));
      return rides.get(id);
    }
    const intermediate = scenario.lodgingOnly ? null : ride(scenario.start, scenario.mid, departure, scenario.originCoord);
    return (stay, goal = 'lodging', venue = null) =>
      planDestination(scenario, route, departure, day, ride, intermediate, stay, goal, venue);
  }

  function planDestination(scenario, route, departure, day, ride, intermediate, stay, goal, venue) {
    const destination = venue?.coord ?? scenario.viaCoord;
    let nightlife = null;
    if (intermediate) {
      const walkTime = walk(coord(intermediate.to), destination);
      let arrival = intermediate.arrive === null ? null : intermediate.arrive + walkTime;
      if (venue && arrival !== null) arrival = Math.ceil(arrival);
      nightlife = {leg: intermediate, walkTime, arrival, hoursStatus: visitStatus(venue?.hours, day, arrival)};
    }
    if (goal === 'nightlife') return {scenario, route, nightlife, modes: []};
    const leave = nightlife?.arrival == null ? null : nightlife.arrival + stay;
    const choices = scenario.lodgingOnly ? [false] : [false, true];
    const modes = choices.map(detour => {
      const from = detour ? scenario.returnFrom || scenario.mid : scenario.start;
      const finish = detour && scenario.returnTo ? scenario.returnTo : scenario.finish;
      const near = detour && scenario.returnTo ? finish : scenario.near;
      const start = detour ? leave : departure;
      const pickup = detour ? destination : scenario.originCoord;
      const options = scenario.hotels.map(hotel => {
        const to = [near, finish].reduce((closest, seq) =>
          meters(hotel.coord, coord(stop(route, seq))) < meters(hotel.coord, coord(stop(route, closest))) ? seq : closest);
        const finalLeg = start === null ? {from:stop(route, from), to:stop(route, to), board:null, arrive:null, reason:'첫 이동 구간 · ' + intermediate.reason} : ride(from, to, start, pickup);
        const walkTime = walk(coord(finalLeg.to), hotel.coord);
        const arrival = finalLeg.arrive === null ? null : finalLeg.arrive + walkTime;
        return {hotel, finalLeg, arrival, walkTime, reason:finalLeg.reason};
      });
      const stayStatus = detour ? visitStatus(venue?.hours, day, nightlife.arrival, stay) : 'unknown';
      return {detour, options, reachable:options.filter(item => item.arrival !== null).length, firstLeg:detour ? intermediate : null, leave, stayStatus};
    });
    return {scenario, route, nightlife, modes};
  }

  function plan(data, observations, key, day, time, stay, goal, venue) {
    return prepare(data, observations, key, day, time)(stay, goal, venue);
  }

  globalThis.NIGHT_PLANNER = {plan, prepare, format, walk, leg, visitStatus};
})();

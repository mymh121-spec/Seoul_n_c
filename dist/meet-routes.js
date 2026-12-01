(() => {
  const data = globalThis.NIGHT_DATA;
  const observations = globalThis.NIGHT_OBSERVATIONS;
  const planner = globalThis.NIGHT_PLANNER;
  const {centers, radiusMeters} = globalThis.NIGHT_STOP_INDEX;
  const {distanceMeters} = globalThis.NIGHT_RADIUS;
  const places = new Map(globalThis.NIGHT_MEET_PLACES.map(place => [place.id, place]));
  const minuteMs = 60000;
  const dayMs = 1440 * minuteMs;
  const kstOffset = 9 * 60 * minuteMs;

  // A single route can have gaps between captured corridors or include the return
  // direction. Only compare stops within one already verified, contiguous run.
  const runs = [];
  for (const [scenarioKey, scenario] of Object.entries(data.scenarios)) {
    const ranges = [[scenario.start, Math.max(scenario.mid, scenario.near, scenario.finish)]];
    if (scenario.returnFrom) ranges.push([scenario.returnFrom, scenario.returnTo]);
    for (const [start, end] of ranges) {
      const stops = data.routes[scenario.route].stops.filter(stop => start <= stop.seq && stop.seq <= end);
      if (stops.length === end - start + 1) runs.push({scenarioKey, route: scenario.route, stops});
    }
  }

  const originVisits = new Map();
  for (const [id, center] of Object.entries(centers)) {
    const stops = new Set(center.stops.map(stop => stop.route + '/' + stop.seq));
    const boards = [];
    for (const run of runs) {
      for (const [index, from] of run.stops.entries()) {
        if (index < run.stops.length - 1 && stops.has(run.route + '/' + from.seq)) {
          boards.push({run, index, from, originWalkMinutes: planner.walk(center.coord, [from.lon, from.lat])});
        }
      }
    }
    if (boards.length) originVisits.set(id, boards);
  }
  const origins = Object.entries(centers)
    .filter(([id, center]) => originVisits.has(id)
      || [...places.values()].some(place => distanceMeters(center.coord, place.coord) <= radiusMeters))
    .map(([id, center]) => ({id, label: center.name}));
  const alternatives = new Map();

  function possibleRides(originId, place) {
    const cacheKey = originId + '/' + place.id;
    if (alternatives.has(cacheKey)) return alternatives.get(cacheKey);
    const pairs = new Map();
    for (const {run, index, from, originWalkMinutes} of originVisits.get(originId)) {
      for (const to of run.stops.slice(index + 1)) {
        const id = run.route + '/' + from.seq + '/' + to.seq;
        if (from.id === to.id || pairs.has(id)) continue;
        if (!/^\d{5}$/.test(to.id) || /가상|미정차|무정차|회차지점|통과지점|승차전용/.test(to.name)) continue;
        const stopCoord = [to.lon, to.lat];
        const distance = distanceMeters(stopCoord, place.coord);
        if (distance > radiusMeters) continue;
        pairs.set(id, {route: run.route, scenarioKey: run.scenarioKey, from, to,
          originWalkMinutes, walkMinutes: planner.walk(stopCoord, place.coord), distanceMeters: distance});
      }
    }
    const result = Array.from(pairs.values());
    alternatives.set(cacheKey, result);
    return result;
  }

  function kstMidnight(timestamp) {
    return Math.floor((timestamp + kstOffset) / dayMs) * dayMs - kstOffset;
  }

  function venueStatus(placeId, startsAt, duration = 1) {
    return globalThis.NIGHT_MEET_AVAILABILITY(places.get(placeId), startsAt, duration);
  }

  function sameNight(departAt, startsAt) {
    if (!Number.isFinite(departAt) || !Number.isFinite(startsAt) || startsAt <= departAt) return false;
    const midnight = kstMidnight(departAt);
    const limit = departAt - midnight < dayMs / 2 ? dayMs / 2 : dayMs * 1.5;
    return startsAt < midnight + limit;
  }

  function findWalk({originId, placeId, departAt, startsAt, duration = 1}) {
    const center = Object.hasOwn(centers, originId) ? centers[originId] : null;
    const place = places.get(placeId);
    if (!center || !place || !sameNight(departAt, startsAt) || venueStatus(placeId, startsAt, duration) === 'closed') return null;
    const distance = distanceMeters(center.coord, place.coord);
    if (distance > radiusMeters) return null;
    const walkMinutes = planner.walk(center.coord, place.coord);
    const arriveAt = departAt + walkMinutes * minuteMs;
    // Nearby meetups are for joining shortly after walking from the selected area.
    if (arriveAt > startsAt || startsAt - arriveAt > 90 * minuteMs) return null;
    return {mode: 'walk', route: '도보', from: {name: center.name, coord: center.coord}, to: place,
      walkMinutes, distanceMeters: distance, arriveAt};
  }

  function findRoutes({originId, placeId, departAt, startsAt, referenceDay = '20261121', duration = 1}) {
    const place = places.get(placeId);
    if (!place || !originVisits.has(originId) || !Object.hasOwn(observations, referenceDay)) return [];
    if (!sameNight(departAt, startsAt) || venueStatus(placeId, startsAt, duration) === 'closed') return [];
    const midnight = kstMidnight(departAt);
    const ready = (departAt - midnight) / minuteMs;
    const nightEndHour = ready < 12 * 60 ? 12 : 36;

    const best = new Map();
    for (const ride of possibleRides(originId, place)) {
      const bus = planner.leg(data.routes[ride.route], ride.route, observations, referenceDay,
        ride.from.seq, ride.to.seq, ready + ride.originWalkMinutes, nightEndHour);
      if (bus.arrive === null) continue;
      const boardAt = midnight + Math.round(bus.board * minuteMs);
      const arriveAt = midnight + Math.ceil((bus.arrive + ride.walkMinutes) * minuteMs);
      if (arriveAt > startsAt) continue;
      const prior = best.get(ride.route);
      const walking = ride.originWalkMinutes + ride.walkMinutes;
      if (!prior || arriveAt < prior.arriveAt ||
          (arriveAt === prior.arriveAt && walking < prior.originWalkMinutes + prior.walkMinutes)) {
        best.set(ride.route, {...ride, mode: 'bus', referenceDay, boardAt, arriveAt});
      }
    }
    return [...best.values()].sort((a, b) => a.arriveAt - b.arriveAt || a.walkMinutes - b.walkMinutes);
  }

  globalThis.NIGHT_MEETING_ROUTES = {origins, findRoutes, findWalk, venueStatus};
})();

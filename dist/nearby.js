(() => {
  function distanceMeters(a, b) {
    const radians = Math.PI / 180;
    const dLat = (b[1] - a[1]) * radians;
    const dLon = (b[0] - a[0]) * radians;
    const h = Math.sin(dLat / 2) ** 2
      + Math.cos(a[1] * radians) * Math.cos(b[1] * radians) * Math.sin(dLon / 2) ** 2;
    return 6371000 * 2 * Math.asin(Math.sqrt(h));
  }

  function uniqueStops(center) {
    const byArs = new Map();
    for (const stop of center.stops) {
      if (!byArs.has(stop.id)) byArs.set(stop.id, {stop, routes: new Set()});
      byArs.get(stop.id).routes.add(stop.route);
    }
    return [...byArs.values()];
  }

  // Prefer the least total walking distance among pairs on one bus in one direction.
  function directPairs(origin, destination) {
    if (origin === destination) return [];
    const best = new Map();
    for (const from of origin.stops) {
      for (const to of destination.stops) {
        if (from.route !== to.route || from.direction !== to.direction || from.id === to.id || from.seq >= to.seq) continue;
        const key = from.route + '/' + from.direction;
        const distance = from.distance + to.distance;
        const hops = to.seq - from.seq;
        const prior = best.get(key);
        if (!prior || distance < prior.distance || (distance === prior.distance &&
            (hops < prior.hops || (hops === prior.hops && from.seq < prior.from.seq)))) {
          best.set(key, {from, to, distance, hops});
        }
      }
    }
    return [...best.values()].sort((a, b) => a.distance - b.distance || a.hops - b.hops);
  }

  function nearbyLodgings(stop, lodgings, radiusMeters) {
    const coord = [stop.lon, stop.lat];
    return lodgings.map(hotel => ({hotel, distance: distanceMeters(coord, hotel.coord)}))
      .filter(item => item.distance <= radiusMeters)
      .sort((a, b) => a.distance - b.distance || a.hotel.name.localeCompare(b.hotel.name, 'ko'));
  }

  const lodgingKinds = Object.freeze({all:'전체 숙소', private:'호텔·모텔', guest:'게스트하우스·호스텔', unknown:'유형 미확인'});
  function kindOfLodging(hotel) {
    return ['private','guest'].includes(hotel.stayKind) ? hotel.stayKind : 'unknown';
  }
  function filterLodgings(matches, kind, commonSpaceOnly = false) {
    if (kind === 'all') return matches;
    return matches.filter(({hotel}) => {
      if (kindOfLodging(hotel) !== kind) return false;
      if (kind !== 'guest' || !commonSpaceOnly) return true;
      return typeof hotel.facilities === 'string' && hotel.facilities.trim().length > 0 &&
        typeof hotel.facilityUrl === 'string' && hotel.facilityUrl.startsWith('https://');
    });
  }

  globalThis.NIGHT_RADIUS = {distanceMeters, uniqueStops, directPairs, nearbyLodgings, lodgingKinds, kindOfLodging, filterLodgings};
})();

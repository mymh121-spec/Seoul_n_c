(() => {
  const scenarios = globalThis.NIGHT_DATA.scenarios;
  const places = [];
  // The same public coordinates and venue opening hours are used by the itinerary planner.
  for (const [id, key, areaKey] of [
    ['hongdae-station', 'west', '홍대입구'],
    ['gangnam-station', 'south', '강남'],
    ['myeongdong-station', 'guro-myeongdong', '명동'],
    ['itaewon-station', 'sinsa-itaewon', '이태원'],
    ['sillim-station', 'guro-digital-sillim', '신림'],
    ['konkuk-station', 'apgujeong-rodeo-konkuk', '건대입구'],
  ]) {
    const scenario = scenarios[key];
    places.push({id, name: scenario.viaPoint, coord: scenario.viaCoord, areaKey,
      kind: '역 일대', source: '서울시 지하철역 좌표정보',
      url: 'https://t-data.seoul.go.kr/dataprovide/trafficdataviewfile.do?data_id=36'});
  }
  for (const [group, areaKey] of [['west', '홍대입구'], ['south', '강남']]) {
    for (const venue of globalThis.NIGHT_VENUES[group]) places.push({...venue, areaKey});
  }
  const permitSource = 'https://data.seoul.go.kr/dataList/OA-18665/S/1/datasetView.do';
  // Coordinates of the two active Mapo permits, transformed from EPSG:5174 to WGS84.
  places.push({
    id: 'dartflex-hongdae', name: '다트플렉스 홍대점', kind: '다트', areaKey: '홍대입구',
    coord: [126.92163375, 37.55158633], address: '마포구 어울마당로 74',
    permitId: '3130000-101-2021-00377', coordSource: permitSource,
    source: '다트플렉스 홍대점', url: 'https://www.dartflex.co.kr/sub03/branch_info.html',
    note: '월~금 16시~다음 날 1시, 토요일 13시~다음 날 2시, 일요일 13시~다음 날 1시.',
    hours: {0: [['13:00', '01:00']], 1: [['16:00', '01:00']], 2: [['16:00', '01:00']],
      3: [['16:00', '01:00']], 4: [['16:00', '01:00']], 5: [['16:00', '01:00']], 6: [['13:00', '02:00']]},
  }, {
    id: 'cream-lp', name: '크림LP바', kind: 'LP바', areaKey: '홍대입구',
    coord: [126.92024203, 37.55318275], address: '마포구 홍익로5길 45 2층',
    permitId: '3130000-101-2019-01060', coordSource: permitSource, source: '매장 소개',
    url: 'https://www.daangn.com/kr/local-profile/크림lp바-wr7ggo8sdp25/',
    note: '매장에서 LP 신청곡을 받습니다. 현재 영업시간은 방문 전 매장에 확인하세요.',
  }, {
    id: 'myeongdong-winter-photo', name: '서울중앙우체국 앞 · 신세계스퀘어 사진', kind: '시즌 야경', areaKey: '명동',
    coord: [126.98216904, 37.56159873], address: '중구 소공로 70 서울중앙우체국 앞',
    coordSource: 'https://access.visitkorea.or.kr/ms/detail.do?cotId=3bee213a-0271-4c03-9202-647664bd6481',
    source: '신세계그룹 뉴스룸', url: 'https://www.shinsegaegroupnewsroom.com/2026-shinsegae-group-christmas-photo-spot-tour/',
    activeDates: {from: '2026-11-06', through: '2027-01-31'},
    hours: Object.fromEntries(Array.from({length: 7}, (_, day) => [day, [['17:00', '24:00']]])),
    note: '11월 6일부터 1월 31일까지 매일 17시~자정 상영. 집결 지점은 맞은편 서울중앙우체국 앞이며 거리 계산에는 건물 좌표를 씁니다.',
  });
  globalThis.NIGHT_MEET_PLACES = places;

  // The Worker uses this same function before accepting a new meetup.
  globalThis.NIGHT_MEET_AVAILABILITY = function availability(place, startsAt, duration = 1) {
    if (!place || !Number.isFinite(startsAt) || !Number.isFinite(duration) || duration <= 0 || duration > 1440) return 'unknown';
    const endAt = startsAt + duration * 60000;
    if (place.activeDates) {
      const first = Date.parse(place.activeDates.from + 'T00:00:00+09:00');
      const limit = Date.parse(place.activeDates.through + 'T00:00:00+09:00') + 86400000;
      if (startsAt < first || endAt > limit) return 'closed';
    }
    if (!place.hours) return 'unknown';
    const localDate = new Date(startsAt + 9 * 3600000);
    if (Number.isNaN(localDate.getTime())) return 'unknown';
    const day = localDate.toISOString().slice(0, 10).replaceAll('-', '');
    const minute = localDate.getUTCHours() * 60 + localDate.getUTCMinutes()
      + localDate.getUTCSeconds() / 60 + localDate.getUTCMilliseconds() / 60000;
    const firstMinute = Math.floor(minute);
    const occupiedMinutes = Math.ceil(minute + duration) - firstMinute;
    return globalThis.NIGHT_PLANNER.visitStatus(place.hours, day, firstMinute, occupiedMinutes);
  };
})();

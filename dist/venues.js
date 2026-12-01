// Weekly hours are grouped by the weekday on which the venue opens (Sunday = 0).
(() => {
  const venues = {
    west: [
      {
        id: 'feather', name: '깃털', kind: '위스키·칵테일 바',
        address: '마포구 동교로 212-2 2층', coord: [126.923950344259, 37.5591160501995],
        schedule: [
          {label: '일~목', days: [0, 1, 2, 3, 4], from: '18:00', to: '03:00'},
          {label: '금·토', days: [5, 6], from: '18:00', to: '05:00'},
        ],
        note: '휴무일은 매장에서 별도로 공지합니다.',
        source: '서울관광재단', url: 'https://korean.visitseoul.net/mapo-around/깃털/KOP034998',
      },
      {
        id: 'nb2', name: '클럽 NB2', kind: '힙합 댄스클럽',
        address: '마포구 와우산로 72', coord: [126.92303226784495, 37.55142111388116],
        schedule: [
          {label: '일~목', days: [0, 1, 2, 3, 4], from: '22:00', to: '06:00'},
          {label: '금·토', days: [5, 6], from: '21:30', to: '07:00'},
        ],
        source: '서울관광재단', url: 'https://korean.visitseoul.net/restaurants/클럽-NB-K/KOP011191',
      },
      {
        id: 'jebi', name: '제비다방', kind: '인디 공연 펍',
        address: '마포구 와우산로 24', coord: [126.923121576185, 37.5466267825636],
        schedule: [{label: '매일', days: [0, 1, 2, 3, 4, 5, 6], from: '11:30', to: '02:00'}],
        note: '공연 유무와 시작 시각은 당일 일정에 따릅니다.',
        source: '서울관광재단', url: 'https://korean.visitseoul.net/area/Jebidabang/KOPqqvqkm',
      },
    ],
    south: [
      {
        id: 'dublin', name: '더블린', kind: '아이리시 펍',
        address: '강남구 강남대로 442', coord: [127.0260565648, 37.5020611194],
        schedule: [
          {label: '월~목', days: [1, 2, 3, 4], from: '15:00', to: '01:00'},
          {label: '금', days: [5], from: '15:00', to: '02:00'},
          {label: '토', days: [6], from: '14:00', to: '02:00'},
          {label: '일', days: [0], from: '14:00', to: '24:00'},
        ],
        source: '서울관광재단', url: 'https://korean.visitseoul.net/restaurants/더블린/KOP004113',
      },
      {
        id: 'jangsaeng', name: '장생건강원', kind: '전통주 칵테일 바',
        address: '강남구 강남대로124길 23 1층', coord: [127.02452102, 37.50937739],
        schedule: [{label: '매일', days: [0, 1, 2, 3, 4, 5, 6], from: '19:00', to: '04:00'}],
        note: '2025년 2월에 공개된 운영시간입니다.',
        source: '한국관광공사', url: 'https://korean.visitkorea.or.kr/detail/rem_detail.do?cotid=bff7cf1b-2a7f-422c-baf6-0eb575582084',
      },
      {
        id: 'zoosindang', name: '주신당 강남', kind: '퓨전 칵테일 바',
        address: '강남구 강남대로96길 9 지하 1층', coord: [127.02773483, 37.49988051],
        schedule: [
          {label: '매일', days: [0, 1, 2, 3, 4, 5, 6], from: '11:00', to: '15:00'},
          {label: '매일', days: [0, 1, 2, 3, 4, 5, 6], from: '17:00', to: '02:00'},
        ],
        note: '15:00~17:00은 휴식 시간입니다.',
        source: '강남구 2026 한류관광 가이드북 48쪽', url: 'https://visitgangnam.net/images/guidebooks/2026-hallyu-guide-ko.pdf#page=25',
      },
    ],
  };
  for (const venue of Object.values(venues).flat()) {
    venue.hours = {};
    for (const {days, from, to} of venue.schedule) {
      for (const day of days) (venue.hours[day] ??= []).push([from, to]);
    }
  }
  globalThis.NIGHT_VENUES = venues;
})();

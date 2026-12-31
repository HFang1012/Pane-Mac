// Jot's typed times (times.js): node test/times.js
const T = require('../times.js');
let bad = 0;
const is = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) { bad++; console.log(`FAIL  ${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`); } };
const at = (h, m = 0) => new Date(2026, 5, 10, h, m).getTime();
const clock = (text, now = at(14), h24) => { const c = T.readClock(text, now, h24); return c && `${c.h}:${String(c.m).padStart(2, '0')}${c.day ? ` ${c.day}` : ''}`; };
for (const [t, w] of Object.entries({ '45': 45, '45m': 45, '90 min': 90, '1h': 60, '1.5h': 90, '1,5h': 90, '1h30': 90, '1h 30m': 90, '1:30': 90, '2 hours': 120, 'an hour': 60, 'in 20 min': 20, '1 hr 5 min': 65, '24h': 1440, '25h': null, '0': null, '': null, 'soon': null, '1:75': null })) is(`span ${t}`, T.readSpan(t), w);
for (const [t, w] of Object.entries({ '4:30': '16:30', '430': '16:30', '430p': '16:30', '4:30 am': '4:30', '4.30pm': '16:30', '5 p.m.': '17:00', '5pm': '17:00', '16:30': '16:30', '1630': '16:30', '04:30': '4:30', '9': '21:00', '12': '12:00', '12am': '0:00', '12pm': '12:00', 'noon': '12:00', 'midnight': '0:00', 'tomorrow 9am': '9:00 tomorrow', '9 tmr': '9:00 tomorrow', 'at 6': '18:00', '20 min': '14:20', '45': null, '4:75': null, '': null, 'hello': null, '4:3': null })) is(`clock ${t}`, clock(t), w);
is('3 in the evening', clock('3', at(20)), '15:00');
is('8 in the evening', clock('8', at(20, 30)), '8:00');
is('no AM or PM here', clock('4:30', at(14), true), '4:30');
is('later today', T.due({ h: 16, m: 0 }, at(14)) - at(14), 2 * 3600000);
is('gone by', T.due({ h: 13, m: 0 }, at(14)) - at(14), 23 * 3600000);
is('tomorrow', T.due({ h: 16, m: 0, day: 'tomorrow' }, at(14)) - at(14), 26 * 3600000);
is('nudges', [T.nudge(32, 5), T.nudge(35, 5), T.nudge(32, -5), T.nudge(30, -5), T.nudge(32, 1), T.nudge(32, -1)], [35, 40, 30, 25, 33, 31]);
console.log(bad ? `${bad} wrong` : 'ok    typed times');
process.exit(bad ? 1 : 0);

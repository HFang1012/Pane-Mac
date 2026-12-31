// Jot reads times the way you'd type them: "430p", "16:30", "noon", "tomorrow 9am", and lengths like "45",
// "1h 30m", "1.5h" or "1:30". No page needed here, so test/times.js can check it.
const Times = (() => {
  const DAY = 1440;
  // How long, in minutes, or null. A bare number is minutes.
  function readSpan(text) {
    const s = String(text).trim().toLowerCase().replace(/^in\s+/, '').replace(',', '.');
    let m, n = null;
    if ((m = /^(\d{1,4}(?:\.\d+)?)\s*(?:m|min|mins|minutes?)?$/.exec(s))) n = +m[1];
    else if ((m = /^(\d{1,2}):(\d{2})$/.exec(s)) && +m[2] < 60) n = +m[1] * 60 + +m[2];
    else if ((m = /^(\d{1,2}(?:\.\d+)?|\.\d+|an?)\s*(?:h|hr|hrs|hours?)(?:\s*(?:and\s*)?(\d{1,2})\s*(?:m|min|mins|minutes?)?)?$/.exec(s))) n = (/^a/.test(m[1]) ? 1 : +m[1]) * 60 + +(m[2] || 0);
    n = n == null ? null : Math.round(n);
    return n >= 1 && n <= DAY ? n : null;
  }
  const shortSpan = (n) => (n < 60 ? `${n}m` : n % 60 ? `${Math.floor(n / 60)}h ${n % 60}m` : `${n / 60}h`);

  // A time of day: { h, m, day: 'tomorrow' | 'today' | null }, or null. `h24`: this computer's clock has no AM and PM.
  // With neither AM nor PM typed, it's whichever comes next, but not the small hours: "4:30" is never 4:30 at night.
  function readClock(text, now, h24 = false) {
    let s = String(text).trim().toLowerCase().replace(/\./g, (d, i, all) => (/\d\.\d\d/.test(all.slice(i - 1, i + 3)) ? ':' : ''));
    let day = null;
    s = s.replace(/\b(tomorrow|tmrw?|tom|today)\b/, (w) => { day = w === 'today' ? 'today' : 'tomorrow'; return ' '; }).replace(/\bat\b/, ' ').replace(/\s+/g, ' ').trim();
    if (s === 'noon' || s === 'midday') return { h: 12, m: 0, day };
    if (s === 'midnight') return { h: 0, m: 0, day };
    const x = /^(\d{1,2})(?:[: ]?(\d{2}))?\s*(a|p|am|pm)?$/.exec(s);
    if (!x) {
      const n = /[a-z]/.test(s) ? readSpan(s) : null; // "20 min": that far from now
      if (!n || day) return null;
      const d = new Date(now + n * 60000);
      return { h: d.getHours(), m: d.getMinutes(), day };
    }
    const h = +x[1], m = +(x[2] || 0), half = x[3]?.[0];
    if (h > 23 || m > 59) return null;
    if (h > 12 || h === 0 || (h24 && !half)) return { h, m, day };
    if (half) return { h: (h % 12) + (half === 'p' ? 12 : 0), m, day };
    if (x[1].length === 2 && x[1][0] === '0') return { h, m, day }; // "04:30"
    const two = [h % 12, (h % 12) + 12].filter((a) => a >= 6).map((a) => ({ h: a, m, day }));
    return two.sort((a, b) => due(a, now) - due(b, now))[0];
  }
  // When that next is: today if it's still ahead, else tomorrow, or the day you said.
  function due({ h, m, day }, now) {
    const d = new Date(now);
    d.setHours(h, m, 0, 0);
    if (day === 'tomorrow' || d.getTime() <= now + 30000) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  // Up or down to the next round step: 4:32 goes to 4:35, then 4:40.
  const nudge = (n, by) => (Math.abs(by) === 1 ? n + by : by > 0 ? Math.floor(n / by + 1) * by : Math.ceil(n / -by - 1) * -by);
  return { readSpan, shortSpan, readClock, due, nudge };
})();
if (typeof module !== 'undefined') module.exports = Times;

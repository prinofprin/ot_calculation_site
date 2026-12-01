'use strict';

// The clock export contains local wall times and no IN/OUT direction.
function parseOtTimestamp(value) {
  const match = /^(?:(\d{1,2})\/(\d{1,2})\/(\d{4})|(\d{4})-(\d{2})-(\d{2}))[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(String(value).trim());
  if (!match) throw new Error('พบวันหรือเวลาลงงานที่อ่านไม่ได้ กรุณาตรวจสอบคอลัมน์วัน/เวลา');
  const [, usMonth, usDay, usYear, isoYear, isoMonth, isoDay, hourText, minuteText, secondText, meridiem] = match;
  const date = isoYear ? [isoYear, isoMonth, isoDay].join('-') : [usYear, usMonth.padStart(2, '0'), usDay.padStart(2, '0')].join('-');
  const parsed = new Date(date + 'T00:00:00Z');
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText || 0);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date ||
      (meridiem ? hour < 1 || hour > 12 : hour > 23) || minute > 59 || second > 59) {
    throw new Error('พบวันหรือเวลาลงงานที่ไม่ถูกต้อง กรุณาตรวจสอบคอลัมน์วัน/เวลา');
  }
  const hour24 = meridiem ? hour % 12 + (meridiem.toUpperCase() === 'PM' ? 12 : 0) : hour;
  return {date, time: hour24 * 3600 + minute * 60 + second};
}

function pairOtScans(sorted, notes) {
  const groups = [];
  for (const time of sorted) {
    const group = groups[groups.length - 1];
    if (group && time - group.start <= 60) group.end = time;
    else groups.push({start: time, end: time});
  }

  // Each cluster normally represents one tap. An interior cluster can also be
  // a quick OUT and re-entry between two shifts. Keep at most two paths per
  // open/closed state: two already prove that a pairing would be ambiguous.
  let paths = [[null], []];
  for (const [index, group] of groups.entries()) {
    const next = [[], []];
    for (const open of [0, 1]) {
      for (const previous of paths[open]) {
        if (next[1 - open].length < 2) next[1 - open].push({previous, reentry: false});
        if (open && index < groups.length - 1 && group.end > group.start && next[1].length < 2) {
          next[1].push({previous, reentry: true});
        }
      }
    }
    paths = next;
  }
  // Recover a dangling final tap only when ordinary pairing found no solution.
  if (!paths[0].length && groups.length >= 3 && groups.length % 2 === 1) {
    const checkout = groups[groups.length - 2].start;
    const lastTap = groups[groups.length - 1].end;
    const minute = time => Math.floor(time / 60);
    if (minute(lastTap) - minute(checkout) <= 2) {
      const clock = time => [Math.floor(time / 3600), minute(time) % 60]
        .map(part => String(part).padStart(2, '0')).join(':');
      notes.push(`สแกนออกซ้ำท้ายวัน ${clock(lastTap)} ใช้เวลาออกครั้งแรก ${clock(checkout)}`);
      return groups.slice(0, -1).map(group => group.start);
    }
  }
  if (paths[0].length !== 1) {
    notes.push(paths[0].length ? 'จับคู่สแกนได้หลายแบบ รอตรวจสอบเวลาเข้า–ออก' : 'สแกนเข้า–ออกไม่ครบคู่ รอตรวจสอบเวลาของวันนี้');
    return null;
  }

  const kept = [];
  let path = paths[0][0];
  let reentries = 0;
  for (let i = groups.length - 1; i >= 0; i--) {
    if (path.reentry) {
      kept.push(groups[i].end);
      reentries++;
    }
    kept.push(groups[i].start);
    path = path.previous;
  }
  if (sorted.length > kept.length) notes.push(`รวมสแกนซ้ำภายใน 60 วินาที ตัดออก ${sorted.length - kept.length} ครั้ง`);
  if (reentries) notes.push('คงสแกนออกและเข้าใหม่ที่ห่างกันไม่เกิน 60 วินาที เพราะมีคู่สแกนรองรับทั้งสองรอบ');
  return kept.reverse();
}

function otDayResult(employee, date, raw, holiday, countHolidayLate) {
  const notes = [];
  raw.sort((a, b) => a - b);
  // Keep distinct taps for pairing, then discard seconds for all report arithmetic.
  const minuteStart = value => value - value % 60;
  const times = pairOtScans(raw, notes)?.map(minuteStart);
  const first = times ? times[0] : null;
  const late = first !== null && employee.known && (!holiday || countHolidayLate) ? first >= employee.threshold : null;
  const otPending = !times || (!employee.known && !holiday);
  if (!employee.known) {
    notes.push(holiday ? 'ไม่พบรหัสในข้อมูลพนักงาน ใช้เกณฑ์ OT วันหยุดสำหรับทุกคน' : 'ไม่พบรหัสในข้อมูลพนักงาน รอระบุที่พักและสถานที่ทำงาน');
  }
  const pairs = [];
  let ot = 0;
  if (times) {
    const cutoff = 17 * 3600 + 30 * 60;
    for (let index = 0; index < times.length; index += 2) {
      const start = times[index];
      const end = times[index + 1];
      let lunch = 0;
      let credited = 0;
      if (holiday) {
        lunch = Math.max(0, Math.min(end, 13 * 3600) - Math.max(start, 12 * 3600));
        credited = end - start - lunch;
      } else if (employee.known) {
        if (employee.office) credited = Math.max(0, end - Math.max(start, cutoff));
        else if (start >= cutoff) credited = end - start;
      }
      pairs.push({start, end, ot: credited, lunch});
      ot += credited;
    }
  }
  return {date, holiday, raw: raw.map(minuteStart), pairs, first, late, ot, otPending, notes, review: !times || !employee.known};
}

function calculateOtReport({logs, employees, holidays, period, countHolidayLate = false}) {
  const totals = () => ({normalOt: 0, holidayOt: 0, lateDays: 0, reviewDays: 0, absentDays: 0, halfDays: 0});
  const groups = new Map();
  function addEmployee(id, name, config) {
    const employee = {id, name, known: Boolean(config), inside: config?.is_live_at_work ?? null,
      office: config?.is_work_in_office ?? null, threshold: config ? (8 * 60 + (config.is_live_at_work ? 36 : 41)) * 60 : null,
      days: [], totals: totals()};
    const group = {employee, byDate: new Map()};
    groups.set(id, group);
    return group;
  }
  for (const employee of employees) addEmployee(String(employee.emp_number), employee.sur_name || '', employee);
  const selectedHolidays = new Set([...holidays].filter(date => date >= period.start && date <= period.end));
  let matched = false;
  for (const item of logs) {
    if (item.day && (item.day < period.start || item.day > period.end)) continue;
    const row = item.row || item;
    const {date, time} = parseOtTimestamp(row[3]);
    if (date < period.start || date > period.end) continue;
    matched = true;
    const code = String(row[2] || row[1] || '').trim();
    if (!code) throw new Error('พบบันทึกเวลาที่ไม่มีชื่อและรหัสพนักงาน');
    const id = /^\d+$/.test(code) ? code.replace(/^0+(?=\d)/, '') : code;
    const name = String(row[1] || '').trim();
    const group = groups.get(id) || addEmployee(id, name === code ? '' : name, null);
    if (!group.byDate.has(date)) group.byDate.set(date, []);
    group.byDate.get(date).push(time);
  }
  if (!matched) throw new Error('ไม่พบรายการลงเวลาในรอบที่เลือก');

  const result = {period, holidays: [...selectedHolidays].sort(), countHolidayLate, employees: [], totals: totals()};
  const workDates = [];
  const today = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Bangkok'}).format(new Date());
  for (const cursor = new Date(period.start + 'T00:00:00Z'); ; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const date = cursor.toISOString().slice(0, 10);
    if (date > period.end || date > today) break;
    if (!selectedHolidays.has(date)) workDates.push(date);
  }
  for (const {employee, byDate} of groups.values()) {
    for (const date of [...byDate.keys()].sort()) {
      const day = otDayResult(employee, date, byDate.get(date), selectedHolidays.has(date), countHolidayLate);
      employee.days.push(day);
      employee.totals[day.holiday ? 'holidayOt' : 'normalOt'] += day.ot;
      if (day.late) employee.totals.lateDays++;
      if (day.review) employee.totals.reviewDays++;
    }
    employee.absentDates = byDate.size ? workDates.filter(date => !byDate.has(date)) : [];
    employee.totals.absentDays = employee.absentDates.length;
    for (const day of employee.days) {
      if (day.holiday) continue;
      const firstScan = day.raw[0];
      const lastScan = day.raw[day.raw.length - 1];
      if (firstScan < 12 * 3600 && lastScan <= 13 * 3600) {
        day.halfReason = 'มีสแกนก่อน 12:00 และไม่มีสแกนหลัง 13:00';
      } else if (firstScan > 12 * 3600) {
        day.halfReason = 'สแกนครั้งแรกหลัง 12:00';
      }
      if (day.halfReason) employee.totals.halfDays++;
    }
    result.employees.push(employee);
    for (const key of Object.keys(result.totals)) result.totals[key] += employee.totals[key];
  }
  result.employees.sort((a, b) => a.id.localeCompare(b.id, 'en', {numeric: true}));
  return result;
}

if (typeof module !== 'undefined') module.exports = {calculateOtReport, parseOtTimestamp};

'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {calculateOtReport, parseOtTimestamp} = require('../dist/ot-calculation.js');

const period = {start: '2026-10-16', end: '2026-11-15'};
const employees = [
  {emp_number: 1, sur_name: 'Test A', is_live_at_work: false, is_work_in_office: true},
  {emp_number: 2, sur_name: 'Test B', is_live_at_work: true, is_work_in_office: false},
  {emp_number: 4, sur_name: '', is_live_at_work: true, is_work_in_office: false}
];

function scans(id, date, ...times) {
  return times.map(time => ['OUR COMPANY', id, id, date + ' ' + time]);
}

function report(logs, holidays = [], options = {}) {
  return calculateOtReport({logs, holidays, period, employees, ...options});
}

test('inclusive late thresholds use the first daily entry, count each working day once', () => {
  const result = report([
    ...scans('1', '2026-10-16', '08:40:59', '17:30'),
    ...scans('1', '2026-10-17', '08:41', '12:00', '13:00', '17:30'),
    ...scans('2', '2026-10-16', '08:35:59', '17:30'),
    ...scans('2', '2026-10-17', '08:36', '17:30')
  ]);
  assert.deepEqual(result.employees.map(emp => emp.totals.lateDays), [1, 1, 0]);
  assert.deepEqual(result.employees[0].days.map(day => day.late), [false, true]);
  assert.equal(result.totals.lateDays, 2);
});

test('normal office counts only attended portions of the shift after 17:30', () => {
  const r = report([
    ...scans('1', '2026-10-16', '19:30', '09:00'),
    ...scans('1', '2026-10-17', '08:00', '17:30', '19:00', '22:00'),
    ...scans('1', '2026-10-18', '07:59', '16:55')
  ]);
  assert.deepEqual(r.employees[0].days.map(day => day.ot), [7200, 10800, 0]);
});

test('factory uses an entry at/after 17:30, including a standalone evening pair', () => {
  const r = report([
    ...scans('2', '2026-10-16', '08:00', '19:30'),
    ...scans('2', '2026-10-17', '08:00', '17:30', '19:00', '22:00'),
    ...scans('2', '2026-10-18', '17:29:59', '20:00'),
    ...scans('2', '2026-10-19', '17:30', '19:30')
  ]);
  assert.deepEqual(r.employees[1].days.map(day => day.ot), [0, 10800, 0, 7200]);
});

test('holiday credits only attended time outside lunch for all employees', () => {
  const date = '2026-10-19';
  const r = report([
    ...scans('1', date, '11:50', '12:10', '12:45', '13:05'),
    ...scans('2', date, '09:00', '12:15', '12:45', '16:00'),
    ...scans('1', '2026-10-20', '12:10', '12:50'),
    ...scans('7', date, '09:00', '15:00')
  ], [date, '2026-10-20']);
  assert.equal(r.employees[0].days[0].ot, 15 * 60);
  assert.deepEqual(r.employees[0].days[0].pairs.map(pair => pair.lunch), [600, 900]);
  assert.equal(r.employees[0].days[1].ot, 0);
  assert.equal(r.employees[1].days[0].ot, 6 * 3600);
  assert.equal(r.employees[3].days[0].ot, 5 * 3600);
  assert.equal(r.employees[3].days[0].otPending, false);
  assert.equal(r.totals.lateDays, 0);
  assert.equal(r.totals.normalOt, 0);
  assert.equal(report(scans('1', date, '09:00', '15:00'), [date], {countHolidayLate: true}).totals.lateDays, 1);
});

test('Sunday opt-out is respected; boundaries filter inclusively with no cross-day pairing', () => {
  const r = report([
    ...scans('1', '2026-10-15', '09:00', '22:00'),
    ...scans('1', '2026-10-16', '09:00'),
    ...scans('1', '2026-10-17', '12:00'),
    ...scans('1', '2026-11-15', '09:00', '18:30'),
    ...scans('1', '2026-11-16', '09:00', '22:00')
  ], ['2026-11-16']);
  const days = r.employees[0].days;
  assert.deepEqual(days.map(day => day.date), ['2026-10-16', '2026-10-17', '2026-11-15']);
  assert.equal(days[0].otPending, true);
  assert.equal(days[1].late, null);
  assert.equal(days[2].holiday, false);
  assert.equal(r.totals.normalOt, 3600);
  assert.deepEqual(r.holidays, []);
  assert.throws(() => report(scans('1', '2026-11-16', '09:00')), /ไม่พบรายการลงเวลาในรอบที่เลือก/);
});

test('duplicate entry and exit taps retain earliest time of each cluster', () => {
  const d = report(scans('1', '2026-10-17', '08:40:59', '08:41:08', '18:30', '18:30', '18:30:50')).employees[0].days[0];
  assert.equal(d.raw.length, 5);
  assert.equal(d.late, false);
  assert.equal(d.ot, 3600);
  assert.equal(d.pairs.length, 1);
  assert.equal(d.review, false);
  assert.match(d.notes.join(' '), /3 ครั้ง/);
});

test('a quick interior factory checkout/re-entry with surrounding pairs is retained', () => {
  const d = report(scans('2', '2026-10-17', '08:00', '17:30', '17:30:05', '19:30:05')).employees[1].days[0];
  assert.equal(d.ot, 7200);
  assert.equal(d.otPending, false);
  assert.equal(d.pairs[1].start, 17.5 * 3600);
  assert.match(d.notes.join(' '), /เข้าใหม่/);
});

test('multiple valid interpretations and odd unpaired days stay pending', () => {
  const r = report([
    ...scans('2', '2026-10-17', '08:00', '12:00', '12:00:05', '15:00', '15:00:05', '20:00'),
    ...scans('2', '2026-10-18', '08:00', '17:00', '19:00')
  ]);
  assert.equal(r.totals.reviewDays, 2);
  assert.equal(r.totals.normalOt, 0);
  for (const day of r.employees[1].days) {
    assert.equal(day.otPending, true);
    assert.equal(day.late, null);
    assert.deepEqual(day.pairs, []);
  }
});

test('device code drives identity; configured employees without scans and unknown codes survive', () => {
  const result = report([
    {day: '2026-10-16', row: ['', 'ชื่อเดิม', '001', '10/16/2026 8:41:00 AM']},
    {day: '2026-10-16', row: ['', 'ชื่อเดิม', '001', '10/16/2026 7:30:00 PM']},
    ['', '1', '7', '2026-10-16T09:00'],
    ['', '1', '7', '2026-10-16T18:30']
  ]);
  assert.deepEqual(result.employees.map(emp => emp.id), ['1', '2', '4', '7']);
  const unknown = result.employees[3];
  assert.equal(unknown.known, false);
  assert.equal(unknown.days[0].late, null);
  assert.equal(unknown.days[0].otPending, true);
  assert.equal(unknown.days[0].review, true);
  assert.deepEqual(result.employees[2].days, []);
  assert.equal(result.totals.normalOt, 7200);
});

test('wall times validate dates, distinguish noon/midnight and avoid timezone shifts', () => {
  assert.deepEqual(parseOtTimestamp('11/1/2026 12:00:01 AM'), {date: '2026-11-01', time: 1});
  assert.equal(parseOtTimestamp('11/1/2026 12:00:01 PM').time, 43201);
  assert.equal(parseOtTimestamp('2026-11-01T23:59:59').time, 86399);
  for (const value of ['2/30/2026 8:00 AM', '10/16/2026 13:30 PM', '10/17/2026 09:60', '2026-10-17']) {
    assert.throws(() => parseOtTimestamp(value), /พบวันหรือเวลา/);
  }
});

test('holiday truncates each scan before subtracting times and lunch', () => {
  const date = '2026-10-19';
  const day = report(scans('1', date, '09:00:59', '12:00:01', '14:00:59', '21:00:01'), [date]).employees[0].days[0];
  assert.equal(day.ot, 10 * 3600);
  assert.ok(day.raw.every(time => time % 60 === 0));
});

test('absence uses working dates and minute-level scan evidence independently of OT pairing', () => {
  const logs = [
    ...scans('1', '2026-10-16', '08:41', '13:00:59'),
    ...scans('1', '2026-10-17', '14:00'),
    ...scans('1', '2026-10-18', '10:00'),
    ...scans('1', '2026-10-19', '08:41', '13:01'),
    ...scans('1', '2026-10-20', '12:00'),
  ];
  const r = report(logs, ['2026-10-18'], {period: {start: '2026-10-16', end: '2026-10-21'}});
  const p = r.employees[0];
  assert.deepEqual(p.absentDates, ['2026-10-21']);
  assert.equal(p.totals.absentDays, 1);
  assert.equal(p.totals.halfDays, 2);
  assert.equal(p.totals.lateDays, 2);
  assert.equal(p.days[1].otPending, true);
  assert.equal(p.days[1].halfReason, 'สแกนครั้งแรกหลัง 12:00');
  assert.equal(p.totals.normalOt, 0);
});

test('recover a duplicate final checkout within two displayed minutes only for unresolved pairs', () => {
  const day = (...times) => report(scans('1', '2026-10-26', ...times)).employees[0].days[0];
  const fixed = day('08:23', '17:42:02', '17:44:59');
  assert.equal(fixed.review, false);
  assert.equal(fixed.late, false);
  assert.equal(fixed.ot, 12 * 60);
  assert.equal(fixed.raw.length, 3);
  assert.match(fixed.notes.join(' '), /17:44.*17:42/);
  assert.equal(day('08:23', '17:42', '17:45').otPending, true);
  assert.equal(day('08:23', '17:42', '17:44', '20:00').pairs.length, 2);
});

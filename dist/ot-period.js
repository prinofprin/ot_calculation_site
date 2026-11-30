'use strict';

function currentOtMonth(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric', month: '2-digit', timeZone: 'Asia/Bangkok'
  }).formatToParts(now);
  const year = parts.find(part => part.type === 'year').value;
  const month = parts.find(part => part.type === 'month').value;
  return `${year}-${month}`;
}

function getOtPeriod(value) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return null;
  const [year, month] = value.split('-').map(Number);
  const start = new Date(`${value}-16T00:00:00Z`);
  start.setUTCMonth(month - 2);
  if (year < 1 || start.getUTCFullYear() < 1) return null;
  return {start: start.toISOString().slice(0, 10), end: `${value}-15`};
}

function getThaiOtPeriod(year, month) {
  const text = year.trim();
  if (!/^\d{3,5}$/.test(text)) return null;
  const gregorian = String(Number(text) - 543).padStart(4, '0');
  return getOtPeriod(`${gregorian}-${month}`);
}

const otSelectionKey = 'employee-log-report.ot-period.v1';

function connectOtPeriod(onChange) {
  const month = document.getElementById('ot-month');
  const year = document.getElementById('ot-year');
  const range = document.getElementById('ot-range');
  const [currentYear, currentMonth] = currentOtMonth().split('-');
  const currentThaiYear = Number(currentYear) + 543;
  const years = [currentThaiYear, currentThaiYear - 1, currentThaiYear - 2].map(String);
  const monthFormat = new Intl.DateTimeFormat('th-TH', {month: 'long', timeZone: 'UTC'});
  const dateFormat = new Intl.DateTimeFormat('th-TH', {dateStyle: 'medium', timeZone: 'UTC'});

  function addOption(select, value, label) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    select.append(option);
  }

  for (let index = 0; index < 12; index++) {
    addOption(month, String(index + 1).padStart(2, '0'), monthFormat.format(new Date(Date.UTC(2000, index, 1))));
  }
  for (const thaiYear of years) addOption(year, thaiYear, `พ.ศ. ${thaiYear}`);

  function readPeriod() {
    return getThaiOtPeriod(year.value, month.value);
  }

  function showPeriod() {
    const period = readPeriod();
    range.textContent = `รอบ OT ${dateFormat.format(new Date(period.start))} ถึง ${dateFormat.format(new Date(period.end))}`;
    onChange(period);
  }

  function restoreSelection() {
    let saved = '';
    try {
      saved = window.sessionStorage.getItem(otSelectionKey) ?? '';
    } catch {
      // Each page can still select a period if session storage is unavailable.
    }
    const [savedYear, savedMonth] = saved.split('-');
    if (years.includes(savedYear) && getThaiOtPeriod(savedYear, savedMonth)) {
      year.value = savedYear;
      month.value = savedMonth;
    } else {
      year.value = String(currentThaiYear);
      month.value = currentMonth;
    }
  }

  function selectPeriod() {
    try {
      window.sessionStorage.setItem(otSelectionKey, `${year.value}-${month.value}`);
    } catch {
      // The selection still applies on this page.
    }
    showPeriod();
  }

  restoreSelection();
  showPeriod();
  month.addEventListener('change', selectPeriod);
  year.addEventListener('change', selectPeriod);
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    const before = `${year.value}-${month.value}`;
    restoreSelection();
    if (before !== `${year.value}-${month.value}`) showPeriod();
  });
  return readPeriod;
}

if (typeof module !== 'undefined') module.exports = {currentOtMonth, getOtPeriod, getThaiOtPeriod, connectOtPeriod};

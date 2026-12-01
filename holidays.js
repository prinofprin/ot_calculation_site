'use strict';

const holidayStorageKey = 'employee-log-report.holidays.v1';

function periodDays(period) {
  const days = [];
  const next = new Date(period.start);
  const end = new Date(period.end);
  while (next <= end) {
    days.push(new Date(next));
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return days;
}

function readHolidayOverrides(storage) {
  const saved = JSON.parse(storage.getItem(holidayStorageKey));
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
}

function holidaySelection(date, overrides) {
  const key = date.toISOString().slice(0, 10);
  return typeof overrides[key] === 'boolean' ? overrides[key] : date.getUTCDay() === 0;
}

function getOtHolidays(period, storage) {
  let overrides = {};
  try {
    overrides = readHolidayOverrides(storage);
  } catch {
    // Use the default Sunday schedule if the saved settings cannot be read.
  }
  return periodDays(period)
    .filter(date => holidaySelection(date, overrides))
    .map(date => date.toISOString().slice(0, 10));
}

if (typeof module !== 'undefined') module.exports = {periodDays, getOtHolidays, holidayStorageKey};

function connectHolidayCalendar(onChange) {
  const settings = document.getElementById('holidays');
  const calendar = document.getElementById('holiday-calendar');
  const count = document.getElementById('holiday-count');
  const status = document.getElementById('holiday-status');
  const weekdayNames = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
  const monthFormat = new Intl.DateTimeFormat('th-TH', {month: 'long', year: 'numeric', timeZone: 'UTC'});
  const dayFormat = new Intl.DateTimeFormat('th-TH', {dateStyle: 'full', timeZone: 'UTC'});

  if (window.location.hash === '#holidays') settings.open = true;

  function updateCount() {
    count.textContent = `${calendar.querySelectorAll('input:checked').length} วัน`;
  }

  function makeMonth(dates, selected) {
    const section = document.createElement('section');
    section.className = 'holiday-month';
    const heading = document.createElement('h2');
    heading.textContent = monthFormat.format(dates[0]);
    const grid = document.createElement('div');
    grid.className = 'holiday-grid';
    for (const name of weekdayNames) {
      const weekday = document.createElement('span');
      weekday.className = 'calendar-weekday';
      weekday.setAttribute('aria-hidden', 'true');
      weekday.textContent = name;
      grid.append(weekday);
    }
    for (let index = 0; index < dates[0].getUTCDay(); index++) grid.append(document.createElement('span'));
    for (const date of dates) {
      const key = date.toISOString().slice(0, 10);
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = key;
      input.checked = selected.has(key);
      input.setAttribute('aria-label', dayFormat.format(date));
      const day = document.createElement('span');
      day.textContent = date.getUTCDate();
      label.append(input, day);
      grid.append(label);
    }
    section.append(heading, grid);
    return section;
  }

  function render(period) {
    const days = periodDays(period);
    const selected = new Set(getOtHolidays(period, {getItem: key => window.localStorage.getItem(key)}));
    calendar.replaceChildren(
      makeMonth(days.filter(date => date.getUTCDate() >= 16), selected),
      makeMonth(days.filter(date => date.getUTCDate() <= 15), selected)
    );
    status.textContent = '';
    updateCount();
  }

  calendar.addEventListener('change', event => {
    const input = event.target;
    const key = input.value;
    const isSunday = new Date(key).getUTCDay() === 0;
    try {
      const storage = window.localStorage;
      const saved = readHolidayOverrides(storage);
      if (input.checked === isSunday) delete saved[key];
      else saved[key] = input.checked;
      storage.setItem(holidayStorageKey, JSON.stringify(saved));
      status.textContent = '';
    } catch {
      input.checked = !input.checked;
      status.textContent = 'บันทึกวันหยุดไม่ได้บนเบราว์เซอร์นี้';
      return;
    }
    updateCount();
    onChange?.();
  });
  return render;
}

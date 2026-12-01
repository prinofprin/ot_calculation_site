'use strict';

const employeeDefaults = [];

const employeeStorageKey = 'employee-log-report.employees.v2';
const legacyEmployeeStorageKey = 'employee-log-report.employees.v1';
const employeeCsvColumns = ['emp_number', 'sur_name', 'is_live_at_work', 'is_work_in_office'];

function employeeNumber(text) {
  const number = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(number) && number > 0 ? number : null;
}

function exportEmployeesCsv(employees) {
  const rows = employees.map(employee => {
    const {emp_number, sur_name, is_live_at_work, is_work_in_office} = employee;
    // Prefix spreadsheet formulas and escape existing apostrophes for a lossless import.
    const name = /^'|^[\s]*[=+@-]/.test(sur_name) ? "'" + sur_name : sur_name;
    return [emp_number, '"' + name.replaceAll('"', '""') + '"',
      is_live_at_work ? 'พักใน' : 'พักนอก', is_work_in_office ? 'สำนักงาน' : 'โรงงาน'].join(',');
  });
  return '\uFEFF' + [employeeCsvColumns.join(','), ...rows].join('\r\n') + '\r\n';
}

function importEmployeesCsv(text, xlsx) {
  const book = xlsx.read(text.replace(/^\uFEFF/, ''), {type: 'string', raw: true, FS: ','});
  const sheet = book.Sheets[book.SheetNames[0]];
  const [header, ...rows] = xlsx.utils.sheet_to_json(sheet, {header: 1, raw: true, defval: '', blankrows: false});
  if (header?.length !== employeeCsvColumns.length ||
      !employeeCsvColumns.every((key, index) => header[index] === key)) {
    throw new Error('หัวคอลัมน์ CSV ไม่ตรงกับไฟล์ที่ดาวน์โหลดจากหน้าข้อมูลพนักงาน');
  }

  const used = new Set();
  const readChoice = (value, yes, no) => {
    const option = String(value).trim().toLowerCase();
    if (option === yes || option === 'true' || option === '1') return true;
    if (option === no || option === 'false' || option === '0') return false;
    return null;
  };
  return rows.map(([id, name, residence, workplace], index) => {
    const emp_number = employeeNumber(String(id).trim());
    const is_live_at_work = readChoice(residence, 'พักใน', 'พักนอก');
    const is_work_in_office = readChoice(workplace, 'สำนักงาน', 'โรงงาน');
    if (emp_number === null || is_live_at_work === null || is_work_in_office === null) {
      throw new Error(`ข้อมูลพนักงานในรายการที่ ${index + 1} ไม่ถูกต้อง`);
    }
    if (used.has(emp_number)) throw new Error(`พบรหัสพนักงานซ้ำ ${emp_number}`);
    used.add(emp_number);
    const sur_name = String(name).replace(/^'(?='|\s*[=+@-])/, '');
    return {emp_number, sur_name, is_live_at_work, is_work_in_office};
  });
}

function loadEmployees(storage) {
  let edits = {};
  try {
    const saved = JSON.parse(storage?.getItem(employeeStorageKey) ?? null);
    if (Array.isArray(saved)) return saved;
    edits = JSON.parse(storage?.getItem(legacyEmployeeStorageKey) ?? null) ?? {};
  } catch {
    // Show the initial roster if saved edits are unavailable.
  }
  // Preserve edits made to retired placeholder rows in the original storage format.
  const legacyRows = [12, 14, 16, 29, 30]
    .filter(id => edits[id] && Object.keys(edits[id]).length)
    .map(id => [id, '', true, false]);
  return employeeDefaults.concat(legacyRows).sort((a, b) => a[0] - b[0]).map(([emp_number, sur_name, is_live_at_work, is_work_in_office]) => {
    const edit = edits[emp_number];
    return {
      emp_number,
      sur_name: typeof edit?.sur_name === 'string' ? edit.sur_name : sur_name,
      is_live_at_work: typeof edit?.is_live_at_work === 'boolean' ? edit.is_live_at_work : is_live_at_work,
      is_work_in_office: typeof edit?.is_work_in_office === 'boolean' ? edit.is_work_in_office : is_work_in_office,
    };
  });
}

if (typeof module !== 'undefined') module.exports = {loadEmployees, employeeStorageKey, exportEmployeesCsv, importEmployeesCsv};

if (typeof document !== 'undefined' && document.getElementById('employees')) {
  const get = id => document.getElementById(id);
  const list = get('employees');
  const template = get('employee-row');
  const status = get('save-status');
  const addButtons = document.querySelectorAll('[data-add-employee]');
  const count = get('employee-count');
  const csvInput = get('employee-csv');
  const labels = {
    emp_number: 'รหัสพนักงาน',
    sur_name: 'ชื่อพนักงาน',
    is_live_at_work: 'ที่พัก',
    is_work_in_office: 'สถานที่ทำงาน',
  };
  let employees = loadEmployees({getItem: key => window.localStorage.getItem(key)});
  const baselineKey = employeeStorageKey + '.baseline';
  let defaults = employees.slice();
  try {
    const saved = JSON.parse(window.localStorage.getItem(baselineKey));
    if (Array.isArray(saved) && saved.length) defaults = saved;
    else if (defaults.length) window.localStorage.setItem(baselineKey, JSON.stringify(defaults));
  } catch {
    // The current roster remains available for this session.
  }
  let importId = 0;

  function save(next, message) {
    try {
      window.localStorage.setItem(employeeStorageKey, JSON.stringify(next));
    } catch {
      status.classList.add('error');
      status.textContent = 'บันทึกการแก้ไขไม่ได้บนเบราว์เซอร์นี้';
      return false;
    }
    employees = next;
    count.textContent = `${employees.length} คน`;
    status.classList.remove('error');
    status.textContent = message;
    return true;
  }

  function updateRowLabels(row, id) {
    row.dataset.employeeNumber = id;
    for (const field of row.querySelectorAll('[data-field]')) {
      field.setAttribute('aria-label', `${labels[field.dataset.field]} (รหัส ${id})`);
    }
    row.querySelector('.number-error').id = `employee-number-error-${id}`;
    row.querySelector('[data-field="emp_number"]').setAttribute('aria-describedby', `employee-number-error-${id}`);
    row.querySelector('[data-delete]').setAttribute('aria-label', `ลบพนักงานรหัส ${id}`);
  }

  function appendRow(employee) {
    const row = template.content.firstElementChild.cloneNode(true);
    for (const field of row.querySelectorAll('[data-field]')) {
      field.value = String(employee[field.dataset.field]);
    }
    updateRowLabels(row, employee.emp_number);
    list.append(row);
    return row;
  }

  function updateEmployee(field, value) {
    const row = field.closest('tr');
    const id = Number(row.dataset.employeeNumber);
    const key = field.dataset.field;
    const employee = employees.find(item => item.emp_number === id);
    if (value === employee[key]) return true;
    const next = employees.map(item => item === employee ? {...item, [key]: value} : item);
    if (save(next, 'บันทึกการแก้ไขแล้ว')) return true;
    field.value = String(employee[key]);
    return false;
  }

  count.textContent = `${employees.length} คน`;
  employees.forEach(appendRow);

  get('restore-employees').addEventListener('click', () => {
    if (!defaults.length) {
      status.textContent = 'นำเข้า CSV รายชื่อพนักงานก่อน เพื่อใช้เป็นรายชื่อเริ่มต้นบนเบราว์เซอร์นี้';
      return;
    }
    if (!window.confirm(`แทนที่รายชื่อปัจจุบันด้วยรายชื่อเริ่มต้น ${defaults.length} คนหรือไม่? การแก้ไขรายชื่อเดิมจะถูกลบ`)) return;
    ++importId;
    if (save(defaults, `คืนค่ารายชื่อเริ่มต้น ${defaults.length} คนแล้ว`)) {
      list.replaceChildren();
      employees.forEach(appendRow);
    }
  });

  get('download-employees').addEventListener('click', () => {
    const csv = new Blob([exportEmployeesCsv(employees)], {type: 'text/csv;charset=utf-8'});
    const url = URL.createObjectURL(csv);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'employee-config.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  get('upload-employees').addEventListener('click', () => csvInput.click());
  csvInput.addEventListener('change', async () => {
    const file = csvInput.files[0];
    csvInput.value = '';
    if (!file) return;
    const current = ++importId;
    let imported;
    try {
      if (!/\.csv$/i.test(file.name)) throw new Error('กรุณาเลือกไฟล์ .csv');
      imported = importEmployeesCsv(await file.text(), XLSX);
    } catch (error) {
      if (current !== importId) return;
      status.classList.add('error');
      status.textContent = `นำเข้า CSV ไม่สำเร็จ ${error.message}`;
      return;
    }
    if (current !== importId) return;
    if (!window.confirm(`แทนที่รายชื่อพนักงาน ${employees.length} คนด้วยข้อมูล ${imported.length} คนจากไฟล์ CSV หรือไม่?`)) return;
    if (save(imported, `นำเข้าข้อมูลพนักงาน ${imported.length} คนแล้ว`)) {
      if (imported.length) {
        defaults = imported.slice();
        try {
          window.localStorage.setItem(baselineKey, JSON.stringify(defaults));
        } catch {
          status.textContent = 'นำเข้ารายชื่อแล้ว แต่บันทึกสำเนาสำหรับคืนค่าได้เฉพาะครั้งนี้';
        }
      }
      list.replaceChildren();
      employees.forEach(appendRow);
    }
  });

  function addEmployee() {
    const used = new Set(employees.map(employee => employee.emp_number));
    let id = Math.max(0, ...used) + 1;
    if (!Number.isSafeInteger(id)) {
      id = 1;
      while (used.has(id)) id++;
    }
    const employee = {emp_number: id, sur_name: '', is_live_at_work: false, is_work_in_office: false};
    if (save([...employees, employee], 'เพิ่มพนักงานแล้ว')) {
      appendRow(employee).querySelector('[data-field="emp_number"]').focus();
    }
  }
  addButtons.forEach(button => button.addEventListener('click', addEmployee));

  list.addEventListener('click', event => {
    const button = event.target.closest('[data-delete]');
    if (!button) return;
    const row = button.closest('tr');
    const id = Number(row.dataset.employeeNumber);
    const nextRow = row.nextElementSibling || row.previousElementSibling;
    if (save(employees.filter(employee => employee.emp_number !== id), 'ลบพนักงานแล้ว')) {
      row.remove();
      (nextRow?.querySelector('[data-delete]') || addButtons[0]).focus();
    }
  });

  list.addEventListener('input', event => {
    const field = event.target;
    if (field.dataset.field === 'sur_name') updateEmployee(field, field.value);
    if (field.dataset.field === 'emp_number') {
      field.removeAttribute('aria-invalid');
      field.closest('td').querySelector('.number-error').textContent = '';
    }
  });

  list.addEventListener('change', event => {
    const field = event.target;
    if (field.tagName === 'SELECT') {
      updateEmployee(field, field.value === 'true');
      return;
    }

    if (field.dataset.field !== 'emp_number') return;
    const row = field.closest('tr');
    const previous = Number(row.dataset.employeeNumber);
    const text = field.value.trim();
    const number = employeeNumber(text);
    let error = '';
    if (number === null) {
      error = 'กรอกรหัสเป็นจำนวนเต็มบวก';
    } else if (number !== previous && employees.some(employee => employee.emp_number === number)) {
      error = 'รหัสนี้มีอยู่แล้ว';
    }
    if (error) {
      field.setAttribute('aria-invalid', 'true');
      field.closest('td').querySelector('.number-error').textContent = error;
      return;
    }
    if (updateEmployee(field, number)) {
      field.value = String(number);
      updateRowLabels(row, number);
    }
  });

  list.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.target.dataset.field === 'emp_number') event.target.blur();
  });
}

'use strict';

function parseLogs(buffer, xlsx) {
  const book = xlsx.read(buffer, {type: 'array', codepage: 874});
  const columns = ['depart', 'ชื่อ', 'รหัสที่เครื่อง', 'วัน/เวลา'];
  const cell = value => String(value ?? '').trim();
  const logs = [];
  let matched = false;
  for (const name of book.SheetNames) {
    const rows = xlsx.utils.sheet_to_json(book.Sheets[name], {header: 1, raw: false, blankrows: false});
    const header = rows.findIndex(row => columns.every((title, index) => cell(row[index]).toLowerCase() === title));
    if (header < 0) continue;
    matched = true;
    let identity = ['', '', ''];
    for (const row of rows.slice(header + 1)) {
      const [department, employee, device, timestamp] = columns.map((_, index) => cell(row[index]));
      if (device || employee) identity = [department || identity[0], employee, device];
      else if (department) identity = [department, '', ''];
      if (!timestamp) continue;
      if (!identity[1] && !identity[2]) throw new Error('พบบันทึกเวลาที่ไม่มีชื่อและรหัสพนักงาน');
      logs.push([...identity, timestamp]);
    }
  }
  if (!matched) throw new Error('ไม่พบหัวคอลัมน์ Depart, ชื่อ, รหัสที่เครื่อง และ วัน/เวลา');
  if (!logs.length) throw new Error('ไม่พบรายการลงเวลาในไฟล์');
  return logs;
}

function logDay(timestamp) {
  const excel = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?=\s|$)/.exec(timestamp);
  const iso = /^(\d{4}-\d{2}-\d{2})(?=[T\s]|$)/.exec(timestamp);
  const day = excel
    ? `${excel[3]}-${excel[1].padStart(2, '0')}-${excel[2].padStart(2, '0')}`
    : iso?.[1];
  const parsed = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) {
    throw new Error('พบวันที่ลงเวลาที่อ่านไม่ได้ กรุณาตรวจสอบคอลัมน์วัน/เวลา');
  }
  return day;
}

function missingEmployeeDetails(employees) {
  const groups = new Map();
  for (const person of employees) {
    if (!person.days.length) continue;
    let reason;
    if (!person.known) {
      reason = 'ยังไม่มีในทะเบียนพนักงาน';
    } else {
      const fields = [];
      if (!person.name.trim()) fields.push('ชื่อพนักงาน');
      if (typeof person.inside !== 'boolean') fields.push('ที่พัก');
      if (typeof person.office !== 'boolean') fields.push('สถานที่ทำงาน');
      if (!fields.length) continue;
      reason = 'ยังไม่ได้ระบุ' + fields.join(' และ ');
    }
    if (!groups.has(reason)) groups.set(reason, []);
    groups.get(reason).push(person.id);
  }
  return Array.from(groups, ([reason, ids]) => reason + ' — รหัส ' + ids.join(', ')).join('\n');
}

if (typeof module !== 'undefined') module.exports = {parseLogs, logDay, missingEmployeeDetails};

if (typeof document !== 'undefined') {
  const get = id => document.getElementById(id);
  const input = get('file');
  const drop = get('drop');
  const status = get('status');
  const report = get('report');
  const rosterNotice = get('roster-notice');
  const rosterIssues = get('roster-issues');
  const fileName = get('file-name');
  const generatedAt = get('generated-at');
  const download = get('export');
  const dateFormat = new Intl.DateTimeFormat('th-TH', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Bangkok',
    hourCycle: 'h23'
  });
  const storage = {getItem: key => window.localStorage.getItem(key)};
  let currentReport;
  const retry = get('pdf-retry');
  const reportDate = get('report-date');
  let preparation;
  let downloadFeedback;
  let importedLogs;
  let importId = 0;

  function clearDownload() {
    preparation?.abort();
    preparation = undefined;
    if (currentReport?.url) URL.revokeObjectURL(currentReport.url);
    currentReport = undefined;
    clearTimeout(downloadFeedback);
    download.classList.remove('downloading');
    download.hidden = true;
    download.removeAttribute('href');
    retry.hidden = true;
    reportDate.hidden = true;
    report.hidden = true;
    rosterNotice.hidden = true;
    rosterIssues.textContent = '';
    generatedAt.textContent = '';
    generatedAt.removeAttribute('datetime');
  }

  function clearReport() {
    clearDownload();
    importedLogs = undefined;
    input.value = '';
    fileName.textContent = '';
    status.className = '';
  }

  function updateReport(period) {
    if (!importedLogs) return;

    clearDownload();
    status.className = '';
    status.textContent = '';
    if (!period) return;
    try {
      const data = calculateOtReport({
        logs: importedLogs,
        period,
        holidays: getOtHolidays(period, storage),
        employees: loadEmployees(storage)
      });
      rosterIssues.textContent = missingEmployeeDetails(data.employees);
      rosterNotice.hidden = !rosterIssues.textContent;
      currentReport = {data, sourceName: fileName.textContent};
      report.hidden = false;
      preparePdf(currentReport);
    } catch (error) {
      status.className = 'error';
      status.textContent = /[ก-๙]/.test(error.message) ? error.message : 'คำนวณรายงานไม่ได้ กรุณาตรวจสอบไฟล์ลงเวลา';
    }
  }

  async function importFile(file) {
    if (!file) return;
    const current = ++importId;
    clearReport();
    status.textContent = '';
    try {
      if (!/\.xls$/i.test(file.name)) throw new Error('กรุณาเลือกไฟล์ .xls จากเครื่องลงเวลา');
      status.className = 'loading';
      status.textContent = 'กำลังอ่านไฟล์ลงเวลา…';
      const buffer = await file.arrayBuffer();
      if (current !== importId) return;
      importedLogs = parseLogs(new Uint8Array(buffer), XLSX).map(row => ({row, day: logDay(row[3])}));
      fileName.textContent = file.name;
      updateReport(readPeriod());
    } catch (error) {
      if (current !== importId) return;
      status.className = 'error';
      status.textContent = error.message.startsWith('ไม่พบ') || error.message.startsWith('พบ') || error.message.startsWith('กรุณา')
        ? error.message : 'อ่านไฟล์ไม่ได้ กรุณาตรวจสอบไฟล์แล้วลองอีกครั้ง';
    }
  }

  const renderHolidays = connectHolidayCalendar(() => updateReport(readPeriod()));
  function refreshPeriod(period) {
    renderHolidays(period);
    updateReport(period);
  }
  const readPeriod = connectOtPeriod(refreshPeriod);
  window.addEventListener('storage', event => {
    if (event.key === null || [employeeStorageKey, legacyEmployeeStorageKey, holidayStorageKey].includes(event.key)) {
      refreshPeriod(readPeriod());
    }
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) refreshPeriod(readPeriod());
  });
  input.addEventListener('change', () => importFile(input.files[0]));
  drop.addEventListener('dragover', event => {
    event.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', event => {
    event.preventDefault();
    drop.classList.remove('over');
    importFile(event.dataTransfer.files[0]);
  });
  get('delete').addEventListener('click', () => {
    importId++;
    clearReport();
    status.textContent = 'ลบรายงานแล้ว';
    input.focus();
  });
  function workerPdf(current, metadata, signal, progress, renderLimit) {
    return new Promise((resolve, reject) => {
      const worker = new Worker('ot-pdf-worker.js?v=13');
      let timer;
      function finish(error, pdf) {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        worker.terminate();
        if (error) reject(error);
        else resolve(pdf);
      }
      const cancel = () => finish(new Error('Cancelled'));
      const failed = () => finish(new Error('Worker failed'));
      function expectReply(ms) {
        clearTimeout(timer);
        timer = setTimeout(failed, ms);
      }
      signal.addEventListener('abort', cancel, {once: true});
      worker.onerror = event => { event.preventDefault(); failed(); };
      worker.onmessageerror = failed;
      worker.onmessage = ({data}) => {
        try {
          switch (data.type) {
            case 'ready':
              expectReply(12000);
              worker.postMessage({report: current.data, metadata});
              break;
            case 'progress':
              progress(data.stage);
              expectReply(data.stage === 'assets' ? 12000 : renderLimit);
              break;
            case 'complete':
              if (!data.buffer?.byteLength) throw new Error('Empty PDF');
              finish(null, new Blob([data.buffer], {type: 'application/pdf'}));
              break;
            default:
              failed();
          }
        } catch {
          failed();
        }
      };
      expectReply(4000);
    });
  }

  async function renderPdf(current, metadata, signal, progress) {
    const renderLimit = Math.min(120000, 18000 + current.data.employees.length * 150);
    if (typeof Worker !== 'undefined') {
      try {
        return await workerPdf(current, metadata, signal, progress, renderLimit);
      } catch (error) {
        if (signal.aborted) throw error;
      }
    }
    // Hosts that restrict workers can generate the same PDF on the page.
    // Bound the entire attempt, including a dependency that never finishes loading.
    let timer;
    let cancel;
    const interrupted = new Promise((_, reject) => {
      cancel = () => reject(new Error('Cancelled'));
      timer = setTimeout(() => reject(new Error('PDF timed out')), renderLimit + 12000);
      signal.addEventListener('abort', cancel, {once: true});
    });
    try {
      return await Promise.race([interrupted, createOtPdf(current.data, metadata, progress)]);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
    }
  }

  async function preparePdf(current) {
    const controller = new AbortController();
    preparation = controller;
    const metadata = {sourceName: current.sourceName, generatedAt: new Date().toISOString()};
    retry.hidden = true;
    status.className = 'loading';
    const labels = {
      assets: 'กำลังโหลดเครื่องมือสร้าง PDF…',
      layout: 'กำลังจัดหน้ารายงาน PDF…',
      writing: 'กำลังบันทึก PDF…'
    };
    const progress = stage => {
      if (preparation === controller && labels[stage]) status.textContent = labels[stage];
    };
    progress('assets');
    try {
      const pdf = await renderPdf(current, metadata, controller.signal, progress);
      if (preparation !== controller) return;
      if (!pdf?.size) throw new Error('Empty PDF');
      current.url = URL.createObjectURL(pdf);
      const [year, month] = current.data.period.end.split('-');
      download.download = `รายงาน-OT-${Number(year) + 543}-${month}.pdf`;
      download.href = current.url;
      download.hidden = false;
      generatedAt.dateTime = metadata.generatedAt;
      generatedAt.textContent = dateFormat.format(new Date(metadata.generatedAt));
      reportDate.hidden = false;
      status.className = '';
      status.textContent = current.data.totals.reviewDays ? 'พบรายการที่ต้องตรวจสอบ ดูรายละเอียดใน PDF' : '';
    } catch {
      if (preparation !== controller) return;
      status.className = 'error';
      status.textContent = 'สร้าง PDF ไม่สำเร็จ ลองสร้างอีกครั้งได้จากไฟล์เดิม';
      retry.hidden = false;
    } finally {
      if (preparation === controller) preparation = undefined;
    }
  }

  retry.addEventListener('click', () => {
    if (currentReport && !preparation) preparePdf(currentReport);
  });
  download.addEventListener('click', () => {
    // The native anchor saves the prepared file in the original user gesture.
    download.classList.add('downloading');
    clearTimeout(downloadFeedback);
    downloadFeedback = setTimeout(() => download.classList.remove('downloading'), 700);
  });
}

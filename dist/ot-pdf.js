/* Thai OT reports. All layout, fonts and attendance data stay on this device. */
(function (root) {
  'use strict';

  const colors = {
    ink: '#172E48', muted: '#506174', line: '#D5DEE7', pale: '#EFF4F8',
    holiday: '#11605D', warn: '#915016'
  };
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const fonts = {Sarabun: {normal: 'Sarabun-Regular.ttf', bold: 'Sarabun-Bold.ttf'}};
  const hasNode = typeof module === 'object' && !!module.exports;
  const scriptBase = typeof document !== 'undefined' && document.currentScript
    ? document.currentScript.src : root.location?.href;
  let dependencies;

  function loadPageScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const timer = setTimeout(() => finish(false), 12000);
      function finish(loaded) {
        clearTimeout(timer);
        script.onload = script.onerror = null;
        if (loaded) {
          resolve();
        } else {
          script.remove();
          reject(new Error('โหลดส่วนสร้าง PDF ไม่สำเร็จ'));
        }
      }
      script.onload = () => finish(true);
      script.onerror = () => finish(false);
      script.src = src;
      document.head.appendChild(script);
    });
  }

  async function loadDependencies() {
    if (hasNode) return [require('./vendor/pdfmake.min.js'), require('./vendor/ot-fonts.js')];
    if (!dependencies) {
      dependencies = (async () => {
        const paths = [];
        if (!root.pdfMake?.createPdf) paths.push(new URL('vendor/pdfmake.min.js', scriptBase).href);
        if (!root.otSarabunFonts?.['Sarabun-Regular.ttf']) paths.push(new URL('vendor/ot-fonts.js', scriptBase).href);
        if (typeof importScripts === 'function') {
          if (paths.length) importScripts(...paths);
        } else {
          await Promise.all(paths.map(loadPageScript));
        }
        if (!root.pdfMake?.createPdf || !root.otSarabunFonts?.['Sarabun-Regular.ttf']) {
          throw new Error('โหลดส่วนสร้าง PDF ไม่สำเร็จ');
        }
        return [root.pdfMake, root.otSarabunFonts];
      })().catch(error => {
        dependencies = undefined;
        throw error;
      });
    }
    return dependencies;
  }

  function dateLabel(iso, year = false) {
    const [y, m, d] = iso.split('-').map(Number);
    return d + ' ' + months[m - 1] + (year ? ' ' + (y + 543) : '');
  }

  function hoursMinutes(seconds, padHours = false) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    return String(h).padStart(padHours ? 2 : 1, '0') + ':' + String(m).padStart(2, '0');
  }
  const clock = s => hoursMinutes(s, true);
  const text = (value, options = {}) => ({text: String(value), ...options});
  const muted = (value, options = {}) => text(value, {fontSize: 9, color: colors.muted, ...options});
  const heading = value => text(value, {fontSize: 13, bold: true, margin: [0, 15, 0, 6]});
  const th = (value, alignment = 'left') => text(value, {fontSize: 9, bold: true, color: colors.ink, fillColor: colors.pale, alignment});
  const grid = {
    hLineWidth: () => 0.45, hLineColor: () => colors.line, vLineWidth: () => 0,
    paddingLeft: () => 5, paddingRight: () => 5, paddingTop: () => 4, paddingBottom: () => 4
  };
  const dense = {...grid, paddingTop: () => 2.5, paddingBottom: () => 2.5};
  const table = (widths, body, layout = grid, extra = {}) => ({
    table: {widths, body, ...extra}, layout
  });

  // PDF line breaking alone cannot find all Thai word boundaries in imported names and notes.
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('th', {granularity: 'word'}) : null;
  function wrapInput(value, limit = 40) {
    const source = String(value ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
    if (source.length <= limit) return source;
    const words = segmenter ? Array.from(segmenter.segment(source), item => item.segment) : Array.from(source);
    const lines = [];
    let line = '';
    for (const word of words) {
      if (line && (line + word).length > limit) { lines.push(line.trimEnd()); line = ''; }
      for (const ch of word) {
        if (line.length >= limit && !/\p{Mark}/u.test(ch)) { lines.push(line); line = ''; }
        line += ch;
      }
    }
    if (line.trim()) lines.push(line.trim());
    return lines.join('\n');
  }

  function metricBand(metrics) {
    return table(metrics.map(() => '*'), [metrics.map(([label, value], index) => ({
      stack: [
        muted(label),
        text(value, {bold: index === 0, fontSize: 19, margin: [0, 1, 0, 0]})
      ]
    }))], {
      hLineWidth: () => 0.6, hLineColor: () => colors.line, vLineWidth: () => 0,
      paddingLeft: () => 0, paddingRight: () => 4, paddingTop: () => 6, paddingBottom: () => 7
    });
  }

  function roundedOtHours(person) {
    const {normalOt, holidayOt} = person.totals;
    return person.days.length && person.days.every(day => day.otPending)
      ? null : Math.round((normalOt + holidayOt) / 3600);
  }

  function otMetrics(hours, totals) {
    return metricBand([
      ['OT รวม', hours ?? 'รอตรวจสอบ'], ['สาย', totals.lateDays],
      ['ขาด', totals.absentDays], ['ขาดครึ่งวัน', totals.halfDays]
    ]);
  }

  function summary(report, employees) {
    const {period, totals, holidays} = report;
    let totalHours = 0;
    const rows = [[th('รหัสพนักงาน'), th('ชื่อ'), th('OT รวม (ชม.)', 'right'), th('สาย (วัน)', 'right'), th('ขาดงาน (วัน)', 'right'), th('ขาดครึ่งวัน (ครั้ง)', 'right')]];
    for (const person of employees) {
      const {lateDays} = person.totals;
      const hours = roundedOtHours(person);
      totalHours += hours ?? 0;
      const workDays = person.days.filter(day => !day.holiday || report.countHolidayLate);
      const pendingLate = workDays.length && workDays.every(day => day.late == null);
      rows.push([
        text(wrapInput(person.id, 13)), text(wrapInput(person.name || 'ไม่ระบุชื่อ', 28)),
        text(hours ?? 'รอตรวจสอบ', {alignment: 'right'}),
        text(pendingLate ? 'รอตรวจสอบ' : lateDays, {alignment: 'right'}),
        text(person.totals.absentDays, {alignment: 'right'}), text(person.totals.halfDays, {alignment: 'right'})
      ]);
    }
    const totalCell = (label, alignment) => text(label, {bold: true, fillColor: colors.pale, alignment});
    rows.push([
      {...totalCell('รวม', 'left'), colSpan: 2}, {},
      totalCell(totalHours, 'right'), totalCell(totals.lateDays, 'right'),
      totalCell(totals.absentDays, 'right'), totalCell(totals.halfDays, 'right')
    ]);
    return [
      text('สรุป OT และการเข้างาน', {fontSize: 27, bold: true}),
      text(dateLabel(period.start, true) + ' ถึง ' + dateLabel(period.end, true), {
        fontSize: 14, color: colors.muted, margin: [0, 2, 0, 12]
      }),
      otMetrics(totalHours, totals),
      {
        columns: [
          {width: 12, canvas: [
            {type: 'rect', x: 1, y: 2, w: 10, h: 9, r: 1, lineWidth: 0.8, lineColor: colors.muted},
            {type: 'line', x1: 1, y1: 5, x2: 11, y2: 5, lineWidth: 0.8, lineColor: colors.muted},
            {type: 'line', x1: 4, y1: 0.5, x2: 4, y2: 3.5, lineWidth: 1, lineColor: colors.muted},
            {type: 'line', x1: 8, y1: 0.5, x2: 8, y2: 3.5, lineWidth: 1, lineColor: colors.muted}
          ]},
          {width: 'auto', text: 'วันหยุด', bold: true},
          {width: '*', text: holidays.length ? holidays.map(date => dateLabel(date, true)).join('  ·  ') : 'ไม่มี', color: colors.muted}
        ],
        columnGap: 7, margin: [0, 12, 0, 0]
      },
      heading('สรุปรายพนักงาน'),
      table([63, '*', 72, 54, 68, 80], rows, grid, {headerRows: 1, dontBreakRows: true})
    ];
  }

  function interval(start, end) { return clock(start) + '–' + clock(end); }

  function pairCalculation(pair, person, day) {
    if (day.holiday) {
      return [
        interval(pair.start, pair.end),
        'หักพัก ' + hoursMinutes(pair.lunch) + ' = ' + hoursMinutes(pair.ot)
      ].join('\n');
    }
    if (!person.known || day.otPending) return interval(pair.start, pair.end) + '  รอตรวจสอบ';
    if (pair.ot > 0) {
      const cutoff = 17 * 3600 + 30 * 60;
      return interval(Math.max(pair.start, cutoff), pair.end) + ' = ' + hoursMinutes(pair.ot);
    }
    if (!person.office && pair.end > 17 * 3600 + 30 * 60) return 'ไม่มีสแกนเข้าใหม่ตั้งแต่ 17:30';
    return 'ไม่มีช่วง OT ที่เข้าเกณฑ์';
  }

  function dayRows(person, day, countHolidayLate) {
    let lateText = day.late ? 'สาย' : '';
    if (day.late == null) lateText = day.holiday && !countHolidayLate ? 'ยกเว้นวันหยุด' : 'รอตรวจสอบ';
    const notes = day.notes.map(note => muted(wrapInput(note), {fontSize: 8, color: colors.warn, margin: [0, 2, 0, 0]}));
    const formulas = day.pairs.map(pair => text(pairCalculation(pair, person, day), {fontSize: 8.4}));
    if (formulas.length === 0) formulas.push(muted('ไม่มีคู่สแกนที่ใช้คำนวณได้', {fontSize: 8.4}));
    if (day.halfReason) formulas.push(muted(day.halfReason, {color: colors.warn}));
    if (notes.length) formulas.push(...notes);
    // Bound individual row heights even when a scanner exports many repeats for a single day.
    const rawLines = [];
    for (let index = 0; index < day.raw.length; index += 2) {
      rawLines.push(text(day.raw.slice(index, index + 2).map(clock).join('   '), {fontSize: 8.8}));
    }
    const rows = [];
    for (let offset = 0; offset < Math.max(1, rawLines.length, formulas.length); offset += 5) {
      const first = offset === 0;
      const dayLabel = [text(dateLabel(day.date), {bold: true})];
      if (day.holiday) dayLabel.push(muted('วันหยุด', {fontSize: 8, color: colors.holiday}));
      if (!first) dayLabel.push(muted('(ต่อ)', {fontSize: 8}));
      const attendance = lateText ? [text(lateText, {
        fontSize: 8.6, color: day.late || (day.review && day.late == null) ? colors.warn : colors.muted
      })] : [];
      if (day.late != null && day.first != null) attendance.push(muted(clock(day.first), {fontSize: 8.2}));
      rows.push([
        {stack: dayLabel}, {stack: rawLines.slice(offset, offset + 5)},
        {stack: formulas.slice(offset, offset + 5)},
        first ? text(day.otPending ? 'รอตรวจสอบ' : hoursMinutes(day.ot), {fontSize: 9.4, bold: true, alignment: 'right'}) : '',
        first ? {stack: attendance} : '',
        first && day.halfReason ? text('ขาด ครึ่งวัน', {fontSize: 8.6, color: colors.warn}) : ''
      ]);
    }
    return rows;
  }

  function employeeSection(person, report) {
    const id = wrapInput(person.id);
    const identity = person.name ? wrapInput(person.name) : 'ไม่ระบุชื่อ';
    const parts = [
      text(identity, {pageBreak: 'before', fontSize: 24, bold: true, margin: [0, 0, 0, 3]}),
      muted('รหัสพนักงาน ' + id + '   ·   ' + (person.known
        ? (person.inside ? 'พักใน' : 'พักนอก') + '   ·   ' + (person.office ? 'สำนักงาน' : 'โรงงาน') + '   ·   สายตั้งแต่ ' + clock(person.threshold)
        : 'ไม่พบรหัสนี้ในข้อมูลพนักงาน'), {margin: [0, 0, 0, 12]}),
      {...otMetrics(roundedOtHours(person), person.totals), margin: [0, 0, 0, 12]}
    ];
    const dateColumn = {...th('วันที่'), text: ['วันที่', {text: '\nรหัส ' + id, fontSize: 8, bold: false}]};
    const body = [[dateColumn, th('เวลาสแกนดิบ'), th('ช่วงที่นับ / วิธีคำนวณ'), th('OT รายวัน', 'right'), th('การมาสาย'), th('ขาด')]];
    const scans = new Map(person.days.map(day => [day.date, day]));
    for (const date of [...scans.keys(), ...person.absentDates].sort()) {
      const day = scans.get(date);
      if (day) body.push(...dayRows(person, day, report.countHolidayLate));
      else body.push([text(dateLabel(date), {bold: true}), '—', muted('ไม่มีสแกนในวันทำงาน'), '', '', text('ขาด', {fontSize: 8.6, color: colors.warn})]);
    }
    parts.push(table([45, 70, '*', 53, 52, 49], body, dense, {headerRows: 1, keepWithHeaderRows: 1, dontBreakRows: true}));
    return parts;
  }

  function documentDefinition(report, options) {
    const period = dateLabel(report.period.start, true) + ' – ' + dateLabel(report.period.end, true);
    const creation = new Date(options.generatedAt || Date.now());
    const timestamp = new Intl.DateTimeFormat('th-TH', {
      day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok'
    }).format(creation);
    const employees = report.employees.filter(person => person.days.length > 0);
    const content = summary(report, employees);
    for (const person of employees) content.push(...employeeSection(person, report));
    return {
      info: {title: 'รายงาน OT นครหลวงการพิมพ์ ' + period, author: 'ระบบคำนวณ OT นครหลวงการพิมพ์'},
      pageSize: 'A4', pageMargins: [36, 46, 36, 38], compress: true,
      defaultStyle: {font: 'Sarabun', fontSize: 10.2, color: colors.ink},
      header: page => ({
        columns: [
          {width: 14, canvas: [
            {type: 'polyline', points: [{x: 5, y: 3}, {x: 12, y: 10}, {x: 5, y: 12}], closePath: true, color: '#253957'},
            {type: 'ellipse', x: 7, y: 3.6, r1: 3.1, r2: 3.1, color: '#C85255'},
            {type: 'ellipse', x: 3.2, y: 10.8, r1: 2.9, r2: 2.9, color: '#DDA53E'},
            {type: 'ellipse', x: 11, y: 10.8, r1: 2.9, r2: 2.9, color: '#4976BA'}
          ]},
          text('นครหลวงการพิมพ์', {bold: true, width: '*', fontSize: 10}),
          text(page === 1 ? '' : period, {alignment: 'right', width: 'auto'})
        ],
        columnGap: 5, margin: [36, 16, 36, 0], color: colors.muted, fontSize: 8.5
      }),
      footer: (page, pages) => ({
        columns: [text('สร้างเมื่อ ' + timestamp + ' น.'), text('หน้า ' + page + ' / ' + pages, {alignment: 'right'})],
        margin: [36, 11, 36, 0], color: colors.muted, fontSize: 8.5
      }),
      content
    };
  }

  async function createOtPdf(report, options = {}, onProgress) {
    onProgress?.('assets');
    const [pdfMake, files] = await loadDependencies();
    onProgress?.('layout');
    const doc = pdfMake.createPdf(documentDefinition(report, options), {}, fonts, files);
    const stream = doc.getStream();
    onProgress?.('writing');
    return new Promise((resolve, reject) => {
      const chunks = [];
      let byteLength = 0;
      let finished = false;
      const timer = setTimeout(() => fail(new Error('เขียนไฟล์ PDF ใช้เวลานานเกินไป')), 20000);
      function fail(error) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        chunks.length = 0;
        reject(error);
      }
      stream.on('error', fail);
      stream.on('data', chunk => {
        if (finished) return;
        byteLength += chunk.length;
        chunks.push(chunk);
      });
      stream.on('end', () => {
        if (finished) return;
        try {
          const bytes = new Uint8Array(byteLength);
          let offset = 0;
          for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.length;
          }
          const blob = new Blob([bytes], {type: 'application/pdf'});
          finished = true;
          clearTimeout(timer);
          chunks.length = 0;
          resolve(blob);
        } catch (error) {
          fail(error);
        }
      });
      try { stream.end(); } catch (error) { fail(error); }
    });
  }

  if (hasNode) module.exports = {createOtPdf};
  else root.createOtPdf = createOtPdf;
})(globalThis);

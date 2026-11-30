'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {calculateOtReport} = require('../dist/ot-calculation');

const dist = path.resolve(__dirname, '../dist');
const markup = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const november = {start: '2026-10-16', end: '2026-11-15'};
const december = {start: '2026-11-16', end: '2026-12-15'};
const pdfBytes = new TextEncoder().encode('%PDF-1.3\nmock PDF\n%%EOF\n');
const settle = () => new Promise(resolve => setImmediate(resolve));

class Element extends EventTarget {
  constructor() {
    super();
    this.hidden = false;
    this.textContent = '';
    this.attributes = new Map();
    const classes = new Set();
    this.classList = {add: name => classes.add(name), remove: name => classes.delete(name)};
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  hasAttribute(name) { return this.attributes.has(name); }
  set href(url) { this.setAttribute('href', url); }
  get href() { return this.getAttribute('href') || ''; }
  focus() {}
}

function reportPage(fallback = () => { throw Error('Unexpected fallback'); }) {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) {
      const tag = markup.match(new RegExp('<[a-z]+\\b[^>]*\\bid="' + id + '"[^>]*>', 'i'))?.[0];
      assert.ok(tag, 'page element #' + id + ' exists');
      const node = new Element();
      node.hidden = /\bhidden\b/.test(tag);
      elements.set(id, node);
    }
    return elements.get(id);
  };
  const workers = [];
  class Worker extends EventTarget {
    constructor() { super(); workers.push(this); }
    postMessage(payload) { this.request = payload; }
    terminate() { this.terminated = true; }
    send(data) {
      const event = new MessageEvent('message', {data});
      this.onmessage?.(event);
      this.dispatchEvent(event);
    }
  }
  const timers = new Map();
  let nextTimer = 0;
  let period = november;
  let periodChanged;
  const revoked = [];
  const blobs = [];
  const url = class extends URL {
    static createObjectURL(blob) { blobs.push(blob); return 'blob:test-' + blobs.length; }
    static revokeObjectURL(value) { revoked.push(value); }
  };
  const rows = [
    ['Depart', 'ชื่อ', 'รหัสที่เครื่อง', 'วัน/เวลา'],
    ['Test', 'Demo', '1', '11/02/2026 08:00:00 AM'],
    ['', '', '', '11/02/2026 06:00:00 PM']
  ];
  const context = vm.createContext({
    window: new EventTarget(), document: {getElementById: element}, Worker, Blob, URL: url,
    AbortController, ArrayBuffer, Uint8Array, DOMException, console,
    setTimeout(fn, delay) { timers.set(++nextTimer, {fn, delay}); return nextTimer; },
    clearTimeout(id) { timers.delete(id); },
    connectHolidayCalendar: () => () => {},
    connectOtPeriod(fn) { periodChanged = fn; fn(period); return () => period; },
    loadEmployees: () => [], getOtHolidays: () => [], calculateOtReport, createOtPdf: fallback,
    XLSX: {read: () => ({SheetNames: ['Logs'], Sheets: {Logs: {}}}), utils: {sheet_to_json: () => rows}}
  });
  vm.runInContext(fs.readFileSync(path.join(dist, 'app.js'), 'utf8'), context, {filename: 'app.js'});

  async function advance() {
    const timer = [...timers.entries()].sort((a, b) => a[1].delay - b[1].delay)[0];
    assert.ok(timer, 'expected a pending timer');
    timers.delete(timer[0]);
    timer[1].fn();
    await settle();
  }
  return {element, workers, revoked, blobs, advance,
    async upload() {
      const input = element('file');
      input.files = [{name: 'clock.xls', arrayBuffer: async () => new ArrayBuffer(1)}];
      input.dispatchEvent(new Event('change'));
      await settle();
      for (let i = 0; i < 3 && !workers.length; i++) await advance();
      assert.ok(workers.length, 'a valid upload should start PDF generation');
      return workers.at(-1);
    },
    select(value) { period = value; periodChanged(value); }
  };
}

test('a valid upload prepares a native download link before the user clicks it', async () => {
  const page = reportPage();
  assert.match(markup, /<a\b[^>]*\bid="export"/);
  const worker = await page.upload();
  const download = page.element('export');
  assert.equal(download.href, '');
  assert.equal(page.element('roster-notice').hidden, false);
  assert.equal(page.element('roster-issues').textContent, 'ยังไม่มีในทะเบียนพนักงาน — รหัส 1');
  worker.send({type: 'ready'});
  assert.equal(worker.request.metadata.sourceName, 'clock.xls');
  worker.send({type: 'progress', stage: 'writing'});
  assert.equal(download.href, '');
  worker.send({type: 'complete', buffer: pdfBytes.slice().buffer});
  await settle();
  assert.equal(download.href, 'blob:test-1');
  assert.match(download.download, /2569-11\.pdf$/);
  assert.equal(page.blobs[0].type, 'application/pdf');
  page.select(december);
  await settle();
  assert.equal(download.href, '');
  assert.deepEqual(page.revoked, ['blob:test-1']);
  assert.equal(page.element('report').hidden, true);
  assert.equal(page.element('roster-notice').hidden, true);
  assert.match(page.element('status').textContent, /ไม่พบรายการลงเวลา/);
});

test('a silent worker and stalled fallback restore a retry action', async () => {
  const page = reportPage(() => new Promise(() => {}));
  const worker = await page.upload();
  for (let i = 0; i < 8 && page.element('pdf-retry').hidden; i++) await page.advance();
  assert.equal(worker.terminated, true);
  assert.equal(page.element('export').href, '');
  assert.equal(page.element('pdf-retry').hidden, false);
  assert.match(page.element('status').textContent, /PDF/);
  page.element('pdf-retry').dispatchEvent(new Event('click'));
  await settle();
  const retry = page.workers.at(-1);
  assert.notEqual(retry, worker);
  retry.send({type: 'ready'});
  retry.send({type: 'complete', buffer: pdfBytes.slice().buffer});
  await settle();
  assert.equal(page.element('export').href, 'blob:test-1');
});

test('deleting a report during rendering discards a late completion', async () => {
  const page = reportPage();
  const worker = await page.upload();
  worker.send({type: 'ready'});
  page.element('delete').dispatchEvent(new Event('click'));
  worker.send({type: 'complete', buffer: pdfBytes.slice().buffer});
  await settle();
  assert.equal(worker.terminated, true);
  assert.equal(page.element('report').hidden, true);
  assert.equal(page.element('export').href, '');
  assert.equal(page.blobs.length, 0);
});

test('missing employee details distinguish absent codes, empty fields and valid false options', () => {
  const {missingEmployeeDetails} = require('../dist/app');
  const base = {days: [{}], known: true, name: 'ครบ', inside: false, office: false};
  const message = missingEmployeeDetails([
    {...base, id: '1'}, {...base, id: '2', name: '  '}, {...base, id: '3', name: ''},
    {...base, id: '4', known: false}, {...base, id: '5', inside: null, office: null},
    {...base, id: '6', days: [], name: ''}
  ]);
  assert.equal(message, [
    'ยังไม่ได้ระบุชื่อพนักงาน — รหัส 2, 3',
    'ยังไม่มีในทะเบียนพนักงาน — รหัส 4',
    'ยังไม่ได้ระบุที่พัก และ สถานที่ทำงาน — รหัส 5'
  ].join('\n'));
});

import * as store from './store.js';
import { loadOpenCV, isOpenCVReady, detectCorners, fullCorners, warpToCanvas } from './detect.js';
import { applyFilter, rotateCanvas, copyCanvas } from './filters.js';
import { Cropper } from './cropper.js';
import { buildPdf } from './pdf.js';

const $ = (id) => document.getElementById(id);
const MAX_SOURCE_SIDE = 3200;   // keep up to ~3200px of the camera photo
const PAGE_JPEG = 0.95;          // quality of stored page images
const THUMB_SIDE = 420;

let pages = [];          // page records in display order
let thumbUrls = [];      // object URLs to revoke on re-render
let queue = [];          // files waiting to be processed
let queueTotal = 0;
let session = null;      // page being created/edited
const cropper = new Cropper($('crop-canvas'), $('loupe'));

/* ---------------- helpers ---------------- */

function showView(name) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
}

let toastTimer;
function toast(msg, ms = 2200) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

function canvasToBlob(canvas, type = 'image/jpeg', q = 0.9) {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), type, q));
}

function scaledCanvas(source, maxSide) {
  const w = source.naturalWidth || source.width, h = source.naturalHeight || source.height;
  const s = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * s); c.height = Math.round(h * s);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, c.width, c.height);
  return c;
}

/** Decode an image File/Blob (EXIF orientation respected by the browser). */
function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('ເປີດຮູບບໍ່ໄດ້')); };
    img.src = url;
  });
}

async function blobToCanvas(blob, maxSide = Infinity) {
  return scaledCanvas(await loadImage(blob), maxSide);
}

/** Draw `image` centered/fitted into a stage canvas at device resolution. */
function drawFitted(canvas, image) {
  const dpr = window.devicePixelRatio || 1;
  const r = canvas.getBoundingClientRect();
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, r.width, r.height);
  if (!image) return;
  const pad = 20;
  const s = Math.min((r.width - pad * 2) / image.width, (r.height - pad * 2) / image.height);
  const w = image.width * s, h = image.height * s;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, (r.width - w) / 2, (r.height - h) / 2, w, h);
}

function ask(text, yesLabel = 'ແມ່ນ') {
  const dlg = $('confirm');
  $('confirm-text').textContent = text;
  $('confirm-yes').textContent = yesLabel;
  dlg.returnValue = '';
  dlg.showModal();
  return new Promise((resolve) => dlg.addEventListener('close', () => resolve(dlg.returnValue === 'yes'), { once: true }));
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

/* ---------------- home / grid ---------------- */

function renderGrid() {
  thumbUrls.forEach((u) => URL.revokeObjectURL(u));
  thumbUrls = [];
  const grid = $('grid');
  grid.innerHTML = '';
  pages.forEach((p, i) => {
    const li = document.createElement('li');
    li.dataset.id = p.id;
    const img = document.createElement('img');
    const url = URL.createObjectURL(p.thumb);
    thumbUrls.push(url);
    img.src = url;
    img.alt = `ໜ້າ ${i + 1}`;
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = i + 1;
    li.append(img, num);
    grid.appendChild(li);
  });
  const n = pages.length;
  $('empty').hidden = n > 0;
  $('reorder-hint').hidden = n < 1;
  $('btn-clear').hidden = n < 1;
  $('btn-export').disabled = n < 1;
  $('page-count').textContent = n ? `${n} ໜ້າ` : 'ຍັງບໍ່ມີໜ້າ';
}

function renumber() {
  [...$('grid').children].forEach((li, i) => {
    li.querySelector('.num').textContent = i + 1;
    li.querySelector('img').alt = `ໜ້າ ${i + 1}`;
  });
}

async function reloadPages() {
  pages = await store.getAllPages();
  renderGrid();
}

function setupSortable() {
  if (!window.Sortable) return;
  window.Sortable.create($('grid'), {
    animation: 160,
    forceFallback: true,     // pointer-based dragging: same behavior on touch and mouse
    fallbackTolerance: 4,
    delay: 180,
    delayOnTouchOnly: true,
    touchStartThreshold: 6,
    onStart: () => { dragging = true; },
    onEnd: async () => {
      lastDragEnd = Date.now();
      dragging = false;
      const ids = [...$('grid').children].map((li) => li.dataset.id);
      renumber();
      const byId = new Map(pages.map((p) => [p.id, p]));
      pages = ids.map((id, i) => Object.assign(byId.get(id), { order: i }));
      await store.saveOrder(ids);
    },
  });
}

let dragging = false, lastDragEnd = 0;
$('grid').addEventListener('click', (e) => {
  if (dragging || Date.now() - lastDragEnd < 350) return; // a drop is not a tap
  const li = e.target.closest('li');
  if (li) openPageSheet(li.dataset.id);
});

/* ---------------- page sheet ---------------- */

let sheetUrl;
function openPageSheet(id) {
  const idx = pages.findIndex((p) => p.id === id);
  if (idx < 0) return;
  const page = pages[idx];
  const dlg = $('page-sheet');
  $('page-sheet-title').textContent = `ໜ້າ ${idx + 1} / ${pages.length}`;
  if (sheetUrl) URL.revokeObjectURL(sheetUrl);
  sheetUrl = URL.createObjectURL(page.thumb);
  $('page-sheet-img').src = sheetUrl;
  dlg.returnValue = '';
  dlg.showModal();
  dlg.addEventListener('close', async () => {
    const action = dlg.returnValue;
    if (action === 'edit') editPage(page);
    else if (action === 'rotate') await rotatePage(page);
    else if (action === 'delete') {
      if (await ask(`ລຶບໜ້າ ${idx + 1} ແທ້ບໍ່?`, 'ລຶບ')) {
        await store.deletePage(page.id);
        await reloadPages();
        await store.saveOrder(pages.map((p) => p.id));
        toast('ລຶບແລ້ວ');
      }
    }
  }, { once: true });
}

async function rotatePage(page) {
  const processed = rotateCanvas(await blobToCanvas(page.processed), 90);
  page.rotation = ((page.rotation || 0) + 90) % 360;
  page.processed = await canvasToBlob(processed, 'image/jpeg', PAGE_JPEG);
  page.thumb = await canvasToBlob(scaledCanvas(processed, THUMB_SIDE), 'image/jpeg', 0.75);
  page.width = processed.width; page.height = processed.height;
  await store.putPage(page);
  await reloadPages();
}

$('btn-clear').addEventListener('click', async () => {
  if (await ask(`ລຶບທັງໝົດ ${pages.length} ໜ້າ ແທ້ບໍ່?`, 'ລຶບທັງໝົດ')) {
    await store.clearPages();
    await reloadPages();
  }
});

/* ---------------- capture → crop ---------------- */

function onFilesChosen(e) {
  const files = [...e.target.files].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
  e.target.value = '';
  if (!files.length) return;
  queue = files;
  queueTotal = files.length;
  processNext();
}
$('input-camera').addEventListener('change', onFilesChosen);
$('input-gallery').addEventListener('change', onFilesChosen);

async function processNext() {
  const file = queue.shift();
  if (!file) { session = null; showView('home'); return; }
  const n = queueTotal - queue.length;
  $('queue-info').textContent = queueTotal > 1 ? `(${n}/${queueTotal})` : '';
  showView('crop');
  setCropBusy(true, 'ກຳລັງເປີດຮູບ…');
  try {
    const source = await blobToCanvas(file, MAX_SOURCE_SIDE);
    session = {
      id: null,
      source,
      original: await canvasToBlob(source, 'image/jpeg', PAGE_JPEG),
      corners: fullCorners(source.width, source.height),
      filter: localStorage.getItem('lastFilter') || 'enhance',
      rotation: 0,
    };
    cropper.setImage(source, session.corners);
    await autoDetect();
  } catch (err) {
    console.error(err);
    toast(err.message || 'ເກີດຂໍ້ຜິດພາດ');
    setCropBusy(false);
    processNext();
  }
}

async function editPage(page) {
  queue = []; queueTotal = 1;
  $('queue-info').textContent = '';
  showView('crop');
  setCropBusy(true, 'ກຳລັງເປີດຮູບ…');
  const source = await blobToCanvas(page.original);
  session = {
    id: page.id,
    order: page.order,
    created: page.created,
    source,
    original: page.original,
    corners: page.corners,
    filter: page.filter,
    rotation: page.rotation || 0,
  };
  cropper.setImage(source, page.corners);
  setCropBusy(false);
  ensureOpenCV();
}

function setCropBusy(on, text) {
  $('crop-busy').hidden = !on;
  if (text) $('crop-busy-text').textContent = text;
  $('crop-next').disabled = on;
}

async function ensureOpenCV() {
  if (isOpenCVReady()) return;
  setCropBusy(true, 'ກຳລັງໂຫຼດເຄື່ອງມືສະແກນ… (ຄັ້ງທຳອິດອາດໃຊ້ເວລາ)');
  try {
    await loadOpenCV();
  } finally {
    setCropBusy(false);
  }
}

async function autoDetect() {
  await ensureOpenCV();
  setCropBusy(true, 'ກຳລັງຊອກຂອບ…');
  await nextFrame();
  try {
    const found = detectCorners(session.source);
    if (found) {
      session.corners = found;
    } else {
      session.corners = fullCorners(session.source.width, session.source.height);
      toast('ຊອກຂອບບໍ່ເຫັນ — ລາກມຸມເອງໄດ້');
    }
    cropper.setCorners(session.corners);
  } finally {
    setCropBusy(false);
  }
}

$('crop-auto').addEventListener('click', () => session && autoDetect());
$('crop-full').addEventListener('click', () => {
  if (!session) return;
  session.corners = fullCorners(session.source.width, session.source.height);
  cropper.setCorners(session.corners);
});
$('crop-cancel').addEventListener('click', () => {
  queue = []; session = null;
  showView('home');
});
$('crop-next').addEventListener('click', async () => {
  if (!session) return;
  await ensureOpenCV();
  session.corners = cropper.getCorners();
  setCropBusy(true, 'ກຳລັງດັດໃຫ້ຊື່…');
  await nextFrame();
  try {
    session.warped = warpToCanvas(session.source, session.corners);
    session.filtered = {};
    showView('filter');
    await renderFilter();
  } catch (err) {
    console.error(err);
    toast('ດັດຮູບບໍ່ສຳເລັດ');
  } finally {
    setCropBusy(false);
  }
});

/* ---------------- filter ---------------- */

function getFiltered(name) {
  if (!session.filtered[name]) session.filtered[name] = applyFilter(session.warped, name);
  return session.filtered[name];
}

async function renderFilter() {
  document.querySelectorAll('#filter-chips .chip').forEach((c) =>
    c.setAttribute('aria-checked', String(c.dataset.filter === session.filter)));
  const cached = session.filtered[session.filter];
  if (!cached) { $('filter-busy').hidden = false; await nextFrame(); }
  try {
    drawFitted($('filter-canvas'), rotateCanvas(getFiltered(session.filter), session.rotation));
  } finally {
    $('filter-busy').hidden = true;
  }
}

$('filter-chips').addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (!chip || !session) return;
  session.filter = chip.dataset.filter;
  renderFilter();
});
$('filter-rotate').addEventListener('click', () => {
  if (!session) return;
  session.rotation = (session.rotation + 90) % 360;
  renderFilter();
});
$('filter-back').addEventListener('click', () => {
  showView('crop');
  cropper.layout();
});

$('filter-save').addEventListener('click', async () => {
  if (!session) return;
  const btn = $('filter-save');
  btn.disabled = true;
  try {
    const processed = rotateCanvas(copyCanvas(getFiltered(session.filter)), session.rotation);
    const isNew = !session.id;
    const page = {
      id: session.id || store.newId(),
      order: isNew ? (pages.length ? Math.max(...pages.map((p) => p.order)) + 1 : 0) : session.order,
      created: session.created || Date.now(),
      original: session.original,
      corners: session.corners,
      filter: session.filter,
      rotation: session.rotation,
      processed: await canvasToBlob(processed, 'image/jpeg', PAGE_JPEG),
      thumb: await canvasToBlob(scaledCanvas(processed, THUMB_SIDE), 'image/jpeg', 0.75),
      width: processed.width,
      height: processed.height,
    };
    await store.putPage(page);
    localStorage.setItem('lastFilter', session.filter);
    await reloadPages();
    toast(isNew ? `ບັນທຶກໜ້າ ${pages.findIndex((p) => p.id === page.id) + 1} ແລ້ວ` : 'ແກ້ໄຂແລ້ວ');
    session = null;
    processNext();
  } catch (err) {
    console.error(err);
    toast('ບັນທຶກບໍ່ສຳເລັດ');
  } finally {
    btn.disabled = false;
  }
});

/* ---------------- export ---------------- */

function defaultName() {
  const d = new Date();
  const z = (n) => String(n).padStart(2, '0');
  return `Scan_${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}`;
}

$('btn-export').addEventListener('click', () => {
  if (!pages.length) return;
  $('export-name').value = defaultName();
  $('export-status').textContent = `${pages.length} ໜ້າ`;
  const share = $('export-share');
  share.hidden = !(navigator.canShare && navigator.canShare({ files: [new File([''], 'x.pdf', { type: 'application/pdf' })] }));
  $('export-download').classList.toggle('primary', share.hidden);
  $('export-sheet').showModal();
});

async function makePdfFile() {
  const form = $('export-form');
  const size = form.elements.size.value;
  const quality = form.elements.quality.value;
  const name = ($('export-name').value.trim() || defaultName()).replace(/[\\/:*?"<>|]+/g, '_');
  const status = $('export-status');
  const blob = await buildPdf(pages.map((p) => p.processed), {
    size, quality,
    onProgress: (i, n) => { status.textContent = i < n ? `ກຳລັງສ້າງ… ໜ້າ ${i + 1}/${n}` : 'ສຳເລັດ'; },
  });
  const mb = (blob.size / 1024 / 1024).toFixed(blob.size > 1024 * 1024 ? 1 : 2);
  status.textContent = `ສຳເລັດ · ${pages.length} ໜ້າ · ${mb} MB`;
  return new File([blob], `${name}.pdf`, { type: 'application/pdf' });
}

async function runExport(mode) {
  const buttons = [$('export-share'), $('export-download')];
  buttons.forEach((b) => (b.disabled = true));
  let done = false;
  try {
    const file = await makePdfFile();
    if (mode === 'share') {
      try {
        await navigator.share({ files: [file], title: file.name });
        done = true;
      } catch (err) {
        if (err.name !== 'AbortError') { console.error(err); toast('ແບ່ງປັນບໍ່ໄດ້ — ລອງດາວໂຫຼດແທນ'); }
      }
    } else {
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url; a.download = file.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      toast(`ດາວໂຫຼດ ${file.name}`);
      done = true;
    }
  } catch (err) {
    console.error(err);
    $('export-status').textContent = 'ສ້າງ PDF ບໍ່ສຳເລັດ';
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
  if (done) {
    $('export-sheet').close();
    if (await ask('ສົ່ງອອກແລ້ວ. ລ້າງໜ້າທັງໝົດ ເພື່ອເລີ່ມສະແກນຊຸດໃໝ່ບໍ່?', 'ລ້າງ')) {
      await store.clearPages();
      await reloadPages();
    }
  }
}
$('export-share').addEventListener('click', () => runExport('share'));
$('export-download').addEventListener('click', () => runExport('download'));

/* ---------------- boot ---------------- */

window.addEventListener('resize', () => {
  if ($('view-filter').classList.contains('active') && session?.warped) renderFilter();
});

async function boot() {
  await reloadPages();
  setupSortable();
  store.requestPersistence();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
  }
  // Warm up OpenCV in the background so the first scan is fast.
  const warm = () => loadOpenCV().catch((e) => console.warn(e));
  if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 3000 });
  else setTimeout(warm, 1500);
}

// Sortable and jsPDF are deferred classic scripts; module scripts run after them.
boot();

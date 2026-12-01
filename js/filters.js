// Image filters for scanned pages (operate on canvases, return new canvases).

export const FILTERS = ['original', 'enhance', 'gray', 'bw'];

/**
 * Estimate the paper background (lighting/shadows) of a single-channel Mat and
 * divide it out, so the page becomes evenly white. Done at reduced size for speed.
 */
function flattenIllumination(cv, ch) {
  const small = new cv.Mat();
  const f = 0.25;
  cv.resize(ch, small, new cv.Size(Math.max(1, Math.round(ch.cols * f)), Math.max(1, Math.round(ch.rows * f))), 0, 0, cv.INTER_AREA);
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(7, 7));
  cv.dilate(small, small, kernel); // remove dark text strokes
  cv.medianBlur(small, small, 15);
  const bg = new cv.Mat();
  cv.resize(small, bg, new cv.Size(ch.cols, ch.rows), 0, 0, cv.INTER_LINEAR);
  const out = new cv.Mat();
  cv.divide(ch, bg, out, 255); // out = ch / bg * 255
  small.delete(); kernel.delete(); bg.delete();
  return out;
}

/** Stretch contrast so the darkest ~1% maps to black and paper to white. */
function stretch(cv, ch, lowPct = 0.01, highPct = 0.9) {
  const hist = new Uint32Array(256);
  const d = ch.data;
  const step = Math.max(1, Math.floor(d.length / 200000));
  let n = 0;
  for (let i = 0; i < d.length; i += step) { hist[d[i]]++; n++; }
  let acc = 0, lo = 0, hi = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * lowPct) { lo = v; break; } }
  acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * highPct) { hi = v; break; } }
  if (hi - lo < 20) return;
  const alpha = 255 / (hi - lo);
  ch.convertTo(ch, -1, alpha, -lo * alpha);
}

/** Unsharp mask in place: crisper text edges without visible halos. */
function sharpen(cv, mat, amount = 0.6, sigma = 1.2) {
  const blurred = new cv.Mat();
  cv.GaussianBlur(mat, blurred, new cv.Size(0, 0), sigma);
  cv.addWeighted(mat, 1 + amount, blurred, -amount, 0, mat);
  blurred.delete();
}

function grayFlat(cv, src) {
  const gray = new cv.Mat();
  cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
  const flat = flattenIllumination(cv, gray);
  gray.delete();
  return flat;
}

/** Apply a filter by name to `canvas`; returns a new canvas. */
export function applyFilter(canvas, filter) {
  if (filter === 'original') return copyCanvas(canvas);
  const cv = window.cv;
  const src = cv.imread(canvas);
  const out = document.createElement('canvas');

  if (filter === 'enhance') {
    const planes = new cv.MatVector();
    cv.split(src, planes);
    const merged = new cv.MatVector();
    for (let i = 0; i < 3; i++) {
      const p = planes.get(i);
      const flat = flattenIllumination(cv, p);
      stretch(cv, flat, 0.005, 0.95);
      merged.push_back(flat);
      flat.delete(); p.delete();
    }
    const alpha = planes.get(3);
    merged.push_back(alpha);
    alpha.delete();
    const dst = new cv.Mat();
    cv.merge(merged, dst);
    sharpen(cv, dst);
    cv.imshow(out, dst);
    planes.delete(); merged.delete(); dst.delete();
  } else if (filter === 'gray') {
    const g = grayFlat(cv, src);
    stretch(cv, g, 0.01, 0.9);
    sharpen(cv, g);
    cv.imshow(out, g);
    g.delete();
  } else if (filter === 'bw') {
    // Lighting is already flattened, so one global threshold works and keeps
    // bold/large text solid (adaptive thresholds hollow out thick strokes).
    const g = grayFlat(cv, src);
    const bw = new cv.Mat();
    let t = cv.threshold(g, bw, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
    t = Math.max(110, Math.min(215, t));
    cv.threshold(g, bw, t, 255, cv.THRESH_BINARY);
    cv.medianBlur(bw, bw, 3); // remove salt-and-pepper speckles
    cv.imshow(out, bw);
    g.delete(); bw.delete();
  } else {
    src.delete();
    return copyCanvas(canvas);
  }
  src.delete();
  return out;
}

export function copyCanvas(canvas) {
  const c = document.createElement('canvas');
  c.width = canvas.width; c.height = canvas.height;
  c.getContext('2d').drawImage(canvas, 0, 0);
  return c;
}

/** Rotate a canvas clockwise by 0/90/180/270 degrees. */
export function rotateCanvas(canvas, deg) {
  deg = ((deg % 360) + 360) % 360;
  if (!deg) return canvas;
  const c = document.createElement('canvas');
  const swap = deg === 90 || deg === 270;
  c.width = swap ? canvas.height : canvas.width;
  c.height = swap ? canvas.width : canvas.height;
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return c;
}

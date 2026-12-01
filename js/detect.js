// OpenCV.js loading, document edge detection and perspective correction.

let cvPromise;

/** Lazily load vendor/opencv.js and resolve with the ready `cv` object. */
export function loadOpenCV() {
  if (cvPromise) return cvPromise;
  cvPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'vendor/opencv.js';
    script.async = true;
    script.onerror = () => { cvPromise = null; reject(new Error('ໂຫຼດ OpenCV ບໍ່ສຳເລັດ')); };
    script.onload = () => {
      const cv = window.cv;
      if (cv?.Mat) return resolve(cv);
      if (typeof cv?.then === 'function') {
        // Emscripten module is thenable; drop `then` so awaiting it doesn't loop forever.
        cv.then((mod) => { delete mod.then; window.cv = mod; resolve(mod); });
      } else if (cv) {
        cv.onRuntimeInitialized = () => resolve(cv);
      } else {
        reject(new Error('OpenCV ບໍ່ພ້ອມ'));
      }
    };
    document.head.appendChild(script);
  });
  return cvPromise;
}

export function isOpenCVReady() {
  return !!window.cv?.Mat;
}

/** Order 4 points as top-left, top-right, bottom-right, bottom-left. */
export function orderCorners(pts) {
  const bySum = [...pts].sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]));
  const byDiff = [...pts].sort((a, b) => (a[1] - a[0]) - (b[1] - b[0]));
  const tl = bySum[0], br = bySum[3];
  const tr = byDiff[0], bl = byDiff[3];
  // Degenerate cases (same point picked twice) fall back to angle sort around centroid.
  const uniq = new Set([tl, tr, br, bl]);
  if (uniq.size === 4) return [tl, tr, br, bl];
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4;
  const cy = pts.reduce((s, p) => s + p[1], 0) / 4;
  const sorted = [...pts].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  // atan2 order starts near -PI (left); rotate so the top-left-most point is first.
  let start = 0, best = Infinity;
  sorted.forEach((p, i) => { const s = p[0] + p[1]; if (s < best) { best = s; start = i; } });
  return [0, 1, 2, 3].map((k) => sorted[(start + k) % 4]);
}

export function fullCorners(w, h, inset = 0) {
  const dx = w * inset, dy = h * inset;
  return [[dx, dy], [w - dx, dy], [w - dx, h - dy], [dx, h - dy]];
}

function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

/** Find the largest convex quadrilateral among contours in a binary Mat. */
function bestQuad(cv, edges, minArea) {
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  cv.findContours(edges, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
  let best = null, bestArea = minArea;
  for (let i = 0; i < contours.size(); i++) {
    const c = contours.get(i);
    const area = cv.contourArea(c);
    if (area > bestArea) {
      const peri = cv.arcLength(c, true);
      for (const eps of [0.02, 0.03, 0.05]) {
        const approx = new cv.Mat();
        cv.approxPolyDP(c, approx, eps * peri, true);
        if (approx.rows === 4 && cv.isContourConvex(approx)) {
          const pts = [];
          for (let k = 0; k < 4; k++) pts.push([approx.data32S[k * 2], approx.data32S[k * 2 + 1]]);
          const a = polygonArea(pts);
          if (a > bestArea) { best = pts; bestArea = a; }
          approx.delete();
          break;
        }
        approx.delete();
      }
    }
    c.delete();
  }
  contours.delete(); hierarchy.delete();
  return best;
}

/**
 * Detect the document's 4 corners in a canvas. Returns corners in canvas pixel
 * coordinates, or null when nothing convincing is found.
 */
export function detectCorners(canvas) {
  const cv = window.cv;
  const maxSide = 600;
  const scale = Math.min(1, maxSide / Math.max(canvas.width, canvas.height));
  const src = cv.imread(canvas);
  const small = new cv.Mat();
  cv.resize(src, small, new cv.Size(Math.round(src.cols * scale), Math.round(src.rows * scale)), 0, 0, cv.INTER_AREA);
  src.delete();

  const gray = new cv.Mat();
  cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY);
  cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
  const minArea = small.cols * small.rows * 0.15;
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));

  let quad = null;
  // Pass 1: Canny edges (works on most backgrounds).
  for (const [lo, hi] of [[30, 100], [60, 180], [10, 50]]) {
    const edges = new cv.Mat();
    cv.Canny(gray, edges, lo, hi);
    cv.dilate(edges, edges, kernel);
    quad = bestQuad(cv, edges, minArea);
    edges.delete();
    if (quad) break;
  }
  // Pass 2: Otsu threshold of a closed image (bright paper on darker table).
  if (!quad) {
    const bin = new cv.Mat();
    cv.morphologyEx(gray, bin, cv.MORPH_CLOSE, kernel, new cv.Point(-1, -1), 3);
    cv.threshold(bin, bin, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
    quad = bestQuad(cv, bin, minArea);
    bin.delete();
  }
  gray.delete(); small.delete(); kernel.delete();
  if (!quad) return null;
  const pts = orderCorners(quad.map(([x, y]) => [x / scale, y / scale]));
  // Edges were dilated, so the contour sits slightly outside the paper; pull in a little.
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4;
  const cy = pts.reduce((s, p) => s + p[1], 0) / 4;
  const k = 0.008;
  return pts.map(([x, y]) => [x + (cx - x) * k, y + (cy - y) * k]);
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Estimate the real width/height ratio of a rectangle photographed in perspective
 * (Zhang & He, "Whiteboard scanning and image enhancement"). Assumes the principal
 * point is the image center. Returns null if the geometry is degenerate.
 */
function estimateAspect(corners, imgW, imgH) {
  const [tl, tr, br, bl] = corners;
  const u0 = imgW / 2, v0 = imgH / 2;
  const m1 = [tl[0], tl[1], 1], m2 = [tr[0], tr[1], 1], m3 = [bl[0], bl[1], 1], m4 = [br[0], br[1], 1];
  const c14 = cross(m1, m4);
  const k2 = dot(c14, m3) / dot(cross(m2, m4), m3);
  const k3 = dot(c14, m2) / dot(cross(m3, m4), m2);
  if (!isFinite(k2) || !isFinite(k3)) return null;
  const n2 = m2.map((v, i) => k2 * v - m1[i]);
  const n3 = m3.map((v, i) => k3 * v - m1[i]);

  let ratio2;
  const parallel = Math.abs(n2[2]) < 1e-6 || Math.abs(n3[2]) < 1e-6;
  const f2 = parallel ? -1 : -(
    (n2[0] * n3[0] - (n2[0] * n3[2] + n2[2] * n3[0]) * u0 + n2[2] * n3[2] * u0 * u0) +
    (n2[1] * n3[1] - (n2[1] * n3[2] + n2[2] * n3[1]) * v0 + n2[2] * n3[2] * v0 * v0)
  ) / (n2[2] * n3[2]);

  if (f2 > 0) {
    // n^T (A^-T A^-1) n with A = [[f,0,u0],[0,f,v0],[0,0,1]]
    const q = (n) => {
      const x = (n[0] - u0 * n[2]) / Math.sqrt(f2);
      const y = (n[1] - v0 * n[2]) / Math.sqrt(f2);
      return x * x + y * y + n[2] * n[2];
    };
    ratio2 = q(n2) / q(n3);
  } else {
    // Sides (nearly) parallel: affine case.
    ratio2 = (n2[0] ** 2 + n2[1] ** 2) / (n3[0] ** 2 + n3[1] ** 2);
  }
  const r = Math.sqrt(ratio2);
  return isFinite(r) && r > 0.1 && r < 10 ? r : null;
}

/** Warp the quadrilateral `corners` of `canvas` to a flat rectangle canvas. */
export function warpToCanvas(canvas, corners, maxSide = 3200, minSide = 2480) {
  const cv = window.cv;
  const [tl, tr, br, bl] = corners;
  let w = Math.max(dist(tl, tr), dist(bl, br));
  let h = Math.max(dist(tl, bl), dist(tr, br));
  const aspect = estimateAspect(corners, canvas.width, canvas.height);
  if (aspect) {
    // Keep the larger measured side, derive the other from the true aspect ratio.
    if (w / h > aspect) h = w / aspect; else w = h * aspect;
  }
  // Cap huge pages; upscale small ones to ≥ A4 @ ~210 dpi (long side) so later
  // filters (esp. B&W thresholding) produce smooth letter edges.
  const long = Math.max(w, h);
  const s = long > maxSide ? maxSide / long : long < minSide ? minSide / long : 1;
  w = Math.max(1, Math.round(w * s));
  h = Math.max(1, Math.round(h * s));

  const src = cv.imread(canvas);
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, corners.flat());
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w, 0, w, h, 0, h]);
  const M = cv.getPerspectiveTransform(from, to);
  const dst = new cv.Mat();
  cv.warpPerspective(src, dst, M, new cv.Size(w, h), cv.INTER_CUBIC, cv.BORDER_REPLICATE);
  const out = document.createElement('canvas');
  cv.imshow(out, dst);
  src.delete(); from.delete(); to.delete(); M.delete(); dst.delete();
  return out;
}

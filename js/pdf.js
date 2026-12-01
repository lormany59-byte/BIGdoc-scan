// Build a PDF from processed page images with jsPDF.

export const QUALITY = {
  // maxSide 1754 ≈ A4 at 150 dpi, 2480 ≈ 210 dpi, 3200 ≈ 275 dpi
  low:    { maxSide: 1754, jpeg: 0.75 },
  medium: { maxSide: 2480, jpeg: 0.85 },
  high:   { maxSide: 3200, jpeg: 0.93 },
};

const A4 = [210, 297]; // mm

async function blobToCanvas(blob, maxSide) {
  const bmp = await createImageBitmap(blob);
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c;
}

/**
 * @param {Blob[]} images processed page images in order
 * @param {{size: 'a4'|'fit', quality: 'low'|'medium'|'high', onProgress?: (i:number,n:number)=>void}} opts
 * @returns {Promise<Blob>}
 */
export async function buildPdf(images, { size = 'a4', quality = 'medium', onProgress } = {}) {
  const { jsPDF } = window.jspdf;
  const q = QUALITY[quality] || QUALITY.medium;
  let doc = null;

  for (let i = 0; i < images.length; i++) {
    onProgress?.(i, images.length);
    const canvas = await blobToCanvas(images[i], q.maxSide);
    const landscape = canvas.width > canvas.height;
    let pw, ph;
    if (size === 'a4') {
      [pw, ph] = landscape ? [A4[1], A4[0]] : A4;
    } else {
      pw = landscape ? A4[1] : A4[0];
      ph = pw * (canvas.height / canvas.width);
    }
    const orientation = pw > ph ? 'l' : 'p';
    if (!doc) doc = new jsPDF({ orientation, unit: 'mm', format: [pw, ph], compress: true });
    else doc.addPage([pw, ph], orientation);

    // Fit image inside the page, centered.
    const s = Math.min(pw / canvas.width, ph / canvas.height);
    const w = canvas.width * s, h = canvas.height * s;
    const dataUrl = canvas.toDataURL('image/jpeg', q.jpeg);
    doc.addImage(dataUrl, 'JPEG', (pw - w) / 2, (ph - h) / 2, w, h, undefined, 'NONE');
    // Let the UI breathe between pages.
    await new Promise((r) => setTimeout(r, 0));
  }
  onProgress?.(images.length, images.length);
  return doc.output('blob');
}

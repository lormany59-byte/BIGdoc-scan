// Interactive 4-corner crop editor drawn on a canvas, with a magnifier loupe.

export class Cropper {
  constructor(canvas, loupe) {
    this.canvas = canvas;
    this.loupe = loupe;
    this.ctx = canvas.getContext('2d');
    this.lctx = loupe.getContext('2d');
    this.image = null;       // source canvas
    this.corners = null;     // in image pixel coords [tl, tr, br, bl]
    this.drag = -1;
    this.grabOffset = [0, 0];

    canvas.addEventListener('pointerdown', (e) => this.onDown(e));
    canvas.addEventListener('pointermove', (e) => this.onMove(e));
    canvas.addEventListener('pointerup', (e) => this.onUp(e));
    canvas.addEventListener('pointercancel', (e) => this.onUp(e));
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(canvas);
  }

  setImage(image, corners) {
    this.image = image;
    this.corners = corners.map((p) => [...p]);
    this.layout();
  }

  setCorners(corners) {
    this.corners = corners.map((p) => [...p]);
    this.draw();
  }

  getCorners() {
    return this.corners.map((p) => [...p]);
  }

  layout() {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.dpr = dpr;
    this.cssW = rect.width; this.cssH = rect.height;
    if (this.image) {
      const pad = 24;
      const s = Math.min((rect.width - pad * 2) / this.image.width, (rect.height - pad * 2) / this.image.height);
      this.scale = s;
      this.ox = (rect.width - this.image.width * s) / 2;
      this.oy = (rect.height - this.image.height * s) / 2;
    }
    this.draw();
  }

  toScreen([x, y]) { return [this.ox + x * this.scale, this.oy + y * this.scale]; }
  toImage([x, y]) { return [(x - this.ox) / this.scale, (y - this.oy) / this.scale]; }

  draw() {
    const { ctx, image, corners } = this;
    if (!image || !corners || !this.scale) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.cssW, this.cssH);
    ctx.drawImage(image, this.ox, this.oy, image.width * this.scale, image.height * this.scale);

    const pts = corners.map((p) => this.toScreen(p));
    // Dim outside the selection.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, this.cssW, this.cssH);
    ctx.moveTo(...pts[0]); pts.slice(1).forEach((p) => ctx.lineTo(...p)); ctx.closePath();
    ctx.fillStyle = 'rgba(0,0,0,.5)';
    ctx.fill('evenodd');
    ctx.restore();

    ctx.beginPath();
    ctx.moveTo(...pts[0]); pts.slice(1).forEach((p) => ctx.lineTo(...p)); ctx.closePath();
    ctx.lineWidth = 2; ctx.strokeStyle = '#3b82f6'; ctx.stroke();

    pts.forEach((p, i) => {
      ctx.beginPath();
      ctx.arc(p[0], p[1], this.drag === i ? 14 : 11, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(59,130,246,.25)'; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
    });
  }

  pointerPos(e) {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  onDown(e) {
    if (!this.corners) return;
    const p = this.pointerPos(e);
    let best = -1, bestD = 44; // generous touch radius (px)
    this.corners.forEach((c, i) => {
      const s = this.toScreen(c);
      const d = Math.hypot(s[0] - p[0], s[1] - p[1]);
      if (d < bestD) { bestD = d; best = i; }
    });
    if (best < 0) return;
    this.drag = best;
    const s = this.toScreen(this.corners[best]);
    this.grabOffset = [s[0] - p[0], s[1] - p[1]];
    this.canvas.setPointerCapture(e.pointerId);
    this.onMove(e);
  }

  onMove(e) {
    if (this.drag < 0) return;
    e.preventDefault();
    const p = this.pointerPos(e);
    let [x, y] = this.toImage([p[0] + this.grabOffset[0], p[1] + this.grabOffset[1]]);
    x = Math.max(0, Math.min(this.image.width, x));
    y = Math.max(0, Math.min(this.image.height, y));
    this.corners[this.drag] = [x, y];
    this.draw();
    this.drawLoupe(this.toScreen([x, y]), [x, y]);
  }

  onUp() {
    if (this.drag < 0) return;
    this.drag = -1;
    this.loupe.hidden = true;
    this.draw();
  }

  drawLoupe(screenPt, imgPt) {
    const L = this.loupe, size = L.width, zoom = 2.5;
    // Place the loupe away from the finger: top-left, or top-right if finger is there.
    const left = screenPt[0] < this.cssW / 2 ? this.cssW - size - 16 : 16;
    L.style.left = left + 'px';
    L.style.top = '16px';
    L.hidden = false;
    const ctx = this.lctx;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, size, size);
    const srcSize = size / (zoom * this.scale);
    ctx.drawImage(this.image, imgPt[0] - srcSize / 2, imgPt[1] - srcSize / 2, srcSize, srcSize, 0, 0, size, size);
    ctx.strokeStyle = '#3b82f6'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(size / 2, size / 2 - 14); ctx.lineTo(size / 2, size / 2 + 14);
    ctx.moveTo(size / 2 - 14, size / 2); ctx.lineTo(size / 2 + 14, size / 2);
    ctx.stroke();
  }
}

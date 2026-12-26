/**
 * The left-hand side: the picture printed edge to edge, a smoked record over it with the recording
 * wound round, and the cut pulled out as a slice. Click the grooves to drop the needle, drag along
 * them to cut, click the slice to hear it, click the label to see the whole picture.
 */
import type { Station } from '../app/station.ts';
import type { Picture } from '../app/artwork.ts';
import { peaks } from '../audio/analyse.ts';
import { STEMS, type Stem } from '../stems/stems.ts';
import { h } from './dom.ts';
import { FACING, wind, type Wind } from './wind.ts';

const TAU = Math.PI * 2;
const CREAM = '#f3ecdc';
const BLACK = '#14130f';
/** the stem inks again, light enough for a dark record */
const ON_BLACK: Record<Stem, string> = { drums: '#ff8f62', bass: '#74c8ea', vocals: '#f295c5', other: '#86d99f' };
const FINE = 6000;
const still = matchMedia('(prefers-reduced-motion: reduce)');
const ease = (x: number): number => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;

interface Shape {
  w: number;
  h: number;
  x: number;
  y: number;
  /** edge, outer and inner limits of the grooves, label */
  R: number;
  outer: number;
  inner: number;
  label: number;
}

export class RecordView {
  readonly el: HTMLElement;
  private canvas = h('canvas', {});
  private pic: Picture | null = null;
  private print: { key: string; canvas: OffscreenCanvas } | null = null;
  private frame = 0;
  /** when the record began to slide out of the sleeve, and the slice out of the record */
  private slid = 0;
  private cutAt = 0;
  private cutKey = '';
  /** while a cut is being drawn the winding holds still under the pointer */
  private held: Wind | null = null;
  private over: { key: object; data: Float32Array[] } | null = null;
  private bars: { key: string; of: object; rows: { inside: Float32Array; before: Float32Array; after: Float32Array }[] } | null = null;

  constructor(private st: Station, private act: { look(): void }) {
    this.el = h('div', { class: 'record', role: 'img', 'aria-label': 'The record. Drag along the grooves to cut, or use the straight waveform with the keyboard.' }, this.canvas);
    new ResizeObserver(() => this.draw()).observe(this.el);
    this.canvas.addEventListener('pointerdown', (e) => this.down(e));
    this.canvas.addEventListener('pointermove', (e) => {
      if (!e.buttons) this.canvas.style.cursor = { label: this.pic?.art ? 'zoom-in' : '', slice: 'pointer', groove: 'crosshair', out: '' }[this.where(e).on];
    });
  }

  show(p: Picture | null): void {
    if (p === this.pic) return;
    this.pic = p;
    this.draw();
  }

  /** a different recording is on: let it slide out again */
  landed(): void {
    this.slid = this.cutAt = performance.now();
    this.draw();
  }

  draw(): void {
    cancelAnimationFrame(this.frame);
    const now = performance.now();
    this.paint(now);
    const moving = !still.matches && this.st.loaded && (now - this.slid < 700 || now - this.cutAt < 300);
    if (this.st.deck.playing || moving) this.frame = requestAnimationFrame(() => this.draw());
  }

  private shape(): Shape {
    const { clientWidth: w, clientHeight: hh } = this.el;
    const R = Math.min(w * 0.445, hh * 0.44);
    return { w, h: hh, x: w * 0.485, y: hh * 0.5, R, outer: R * 0.955, inner: R * 0.44, label: R * 0.38 };
  }

  private wound(): Wind {
    const { st } = this;
    return this.held ?? wind(st.loaded?.audio.duration ?? 1, st.cut.start, st.cut.end);
  }

  private pull(w: Wind, s: Shape): number {
    if (this.held) return 0;
    const open = still.matches ? 1 : ease((performance.now() - this.cutAt) / 300);
    // most of a record cannot be pulled out of itself
    return s.R * 0.1 * open * Math.max(0, Math.min(1, (3.6 - (w.to - w.from)) / 1.2));
  }

  private where(e: { clientX: number; clientY: number }): { on: 'label' | 'slice' | 'groove' | 'out'; t: number } {
    if (!this.st.loaded) return { on: 'out', t: 0 };
    const b = this.canvas.getBoundingClientRect();
    const s = this.shape();
    const w = this.wound();
    const [x, y] = [e.clientX - b.left - s.x, e.clientY - b.top - s.y];
    const p = this.pull(w, s);
    const [sx, sy] = [x - Math.cos(FACING) * p, y - Math.sin(FACING) * p];
    const inSlice = (a: number): boolean => ((((a - w.from) % TAU) + TAU) % TAU) <= w.to - w.from;
    if (Math.hypot(x, y) < s.label) return { on: 'label', t: 0 };
    const sr = Math.hypot(sx, sy);
    if (!this.held && sr > s.label && sr < s.R && inSlice(Math.atan2(sy, sx))) return { on: 'slice', t: w.timeAt(Math.atan2(sy, sx)) };
    return { on: Math.hypot(x, y) < s.R ? 'groove' : 'out', t: w.timeAt(Math.atan2(y, x)) };
  }

  private down(e: PointerEvent): void {
    if (e.button) return;
    const at = this.where(e);
    if (at.on === 'label') return this.act.look();
    if (at.on === 'out') return;
    const { st } = this;
    const from = this.wound();
    const [x0, y0] = [e.clientX, e.clientY];
    this.canvas.setPointerCapture(e.pointerId);
    let moved = false;
    const move = (m: PointerEvent): void => {
      if (!moved && Math.hypot(m.clientX - x0, m.clientY - y0) < 5) return;
      moved = true;
      this.held = from;
      const { t } = this.where(m);
      st.setCut({ start: Math.min(at.t, t), end: Math.max(at.t, t) });
    };
    const up = (): void => {
      this.canvas.removeEventListener('pointermove', move);
      this.canvas.removeEventListener('pointerup', up);
      this.canvas.removeEventListener('pointercancel', up);
      this.held = null;
      if (moved) {
        this.cutAt = performance.now();
        st.setCut({}, true);
      } else if (at.on === 'groove') void st.playFrom(at.t);
      else if (st.deck.playing?.what === 'cut') st.stop();
      else void st.playCut();
    };
    this.canvas.addEventListener('pointermove', move);
    this.canvas.addEventListener('pointerup', up);
    this.canvas.addEventListener('pointercancel', up);
  }

  /** The picture, filling the sheet. Small ones are printed in dots, which suits them better than a blur. */
  private sleeve(s: Shape, dpr: number): OffscreenCanvas | null {
    const p = this.pic;
    if (!p) return null;
    const key = `${p.src}|${s.w}|${s.h}|${dpr}`;
    if (this.print?.key === key) return this.print.canvas;
    const c = new OffscreenCanvas(Math.max(1, Math.round(s.w * dpr)), Math.max(1, Math.round(s.h * dpr)));
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    const k = Math.max(s.w / p.width, s.h / p.height);
    const [dw, dh] = [p.width * k, p.height * k];
    const [dx, dy] = [(s.w - dw) / 2, (s.h - dh) / 2];
    if (k * dpr < 4 || s.w < 60) {
      g.imageSmoothingQuality = 'high';
      g.drawImage(p.image, dx, dy, dw, dh);
    } else {
      const step = 6;
      const [cols, rows] = [Math.ceil(s.w / step) + 1, Math.ceil(s.h / step) + 1];
      const small = new OffscreenCanvas(cols, rows);
      const sg = small.getContext('2d')!;
      sg.imageSmoothingQuality = 'high';
      sg.drawImage(p.image, dx / step, dy / step, dw / step, dh / step);
      const px = sg.getImageData(0, 0, cols, rows).data;
      g.fillStyle = p.palette.paper;
      g.fillRect(0, 0, s.w, s.h);
      for (let j = 0; j < rows; j++)
        for (let i = 0; i < cols; i++) {
          const q = (j * cols + i) * 4;
          const [r, gr, b] = [px[q]!, px[q + 1]!, px[q + 2]!];
          const dark = 1 - (0.3 * r + 0.59 * gr + 0.11 * b) / 255;
          g.fillStyle = `rgb(${r * 0.85},${gr * 0.85},${b * 0.85})`;
          g.beginPath();
          g.arc((i + (j % 2) / 2) * step, j * step, step * (0.2 + dark * 0.55), 0, TAU);
          g.fill();
        }
    }
    this.print = { key, canvas: c };
    return c;
  }

  /** Loudness round the grooves: exact inside the cut, from a fixed overview outside it. */
  private loudness(w: Wind, s: Shape): { inside: Float32Array; before: Float32Array; after: Float32Array }[] {
    const { st } = this;
    const { duration } = st.loaded!.audio;
    const of: object = st.stems ?? st.mono;
    const sources: { channels: Float32Array[]; sampleRate: number }[] = st.stems ? STEMS.map((x) => st.stems![x]) : [{ channels: [st.mono], sampleRate: st.loaded!.audio.sampleRate }];
    const loud = (x: { channels: Float32Array[]; sampleRate: number }, a: number, b: number, n: number): Float32Array => {
      const [l, r] = x.channels.map((c) => peaks(c, x.sampleRate, a, b, n));
      return r ? l!.map((v, i) => Math.max(v, r[i]!)) : l!;
    };
    if (this.over?.key !== of) this.over = { key: of, data: sources.map((x) => loud(x, 0, duration, FINE)) };
    const each = 5 / ((s.outer + s.inner) / 2);
    const key = `${w.from}|${w.to}|${w.timeAt(w.from)}|${w.timeAt(w.to)}|${s.R}`;
    if (this.bars?.key !== key || this.bars.of !== of) {
      const [ta, tb] = [w.timeAt(w.from), w.timeAt(w.to)];
      const outside = (d: Float32Array, a: number, b: number, sweep: number): Float32Array =>
        Float32Array.from({ length: Math.max(0, Math.floor(sweep / each)) }, (_, i, n = Math.max(1, Math.floor(sweep / each))) => {
          const [p, q] = [((a + ((b - a) * i) / n) / duration) * FINE, ((a + ((b - a) * (i + 1)) / n) / duration) * FINE];
          let m = 0;
          for (let j = Math.floor(p); j < Math.max(Math.floor(p) + 1, q) && j < FINE; j++) if (d[j]! > m) m = d[j]!;
          return m;
        });
      this.bars = {
        key,
        of,
        rows: sources.map((x, i) => ({
          inside: loud(x, ta, tb, Math.max(4, Math.floor((w.to - w.from) / each))),
          before: outside(this.over!.data[i]!, 0, ta, w.from - w.angleAt(0)),
          after: outside(this.over!.data[i]!, tb, duration, w.angleAt(duration) - w.to),
        })),
      };
    }
    return this.bars.rows;
  }

  private paint(now: number): void {
    const c = this.canvas;
    const s = this.shape();
    if (!s.w || !s.h) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (c.width !== Math.round(s.w * dpr) || c.height !== Math.round(s.h * dpr)) {
      c.width = Math.round(s.w * dpr);
      c.height = Math.round(s.h * dpr);
    }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, s.w, s.h);
    const sheet = this.sleeve(s, dpr);
    if (sheet) g.drawImage(sheet, 0, 0, s.w, s.h);
    const { st } = this;
    if (!st.loaded || !this.pic) return;

    const out = still.matches ? 1 : ease((now - this.slid) / 700);
    g.translate(s.x - (1 - out) * (s.x + s.R), s.y);
    const w = this.wound();
    const pull = this.pull(w, s);
    const sliced = !this.held && w.to - w.from < TAU - 0.07;
    const accent = this.pic.palette.accent;

    // the record, with the slice missing, dark enough to read white on whatever the picture is
    const sector = (r1: number, r0: number, a: number, b: number): void => {
      g.beginPath();
      g.arc(0, 0, r1, a, b);
      g.arc(0, 0, r0, b, a, true);
      g.closePath();
    };
    if (sliced) sector(s.R, s.label, w.to, w.from + TAU);
    else {
      g.beginPath();
      g.arc(0, 0, s.R, 0, TAU);
      g.arc(0, 0, s.label, TAU, 0, true);
    }
    g.fillStyle = 'rgba(16,15,12,.86)';
    g.fill();
    g.strokeStyle = 'rgba(243,236,220,.09)';
    g.lineWidth = 1;
    for (let r = s.inner; r <= s.R - 3; r += s.R / 28) {
      g.beginPath();
      g.arc(0, 0, r, sliced ? w.to : 0, sliced ? w.from + TAU : TAU);
      g.stroke();
    }

    const rows = this.loudness(w, s);
    let top = 0.05;
    for (const d of this.over!.data) for (const v of d) if (v > top) top = v;
    const depth = (s.outer - s.inner) / rows.length;
    const bar = Math.max(1.6, ((s.outer + s.inner) / 2) * 0.0055);
    const ring = (data: Float32Array, i: number, a: number, b: number, colour: string, faint: boolean): void => {
      const mid = s.outer - depth * (i + 0.5);
      const step = (b - a) / data.length;
      g.strokeStyle = colour;
      g.globalAlpha = faint ? 0.28 : 1;
      g.lineWidth = bar;
      g.beginPath();
      for (let k = 0; k < data.length; k++) {
        const v = Math.max(0.8, (data[k]! / top) * (depth / 2) * 0.94);
        const [x, y] = [Math.cos(a + step * (k + 0.5)), Math.sin(a + step * (k + 0.5))];
        g.moveTo(x * (mid - v), y * (mid - v));
        g.lineTo(x * (mid + v), y * (mid + v));
      }
      g.stroke();
      g.globalAlpha = 1;
    };
    const { duration } = st.loaded.audio;
    rows.forEach((r, i) => {
      const colour = st.stems ? ON_BLACK[STEMS[i]!] : CREAM;
      const faint = !!st.stems && !st.laneOn(STEMS[i]!);
      ring(r.before, i, w.angleAt(0), w.from, colour, faint);
      ring(r.after, i, w.to, w.angleAt(duration), colour, faint);
      if (!sliced) ring(r.inside, i, w.from, w.to, colour, faint);
    });

    if (sliced) {
      g.save();
      g.translate(Math.cos(FACING) * pull, Math.sin(FACING) * pull);
      sector(s.R, s.label + 3, w.from, w.to);
      g.fillStyle = accent;
      g.fill();
      // an edge of paper, so the slice shows on a picture of the same colour
      g.strokeStyle = CREAM;
      g.lineWidth = 2.5;
      g.stroke();
      rows.forEach((r, i) => ring(r.inside, i, w.from + 0.015, w.to - 0.015, CREAM, !!st.stems && !st.laneOn(STEMS[i]!)));
      g.restore();
    } else if (this.held) {
      sector(s.R, s.label, w.angleAt(st.cut.start), Math.max(w.angleAt(st.cut.start) + 0.004, w.angleAt(st.cut.end)));
      g.fillStyle = accent;
      g.globalAlpha = 0.72;
      g.fill();
      g.globalAlpha = 1;
    }

    // the label: the whole picture again, small and sharp
    g.save();
    g.beginPath();
    g.arc(0, 0, s.label - 3, 0, TAU);
    g.clip();
    const p = this.pic;
    const k = (2 * s.label) / Math.min(p.width, p.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(p.image, (-p.width * k) / 2, (-p.height * k) / 2, p.width * k, p.height * k);
    g.restore();
    g.beginPath();
    g.arc(0, 0, s.label - 1.5, 0, TAU);
    g.strokeStyle = CREAM;
    g.lineWidth = 3;
    g.stroke();
    g.beginPath();
    g.arc(0, 0, Math.max(4, s.R * 0.018), 0, TAU);
    g.fillStyle = CREAM;
    g.fill();
    g.strokeStyle = BLACK;
    g.lineWidth = 1.5;
    g.stroke();

    const t = st.heardAt();
    if (t !== null && !this.held) {
      const a = w.angleAt(t);
      const inside = sliced && t >= w.timeAt(w.from + 1e-6) && t <= st.cut.end;
      const [ox, oy] = inside ? [Math.cos(FACING) * pull, Math.sin(FACING) * pull] : [0, 0];
      const [x, y] = [Math.cos(a), Math.sin(a)];
      for (const [colour, width] of [[BLACK, 6], ['#fff', 2.5]] as const) {
        g.strokeStyle = colour;
        g.lineWidth = width;
        g.beginPath();
        g.moveTo(ox + x * (s.label + 6), oy + y * (s.label + 6));
        g.lineTo(ox + x * (s.R + 5), oy + y * (s.R + 5));
        g.stroke();
      }
    }
  }

  /** the cut changed: if it is a new one, pull the slice out again */
  recut(): void {
    const k = `${this.st.passageOfCut()?.start ?? ''}`;
    if (k && k !== this.cutKey) this.cutAt = performance.now();
    this.cutKey = k;
  }
}

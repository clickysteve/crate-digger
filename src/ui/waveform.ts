/** The waveform: drag to select, drag an edge to adjust, click to drop the needle, scroll to zoom. */
import { peaks, type PassageKind } from '../audio/analyse.ts';
import type { Station } from '../app/station.ts';
import { STEMS, type Stem } from '../stems/stems.ts';
import { h } from './dom.ts';

const LANE = 18;
const EDGE = 9;
const KIND_VAR: Record<PassageKind, string> = { rhythm: '--k-rhythm', hit: '--k-hit', texture: '--k-texture', change: '--k-change' };

export class Waveform {
  readonly el: HTMLElement;
  private canvas = h('canvas', {});
  private view = { a: 0, b: 1 };
  private cache: { key: string; data: Float32Array } | null = null;
  private frame = 0;
  private laneCache: { key: string; stems: unknown; data: Record<Stem, Float32Array> } | null = null;

  constructor(private st: Station) {
    this.el = h('div', { class: 'wave', tabindex: '0', role: 'application', 'aria-label': 'Waveform. Drag to select a fragment. Arrow keys nudge it, with Shift for its end.' }, this.canvas);
    new ResizeObserver(() => this.draw()).observe(this.el);
    this.canvas.addEventListener('pointerdown', (e) => this.down(e));
    this.canvas.addEventListener('pointermove', (e) => {
      if (!e.buttons) this.canvas.style.cursor = this.hit(e) ? 'ew-resize' : 'crosshair';
    });
    this.el.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    this.el.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      e.stopPropagation();
      const d = ((e.key === 'ArrowLeft' ? -1 : 1) * (this.view.b - this.view.a)) / 200;
      st.setCut(e.shiftKey ? { end: st.cut.end + d } : { start: st.cut.start + d, end: st.cut.end + d });
    });
  }

  private get total(): number {
    return this.st.loaded?.audio.duration ?? 1;
  }

  fit(): void {
    this.view = { a: 0, b: this.total };
    this.draw();
  }

  toCut(): void {
    const { start, end } = this.st.cut;
    const pad = Math.max(0.02, (end - start) * 0.15);
    this.look(start - pad, end + pad);
  }

  zoom(by: number, at = (this.view.a + this.view.b) / 2): void {
    this.look(at - (at - this.view.a) * by, at + (this.view.b - at) * by);
  }

  /** Bring the cut into sight without changing the zoom more than needed. */
  reveal(): void {
    const { start, end } = this.st.cut;
    const w = Math.max(this.view.b - this.view.a, (end - start) * 1.2);
    if (start < this.view.a || end > this.view.b) this.look((start + end - w) / 2, (start + end + w) / 2);
    else this.draw();
  }

  private look(a: number, b: number): void {
    const w = Math.min(this.total, Math.max(0.02, b - a));
    const from = Math.max(0, Math.min(this.total - w, a));
    this.view = { a: from, b: from + w };
    this.draw();
  }

  private wheel(e: WheelEvent): void {
    if (!this.st.loaded) return;
    const w = this.view.b - this.view.a;
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      e.preventDefault();
      this.look(this.view.a + (e.deltaX / 600) * w, this.view.b + (e.deltaX / 600) * w);
      return;
    }
    // fully zoomed out and still scrolling down: let the page scroll
    if (e.deltaY > 0 && w >= this.total - 0.001) return;
    e.preventDefault();
    this.zoom(Math.exp(e.deltaY / 400), this.time(e));
  }

  private time(e: { clientX: number }): number {
    const r = this.canvas.getBoundingClientRect();
    return this.view.a + ((e.clientX - r.left) / r.width) * (this.view.b - this.view.a);
  }

  private x(t: number): number {
    return ((t - this.view.a) / (this.view.b - this.view.a)) * this.canvas.clientWidth;
  }

  private hit(e: PointerEvent): 'start' | 'end' | null {
    if (!this.st.loaded) return null;
    const x = e.clientX - this.canvas.getBoundingClientRect().left;
    const [a, b] = [Math.abs(x - this.x(this.st.cut.start)), Math.abs(x - this.x(this.st.cut.end))];
    const reach = e.pointerType === 'touch' ? EDGE * 2 : EDGE;
    if (Math.min(a, b) > reach) return null;
    return a < b ? 'start' : 'end';
  }

  private down(e: PointerEvent): void {
    if (!this.st.loaded || e.button) return;
    this.canvas.setPointerCapture(e.pointerId);
    const t0 = this.time(e);
    const x0 = e.clientX;
    const y = e.clientY - this.canvas.getBoundingClientRect().top;
    const edge = this.hit(e);
    // the lane above the wave: pick a passage
    if (y < LANE) {
      const p = this.st.passages.find((q) => t0 >= q.start && t0 <= q.end);
      if (p) {
        this.st.setCut({ start: p.start, end: p.end });
        void this.st.playCut();
        return;
      }
    }
    const anchor = edge === 'start' ? this.st.cut.end : edge === 'end' ? this.st.cut.start : t0;
    let moved = false;
    const move = (m: PointerEvent): void => {
      if (!moved && Math.abs(m.clientX - x0) < 3) return;
      moved = true;
      const t = this.time(m);
      this.st.setCut({ start: Math.min(anchor, t), end: Math.max(anchor, t) });
    };
    const up = (): void => {
      this.canvas.removeEventListener('pointermove', move);
      this.canvas.removeEventListener('pointerup', up);
      this.canvas.removeEventListener('pointercancel', up);
      if (moved) this.st.setCut({}, true);
      else if (!edge) void this.st.playFrom(t0);
    };
    this.canvas.addEventListener('pointermove', move);
    this.canvas.addEventListener('pointerup', up);
    this.canvas.addEventListener('pointercancel', up);
  }

  /** Draw now, and keep drawing while something plays. */
  draw(): void {
    cancelAnimationFrame(this.frame);
    this.paint();
    if (this.st.deck.playing) this.frame = requestAnimationFrame(() => this.draw());
  }

  private paint(): void {
    const c = this.canvas;
    const w = this.el.clientWidth;
    const H = this.el.clientHeight;
    if (!w || !H) return;
    const dpr = devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(H * dpr);
    }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(this.el);
    const col = (v: string): string => css.getPropertyValue(v).trim();
    g.fillStyle = col('--well');
    g.fillRect(0, 0, w, H);
    const st = this.st;
    if (!st.loaded) return;

    const [sa, sb] = [this.x(st.cut.start), this.x(st.cut.end)];
    if (st.stems) this.paintLanes(g, col, w, H, sa, sb);
    else this.paintWhole(g, col, w, H, sa, sb);

    g.fillStyle = col('--paper-sunk');
    g.fillRect(0, 0, w, LANE);
    g.fillStyle = col('--ink');
    g.fillRect(0, LANE - 1, w, 1);
    for (const p of st.passages) {
      const [x0, x1] = [this.x(p.start), this.x(p.end)];
      if (x1 < 0 || x0 > w) continue;
      g.fillStyle = col(KIND_VAR[p.kind]);
      g.fillRect(x0, 3, Math.max(4, x1 - x0), LANE - 7);
    }

    g.fillStyle = col('--activity');
    for (const x of [sa, sb]) g.fillRect(Math.round(x) - 1, LANE, 2, H - LANE);
    g.fillRect(sa - 1, LANE, 7, 7);
    g.fillRect(sb - 6, H - 7, 7, 7);

    const { deck } = st;
    if (deck.playing) {
      const pos = deck.position();
      const len = st.cut.end - st.cut.start;
      // the cut's own clock runs at the pitched speed, and backwards when reversed
      const speed = st.cut.pitchMode === 'tape' ? 2 ** (st.cut.pitch / 12) : 1;
      const through = Math.min(len, pos * speed);
      const t = deck.playing.what === 'recording' ? pos : st.cut.reverse ? st.cut.end - through : st.cut.start + through;
      g.fillStyle = col('--needle');
      g.fillRect(Math.round(this.x(t)) - 1, 0, 2, H);
    }
  }

  private paintWhole(g: CanvasRenderingContext2D, col: (v: string) => string, w: number, H: number, sa: number, sb: number): void {
    const { st } = this;
    const { a, b } = this.view;
    if (!st.loaded) return;
    g.fillStyle = col('--selection');
    g.fillRect(sa, LANE, Math.max(1, sb - sa), H - LANE);

    const key = `${st.record?.uid}|${st.loaded.offset}|${st.loaded.format}|${st.mono.length}|${a}|${b}|${w}`;
    if (this.cache?.key !== key) this.cache = { key, data: peaks(st.mono, st.loaded.audio.sampleRate, a, b, w) };
    const mid = LANE + (H - LANE) / 2;
    const amp = (H - LANE) / 2 - 4;
    // quiet recordings are drawn up to full height, so there is always something to aim at
    let top = 0;
    for (const v of this.cache.data) if (v > top) top = v;
    const scale = amp / Math.max(0.05, top);
    g.fillStyle = col('--ink');
    for (let x = 0; x < w; x++) {
      const v = Math.max(0.5, this.cache.data[x]! * scale);
      g.fillRect(x, mid - v, 1, v * 2);
    }
  }

  /** Four waveforms on one time axis and one scale, so an empty lane looks empty. */
  private paintLanes(g: CanvasRenderingContext2D, col: (v: string) => string, w: number, H: number, sa: number, sb: number): void {
    const { st } = this;
    const { a, b } = this.view;
    const stems = st.stems!;
    const key = `${a}|${b}|${w}`;
    if (this.laneCache?.key !== key || this.laneCache.stems !== stems) {
      const data = Object.fromEntries(STEMS.map((s) => {
        const [l, r] = stems[s].channels.map((c) => peaks(c, stems[s].sampleRate, a, b, w));
        return [s, r ? l!.map((v, i) => Math.max(v, r[i]!)) : l!];
      })) as Record<Stem, Float32Array>;
      this.laneCache = { key, stems, data };
    }
    const { data } = this.laneCache;
    let top = 0.05;
    for (const s of STEMS) for (const v of data[s]) if (v > top) top = v;
    const each = (H - LANE) / STEMS.length;
    STEMS.forEach((s, i) => {
      const y = LANE + i * each;
      const on = st.laneOn(s);
      if (on) {
        g.fillStyle = col('--selection');
        g.fillRect(sa, y, Math.max(1, sb - sa), each);
      }
      g.fillStyle = on ? col(`--stem-${s}`) : col('--desktop-dot');
      for (let x = 0; x < w; x++) {
        const v = Math.max(0.5, (data[s][x]! / top) * (each / 2 - 3));
        g.fillRect(x, y + each / 2 - v, 1, v * 2);
      }
      if (i) {
        g.fillStyle = col('--ink');
        g.fillRect(0, Math.round(y), w, 1);
      }
    });
  }
}

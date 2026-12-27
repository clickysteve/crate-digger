/** One deck: plays the raw recording from a point, or a rendered cut, once or looped. */
import { toAudioBuffer } from '@slopfactory/core/sampler';
import type { AudioData } from '@slopfactory/core/dsp';

export type Playing = { what: 'recording' | 'cut'; loop: boolean } | null;

export class Deck {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private node: AudioBufferSourceNode | null = null;
  private lift: GainNode | null = null;
  private startedAt = 0;
  private from = 0;
  private length = 0;
  playing: Playing = null;
  onchange: () => void = () => {};

  /** Where sound goes. Can be asked for before any click; it stays silent until `wake`. */
  get out(): { ctx: AudioContext; gain: GainNode } {
    this.ctx ??= new AudioContext();
    if (!this.gain) {
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.level;
      this.gain.connect(this.ctx.destination);
    }
    return { ctx: this.ctx, gain: this.gain };
  }

  /** Call from a click or key press, so the browser lets sound through. */
  async wake(): Promise<void> {
    const { ctx } = this.out;
    if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 300))]);
  }

  set volume(v: number) {
    if (this.ctx && this.gain) this.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.01);
    this.level = v;
  }
  private level = 1;
  private after: AudioNode | null = null;

  async play(audio: AudioData, what: 'recording' | 'cut', opts: { from?: number; loop?: boolean; boost?: number } = {}): Promise<void> {
    await this.wake();
    this.halt();
    const ctx = this.ctx!;
    this.gain!.gain.value = this.level;
    const node = ctx.createBufferSource();
    node.buffer = toAudioBuffer(audio);
    node.loop = !!opts.loop;
    if (opts.boost === undefined) node.connect(this.gain!);
    else {
      this.lift = ctx.createGain();
      this.lift.gain.value = opts.boost;
      // what is louder than the cut would go over the top, so it is held at the top instead
      const limit = new DynamicsCompressorNode(ctx, { threshold: -1, knee: 0, ratio: 20, attack: 0.001, release: 0.1 });
      node.connect(this.lift).connect(limit).connect(this.gain!);
      this.after = limit;
    }
    this.from = opts.from ?? 0;
    this.length = node.buffer.duration;
    node.onended = () => {
      if (this.node === node) {
        this.node = null;
        this.playing = null;
        this.onchange();
      }
    };
    node.start(0, this.from);
    this.startedAt = ctx.currentTime;
    this.node = node;
    this.playing = { what, loop: !!opts.loop };
    this.onchange();
  }

  /** Change the level of the recording while it plays. */
  set boost(v: number) {
    if (this.ctx) this.lift?.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  /** Seconds into the audio being played. */
  position(): number {
    if (!this.ctx || !this.playing) return 0;
    const t = this.from + Math.max(0, this.ctx.currentTime - this.startedAt - (this.ctx.outputLatency || 0));
    return this.playing.loop && this.length ? t % this.length : Math.min(t, this.length);
  }

  private halt(): void {
    const n = this.node;
    this.node = null;
    if (n) {
      n.onended = null;
      n.stop();
      n.disconnect();
      this.lift?.disconnect();
      this.after?.disconnect();
      this.lift = this.after = null;
    }
  }

  stop(): void {
    this.halt();
    if (this.playing) {
      this.playing = null;
      this.onchange();
    }
  }
}

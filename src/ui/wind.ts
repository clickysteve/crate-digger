/**
 * Winding a recording round a record. Time runs clockwise. The cut always faces the same way and
 * is never thinner than a finger, so the time inside it is stretched and the rest is squeezed.
 */
export interface Wind {
  /** radians clockwise from three o'clock */
  angleAt(t: number): number;
  timeAt(angle: number): number;
  /** where the cut begins and ends */
  from: number;
  to: number;
}

const TAU = Math.PI * 2;
export const FACING = -0.3;
const THIN = 0.62;
/** between the end of the recording and its beginning */
const GAP = 0.06;

export function wind(total: number, start: number, end: number): Wind {
  const T = Math.max(1e-6, total);
  const a = Math.max(0, Math.min(T, start));
  const b = Math.max(a, Math.min(T, end));
  const rest = T - (b - a);
  const cut = rest < T * 0.001 ? TAU - GAP : Math.min(TAU - GAP - 0.1, Math.max(THIN, ((b - a) / T) * (TAU - GAP)));
  const outside = TAU - GAP - cut;
  const from = FACING - cut / 2;
  const to = from + cut;
  const before = rest > 0 ? (a / rest) * outside : 0;
  const after = outside - before;
  const zero = from - before;
  return {
    from,
    to,
    angleAt(t) {
      if (t < a) return zero + (t / a) * before;
      if (t > b) return to + (Math.min(1, (t - b) / (T - b))) * after;
      return from + (b > a ? (t - a) / (b - a) : 0.5) * cut;
    },
    timeAt(angle) {
      const x = (((angle - zero) % TAU) + TAU) % TAU;
      if (x < before) return (x / before) * a;
      if (x <= before + cut) return a + ((x - before) / cut) * (b - a);
      if (x <= TAU - GAP) return b + ((x - before - cut) / after) * (T - b);
      return x < TAU - GAP / 2 ? T : 0;
    },
  };
}

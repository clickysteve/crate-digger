/**
 * Winding a recording round a record. Time runs clockwise from twelve o'clock at an even speed,
 * whatever is selected, so every sound has one place on the record and stays there.
 */
export interface Wind {
  /** radians clockwise from three o'clock */
  angleAt(t: number): number;
  timeAt(angle: number): number;
  /** where the recording begins and ends */
  from: number;
  to: number;
}

const TAU = Math.PI * 2;
/** between the end of the recording and its beginning */
const GAP = 0.06;

export function wind(total: number): Wind {
  const T = Math.max(1e-6, total);
  const from = -Math.PI / 2 + GAP / 2;
  const sweep = TAU - GAP;
  return {
    from,
    to: from + sweep,
    angleAt: (t) => from + Math.max(0, Math.min(1, t / T)) * sweep,
    timeAt(angle) {
      const x = (((angle - from) % TAU) + TAU) % TAU;
      if (x <= sweep) return (x / sweep) * T;
      return x < TAU - GAP / 2 ? T : 0;
    },
  };
}

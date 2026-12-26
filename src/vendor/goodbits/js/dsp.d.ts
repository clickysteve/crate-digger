// Types for the parts of Good Bits' js/dsp.js used here (see ../vendor.json).
export function computeRmsEnvelope(mono: Float32Array, sampleRate: number, winMs?: number, hopMs?: number): { times: number[]; vals: number[] };
export function linToDb(v: number): number;
export function estimateNoiseFloorDb(vals: number[], percentile?: number): number;
export function nonSilentRegions(times: number[], vals: number[], thresholdDb: number, minSilenceSec: number): [number, number][];
export function multiBandOnsetStrengthCurve(mono: Float32Array, sampleRate: number, winMs?: number, hopMs?: number): { times: number[]; diffs: number[] };
export function pickOnsets(times: number[], diffs: number[], sensitivity?: number, minSpacing?: number): number[];
export function findNearestZeroCrossing(mono: Float32Array, sampleIndex: number, windowSamples: number): number;
export function applyFades(channels: Float32Array[], fadeInSamples: number, fadeOutSamples: number): void;
export function toMono(channels: Float32Array[]): Float32Array;
export function resampleLinear(mono: Float32Array, fromRate: number, toRate: number): Float32Array;
export function computePeaksInRange(mono: Float32Array, startSample: number, endSample: number, binCount: number): unknown;

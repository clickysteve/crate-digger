/** The four stems, and where the model that finds them comes from. */
export const STEMS = ['drums', 'bass', 'vocals', 'other'] as const;
export type Stem = (typeof STEMS)[number];

/**
 * Deezer's Spleeter, 4 stems (their paper: "source code and pre-trained models are ... distributed
 * under a MIT license", doi 10.21105/joss.02154), converted to ONNX by Best-Practice on Hugging
 * Face. Pinned to one revision, and every file is checked against its hash before it is used.
 */
const REVISION = '486643021f18a4d057d282fff1d11b89a30e9887';
export const MODEL_PAGE = 'https://huggingface.co/Best-Practice/spleeter-4stems-onnx';
export const modelUrl = (s: Stem): string => `${MODEL_PAGE}/resolve/${REVISION}/${s}.fp16.onnx`;
export const MODEL_SHA256: Record<Stem, string> = {
  drums: '7ae4002e5633634674f74dc3356d5875b0da894d59ce0f60e844bb8f9cb8aa92',
  bass: 'ba4c4949a27222492cca49859901a873b4b71461dc48c7c5a51f93d31eb11f55',
  vocals: 'db47148ab1c52709ce694893f532c91abfe3edc4d46238939570e036a22878ca',
  other: '3cc59116cb7195946ab9596d8ca25984d09c0f8a70db8cf85d063132f97bc61d',
};
/** each file, near enough for a progress bar */
export const MODEL_BYTES = 19_714_140;

/** null means the recording as it was: all four, or none chosen. */
export function tidyStems(v: unknown): Stem[] | null {
  if (!Array.isArray(v)) return null;
  const s = STEMS.filter((x) => v.includes(x));
  return s.length && s.length < STEMS.length ? s : null;
}

export const stemsLabel = (s: readonly Stem[]): string => (s.length === 3 ? `no ${STEMS.find((x) => !s.includes(x))}` : s.join(' + '));

/**
 * Turns Google's YAMNet (Apache-2.0) from TensorFlow Lite into ONNX, so it runs on the runtime this
 * app already has for stems. Google's own web runtime reports usage to Google, which is why.
 *
 *   curl -O https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite
 *   node scripts/yamnet-to-onnx.mjs yamnet.tflite public/models/yamnet.onnx src/audio/soundNames.json
 *
 * In:  mag [N,96,257], magnitude spectra (see src/audio/ear.ts for the window and hop).
 * Out: vec [N,1024], what the net makes of each second; scores [N,521], one per name.
 * The weights stay in 8 bits; the arithmetic between them is done in floating point.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const [, , from, to, namesTo] = process.argv;
const b = readFileSync(from);
const SHA = '4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf';
if (createHash('sha256').update(b).digest('hex') !== SHA) throw new Error('not the YAMNet this was written for');

// ---- reading a flatbuffer
const d = new DataView(b.buffer, b.byteOffset, b.length);
const u32 = (p) => d.getUint32(p, true);
const i32 = (p) => d.getInt32(p, true);
const ref = (p) => p + u32(p);
/** the position of a table's nth field, or 0 */
const table = (p) => (i) => {
  const vt = p - i32(p);
  const o = 4 + i * 2;
  const r = o < d.getUint16(vt, true) ? d.getUint16(vt + o, true) : 0;
  return r ? p + r : 0;
};
const vec = (p, size = 4) => (p ? Array.from({ length: u32(ref(p)) }, (_, i) => ref(p) + 4 + i * size) : []);
const ints = (p) => vec(p).map(i32);
const model = table(u32(0));
const codes = vec(model(1)).map((p) => {
  const t = table(ref(p));
  return Math.max(t(0) ? d.getInt8(t(0)) : 0, t(3) ? i32(t(3)) : 0);
});
const buffers = vec(model(4)).map((p) => {
  const at = table(ref(p))(0);
  return at ? b.subarray(ref(at) + 4, ref(at) + 4 + u32(ref(at))) : null;
});
const graph = table(ref(vec(model(2))[0]));
const tensors = vec(graph(0)).map((p) => {
  const t = table(ref(p));
  const q = t(4) ? table(ref(t(4))) : () => 0;
  return { shape: ints(t(0)), data: buffers[t(2) ? u32(t(2)) : 0], scale: vec(q(2)).map((x) => d.getFloat32(x, true)), zero: vec(q(3), 8).map((x) => Number(d.getBigInt64(x, true))), axis: q(6) ? i32(q(6)) : 0 };
});
const ops = vec(graph(3)).map((p) => {
  const t = table(ref(p));
  return { code: codes[t(0) ? u32(t(0)) : 0], in: ints(t(1)), out: ints(t(2)), opt: t(4) ? table(ref(t(4))) : () => 0 };
});
const CONV = 3, DEPTHWISE = 4, DENSE = 9;

// ---- writing a protobuf
const varint = (n) => {
  const out = [];
  let v = BigInt.asUintN(64, BigInt(n));
  do {
    out.push(Number(v & 127n) | (v > 127n ? 128 : 0));
    v >>= 7n;
  } while (v);
  return Buffer.from(out);
};
const num = (f, v) => Buffer.concat([varint(f << 3), varint(v)]);
const bytes = (f, v) => {
  const x = Buffer.isBuffer(v) ? v : Buffer.from(v);
  return Buffer.concat([varint((f << 3) | 2), varint(x.length), x]);
};
const F32 = 1, I8 = 3, I32 = 6, I64 = 7;
const raw = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
const init = [];
const constant = (name, type, dims, data) => {
  init.push(bytes(5, Buffer.concat([...dims.map((x) => num(1, x)), num(2, type), bytes(8, name), bytes(9, raw(data))])));
  return name;
};
const nodes = [];
const attr = (name, v) => bytes(5, Buffer.concat([bytes(1, name), ...(Array.isArray(v) ? [...v.map((x) => num(8, x)), num(20, 7)] : [num(3, v), num(20, 2)])]));
const node = (op, inputs, out, attrs = {}) => {
  nodes.push(bytes(1, Buffer.concat([...inputs.map((x) => bytes(1, x)), bytes(2, out), bytes(4, op), ...Object.entries(attrs).map(([k, v]) => attr(k, v))])));
  return out;
};
const port = (f, name, dims) => bytes(f, Buffer.concat([bytes(1, name), bytes(2, bytes(1, Buffer.concat([num(1, F32), bytes(2, Buffer.concat(dims.map((x) => bytes(1, typeof x === 'string' ? bytes(2, x) : num(1, x)))))])))]));

/** 8-bit weights, moved from TensorFlow's order of axes to ONNX's. */
const weights = (t, name, order) => {
  const src = new Int8Array(t.data.buffer, t.data.byteOffset, t.data.length);
  const shape = order.map((a) => t.shape[a]);
  const stride = t.shape.map((_, i) => t.shape.slice(i + 1).reduce((a, x) => a * x, 1));
  const out = new Int8Array(src.length);
  const at = shape.map(() => 0);
  for (let i = 0; i < out.length; i++) {
    out[i] = src[at.reduce((s, x, k) => s + x * stride[order[k]], 0)];
    for (let k = at.length - 1; k >= 0 && ++at[k] === shape[k]; k--) at[k] = 0;
  }
  if (t.zero.some(Boolean)) throw new Error('weights off centre');
  const n = t.scale.length;
  const s = constant(`${name}_s`, F32, n > 1 ? [n] : [], Float32Array.from(t.scale));
  return node('DequantizeLinear', [constant(`${name}_q`, I8, shape, out), s], name, n > 1 ? { axis: order.indexOf(t.axis) } : {});
};
const bias = (t, name) => {
  const x = new Int32Array(t.data.buffer.slice(t.data.byteOffset, t.data.byteOffset + t.data.length));
  return constant(name, F32, [x.length], Float32Array.from(x, (v, i) => v * (t.scale[i] ?? t.scale[0])));
};
const floats = (t) => new Float32Array(t.data.buffer.slice(t.data.byteOffset, t.data.byteOffset + t.data.length));

const dense = ops.filter((o) => o.code === DENSE);
const mel = tensors[dense[0].in[1]];
const melT = new Float32Array(mel.data.length / 4);
floats(mel).forEach((v, i) => (melT[(i % 257) * 64 + Math.floor(i / 257)] = v));
let x = node('MatMul', ['mag', constant('mel', F32, [257, 64], melT)], 'm1');
x = node('Add', [x, constant('floor', F32, [64], floats(tensors[dense[0].in[2]]))], 'm2');
x = node('Log', [x], 'm3');
x = node('Unsqueeze', [x, constant('ax1', I64, [1], BigInt64Array.of(1n))], 'm4');
let [h, w] = [96, 64];
ops.forEach((o, i) => {
  if (o.code !== CONV && o.code !== DEPTHWISE) return;
  const [, W, B] = o.in.map((k) => tensors[k]);
  const deep = o.code === DEPTHWISE;
  const [sw, sh] = [i32(o.opt(1)), i32(o.opt(2))];
  const k = W.shape[1];
  // "same" padding, with the odd one at the end
  const pad = (n, s) => Math.max(0, (Math.ceil(n / s) - 1) * s + k - n);
  const [ph, pw] = [pad(h, sh), pad(w, sw)];
  const y = node('Conv', [x, weights(W, `w${i}`, deep ? [3, 0, 1, 2] : [0, 3, 1, 2]), bias(B, `b${i}`)], `c${i}`, { strides: [sh, sw], pads: [ph >> 1, pw >> 1, ph - (ph >> 1), pw - (pw >> 1)], kernel_shape: [k, k], group: deep ? W.shape[3] : 1 });
  // the rectifier was folded into the range each layer's output was squeezed to
  const T = tensors[o.out[0]];
  const edge = (v, n) => constant(`${n}${i}`, F32, [], Float32Array.of((v - T.zero[0]) * T.scale[0]));
  x = node('Clip', [y, edge(-128, 'lo'), edge(127, 'hi')], `r${i}`);
  [h, w] = [Math.ceil(h / sh), Math.ceil(w / sw)];
});
x = node('GlobalAveragePool', [x], 'pool');
node('Flatten', [x], 'vec', { axis: 1 });
const [, W, B] = dense[1].in.map((k) => tensors[k]);
node('Gemm', ['vec', weights(W, 'wd', [0, 1]), bias(B, 'bd')], 'logits', { transB: 1 });
node('Sigmoid', ['logits'], 'scores');

const g = Buffer.concat([...nodes, bytes(2, 'yamnet'), ...init, port(11, 'mag', ['n', 96, 257]), port(12, 'vec', ['n', 1024]), port(12, 'scores', ['n', 521])]);
writeFileSync(to, Buffer.concat([num(1, 8), bytes(2, 'crate-digger scripts/yamnet-to-onnx.mjs'), bytes(7, g), bytes(8, num(2, 13))]));

// the names ride along behind the model as a zip, stored uncompressed or deflated
const { inflateRawSync } = await import('node:zlib');
const z = b.lastIndexOf(Buffer.from('504b0304', 'hex'));
const c = b.lastIndexOf(Buffer.from('504b0102', 'hex'));
const body = b.subarray(z + 30 + b.readUInt16LE(z + 26) + b.readUInt16LE(z + 28));
const text = (b.readUInt16LE(z + 8) ? inflateRawSync(body) : body.subarray(0, b.readUInt32LE(c + 24))).toString('utf8');
const names = text.trim().split(/\r?\n/);
if (names.length !== 521) throw new Error(`${names.length} names`);
writeFileSync(namesTo, `${JSON.stringify(names)}\n`);

const win = floats(tensors[ops[4].in[1]]);
const hann = Math.max(...win.map((v, i) => Math.abs(v - (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 400)))));
console.log('window differs from a periodic Hann by', hann, '| fused', new Set(ops.filter((o) => o.code === CONV).map((o) => (o.opt(3) ? d.getInt8(o.opt(3)) : 0))), '| frames', [...new Int32Array(tensors[ops[2].in[1]].data.buffer.slice(tensors[ops[2].in[1]].data.byteOffset, tensors[ops[2].in[1]].data.byteOffset + 40))]);

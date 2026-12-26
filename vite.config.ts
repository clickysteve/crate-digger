import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths: the same build works at a custom domain root and under /<repo>/.
  base: './',
  server: { port: 5216 },
  worker: { format: 'es' },
  // only the stem workers import these, so the dev server would otherwise find them late and reload
  optimizeDeps: { include: ['onnxruntime-web/webgpu', 'onnxruntime-web/wasm'] },
  // `npm test` never touches the network; `npm run test:live` asks the real archives.
  test: { include: process.env.LIVE ? ['test/live/**/*.test.ts'] : ['test/*.test.ts'] },
} as never);

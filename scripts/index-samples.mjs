/** Lists the notes of two CC0 sample libraries, each at one fixed commit: node scripts/index-samples.mjs */
import { writeFileSync } from 'node:fs';

const LIBS = [
  { repo: 'sgossner/VCSL', commit: '7f9e4b50cf48d03092cbcb8091c77bc67cd81409', leave: /\/Releases?(\/|$)|\/Rel$/ },
  // its percussion and keys are in the other one already
  { repo: 'sgossner/VSCO-2-CE', commit: '52ceb8232052f43e60090dbdccc6eff7d0252ac2', leave: /^(Percussion|VSCO 1 Percussion|Keys)/ },
];
const out = [];
for (const { repo, commit, leave } of LIBS) {
  const res = await fetch(`https://api.github.com/repos/${repo}/git/trees/${commit}?recursive=1`);
  const { tree, truncated } = await res.json();
  if (!res.ok || truncated) throw new Error(`${repo}: ${res.status}`);
  const folders = {};
  for (const f of tree) {
    const [, dir, name] = /^(.+)\/([^/]+\.wav)$/i.exec(f.path) ?? [];
    if (dir && !leave.test(dir) && f.size > 2000) (folders[dir] ??= []).push([name, f.size]);
  }
  out.push({ repo, commit, folders });
}
writeFileSync('src/sources/samples.json', JSON.stringify(out));
console.log(out.map((l) => `${l.repo}: ${Object.keys(l.folders).length} instruments, ${Object.values(l.folders).flat().length} notes`).join('\n'));

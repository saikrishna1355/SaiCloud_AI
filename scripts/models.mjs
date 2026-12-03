import { mkdir, copyFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
const source = path.resolve('node_modules/@vladmandic/human/models'),
  target = path.resolve('public/ai-models');
await mkdir(target, { recursive: true });
await copyFile(
  path.resolve('node_modules/@vladmandic/human/LICENSE'),
  path.join(target, 'HUMAN-LICENSE.txt'),
);
await copyFile(path.resolve('docs/licenses/APACHE-2.0.txt'), path.join(target, 'APACHE-2.0.txt'));
await copyFile(
  path.resolve('docs/THIRD_PARTY_NOTICES.md'),
  path.join(target, 'THIRD_PARTY_NOTICES.md'),
);
for (const name of await readdir(source)) {
  if (/^(blazeface|facemesh|faceres)/.test(name))
    await copyFile(path.join(source, name), path.join(target, name));
}
await writeFile(
  path.join(target, 'NOTICE.txt'),
  'Human.js MIT; model-specific notices: https://github.com/vladmandic/human/tree/main/models . Review before biometric processing.',
);
console.log('Installed local face models.');

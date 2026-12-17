import { copyFile, lstat, mkdir, readdir } from 'node:fs/promises';
import { root, site } from './files.mjs';

const output = new URL('dist/', root);
await mkdir(output, { recursive: true });
if ((await lstat(new URL('dist', root))).isSymbolicLink()) {
  throw new Error('Expected a regular dist/ directory, not a symlink.');
}
for (const entry of await readdir(output, { withFileTypes: true })) {
  if (!site.has(entry.name) || !entry.isFile()) {
    throw new Error('Unexpected files in dist/. Move them elsewhere before building.');
  }
}
for (const name of site.keys()) {
  const input = new URL(name, root);
  if (!(await lstat(input)).isFile()) throw new Error('Not a regular file: ' + name);
  await copyFile(input, new URL(name, output));
}
console.log('FitLink: built ' + site.size + ' static files in dist/.');

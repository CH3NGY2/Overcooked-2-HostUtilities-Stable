import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const owner = 'CH3NGY2';
const channelNames = { stable: 'Stable', beta: 'Beta' };
const assetLimit = 25 * 1024 * 1024;
const outputDir = 'public';
const updateJson = await readFile('update.json', 'utf8');
const index = JSON.parse(updateJson);
const channel = Object.hasOwn(channelNames, index.channel) && channelNames[index.channel];

if (index.schemaVersion !== 2 || !channel) {
  throw new Error('Expected a schemaVersion 2 Stable or Beta update.json');
}

const repositories = {
  mod: `Overcooked-2-HostUtilities-${channel}-Releases`,
  resources: 'Overcooked-2-HostUtilities-ResourceFiles',
};
const assets = new Map();

for (const [product, repository] of Object.entries(repositories)) {
  const coordinate = index.repositories?.[product]?.github;
  const releases = index[product]?.releases;
  if (coordinate?.owner !== owner || coordinate.repo !== repository) {
    throw new Error(`Expected repositories.${product}.github to be ${owner}/${repository}`);
  }
  if (!Array.isArray(releases) || releases.length === 0 || releases.length > 5) {
    throw new Error(`Expected 1–5 releases for ${product}`);
  }

  for (const { tag, assets: entries } of releases) {
    if (!/^v[0-9][A-Za-z0-9.-]*$/.test(tag) || !Array.isArray(entries) || entries.length === 0) {
      throw new Error(`Invalid release in ${product}: ${tag}`);
    }
    for (const { name, size, sha256 } of entries) {
      const path = `${owner}/${repository}/releases/download/${tag}/${name}`;
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || !Number.isSafeInteger(size) || size <= 0 ||
          !/^[a-f0-9]{64}$/i.test(sha256) || assets.has(path)) {
        throw new Error(`Invalid or duplicate asset: ${path}`);
      }
      if (size > assetLimit) {
        throw new Error(`Asset exceeds the Pages 25 MiB limit: ${path} (${size} bytes)`);
      }
      assets.set(path, { size, sha256: sha256.toLowerCase() });
    }
  }
}

await rm(outputDir, { recursive: true, force: true });
for (const [path, expected] of assets) {
  const response = await fetch(`https://github.com/${path}`, { signal: AbortSignal.timeout(90_000) });
  if (response.status !== 200) {
    throw new Error(`Download failed for ${path}: HTTP ${response.status}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (bytes.length !== expected.size || sha256 !== expected.sha256) {
    throw new Error(`Size or SHA-256 mismatch: ${path}`);
  }
  const filename = join(outputDir, path);
  await mkdir(dirname(filename), { recursive: true });
  await writeFile(filename, bytes);
  console.log(`Verified ${path} (${bytes.length} bytes)`);
}

const headerRules = Object.values(repositories).map(repository =>
  `/${owner}/${repository}/releases/download/*\n  Cache-Control: public, max-age=604800, immutable\n`);
await writeFile(join(outputDir, '_headers'), headerRules.join('\n'));
await writeFile(join(outputDir, 'update.json'), updateJson);
console.log(`Prepared ${assets.size} release assets and update.json for ${index.channel}`);

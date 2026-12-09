import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSymbolDomainFixtureCorpusV1,
  SYMBOL_DOMAIN_FIXTURE_ROOT_V1,
  symbolDomainFixtureManifestSha256V1,
  verifySymbolDomainFixtureCorpusV1,
} from './lib/symbol-domain-fixture-corpus-v1.mjs';

const write = process.argv.includes('--write');
const root = SYMBOL_DOMAIN_FIXTURE_ROOT_V1;
if (write) {
  const manifest = await buildSymbolDomainFixtureCorpusV1(root);
  const digest = symbolDomainFixtureManifestSha256V1(manifest);
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  await writeFile(path.join(root, 'manifest.sha256'), `${digest}  manifest.json\n`, 'utf8');
  console.log(JSON.stringify({ status: 'FIXTURE_MANIFEST_WRITTEN', manifestSha256: digest, writesPerformed: false, localFixtureFilesWritten: true }, null, 2));
} else {
  console.log(JSON.stringify(await verifySymbolDomainFixtureCorpusV1(root), null, 2));
}

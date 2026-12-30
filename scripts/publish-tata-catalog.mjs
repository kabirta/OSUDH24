import {readFile, mkdir, writeFile, rename, chmod} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {catalogPublishSourceKeys, readLocalCatalog, publishCatalog} from '../server/catalog-publish.mjs';

export function catalogPublishArguments(args, env = process.env) {
  const {values} = parseArgs({args, options: {
    database: {type: 'string', default: 'data/osudh24.sqlite'}, manifest: {type: 'string'}, 'image-origin': {type: 'string', default: env.CATALOG_IMAGE_ORIGIN},
    'source-keys': {type: 'string'},
    apply: {type: 'boolean', default: false}, baseline: {type: 'string'}, 'source-hash': {type: 'string'},
    conflicts: {type: 'string', default: 'skip'}, report: {type: 'string', default: 'data/catalog-publish/dry-run.json'},
  }});
  if (!values.manifest || !values['image-origin']) throw new Error('MANIFEST_REQUIRED');
  if (!['skip', 'error'].includes(values.conflicts)) throw new Error('INVALID_CONFLICT_MODE');
  if (values.apply && (!/^[a-f0-9]{64}$/.test(values.baseline || '') || !/^[a-f0-9]{64}$/.test(values['source-hash'] || ''))) throw new Error('REVIEW_REQUIRED');
  let url;
  try {url = new URL(env.PUBLISH_DATABASE_URL);} catch {throw new Error('PUBLISH_DATABASE_REQUIRED');}
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || url.hostname.includes('-pooler.')) throw new Error('DIRECT_DATABASE_REQUIRED');
  return {databasePath: resolve(values.database), manifestPath: resolve(values.manifest), imageOrigin: values['image-origin'],
    apply: values.apply, expectedBaseline: values.baseline, expectedSnapshotHash: values['source-hash'], conflictMode: values.conflicts,
    reportPath: resolve(values.report), databaseUrl: env.PUBLISH_DATABASE_URL, sourceKeysPath: values['source-keys'] ? resolve(values['source-keys']) : undefined};
}

async function main() {
  let client, completedReport;
  try {
    const options = catalogPublishArguments(process.argv.slice(2));
    if (options.sourceKeysPath) options.sourceKeys = catalogPublishSourceKeys(JSON.parse(await readFile(options.sourceKeysPath, 'utf8')));
    const manifest = JSON.parse(await readFile(options.manifestPath, 'utf8'));
    const snapshot = readLocalCatalog({...options, manifest});
    const {default: pg} = await import('pg');
    client = new pg.Client({connectionString: options.databaseUrl, connectionTimeoutMillis: 15_000});
    await client.connect();
    const report = await publishCatalog({...options, client, snapshot, log: progress => console.error(`Prepared ${progress.productsWritten}/${progress.totalProducts} catalog products.`)});
    completedReport = report;
    await mkdir(dirname(options.reportPath), {recursive: true, mode: 0o700});
    const temporary = `${options.reportPath}.tmp`;
    await writeFile(temporary, JSON.stringify(report, null, 2) + '\n', {mode: 0o600});
    await chmod(temporary, 0o600);
    await rename(temporary, options.reportPath);
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    // Database and filesystem errors can contain credentials or user values.
    const code = /^[A-Z0-9_]{1,48}$/.test(error?.code || error?.message || '') ? error.code || error.message : 'PUBLISH_FAILED';
    if (completedReport?.mode === 'apply') {
      console.error(`Catalog transaction committed; saving its local report failed (${code}).`);
      console.log(JSON.stringify(completedReport, null, 2));
    } else console.error(`Catalog publication stopped (${code}).`);
    process.exitCode = 1;
  } finally {await client?.end().catch(() => {});}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();

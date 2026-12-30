import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {openStorage} from '../server/storage.mjs';
import {deploymentOptions} from '../server/deployment.mjs';
import {createElasticsearch} from '../server/elasticsearch.mjs';
import {createCatalogSearch} from '../server/catalog-search.mjs';

export function withReindexRetries(engine, {sleep = milliseconds => new Promise(resolveDelay => setTimeout(resolveDelay, milliseconds)), log = message => console.error(message)} = {}) {
  const wrapped = {...engine};
  for (const method of ['ensureIndex', 'upsertProducts', 'refresh']) {
    wrapped[method] = async (...args) => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {return await engine[method](...args);}
        catch (error) {
          if (!['TIMEOUT', 'UPSTREAM_FAILURE'].includes(error?.code) || attempt === 3) throw error;
          log(`Search indexing retry ${attempt + 1}/3 (${error.code}).`);
          await sleep([250, 500, 1000][attempt]);
        }
      }
    };
  }
  return wrapped;
}

async function main() {
  let db, engine;
  try {
    const {values} = parseArgs({options: {'max-batches': {type: 'string', default: '1000'}, 'batch-size': {type: 'string', default: '500'}, 'pending-only': {type: 'boolean', default: false}}});
    const maximum = values['max-batches'];
    if (!/^[1-9]\d*$/.test(maximum) || Number(maximum) > 100000) {
      console.error('Use --max-batches with a whole number between 1 and 100000.');
      process.exitCode = 1;
      return;
    }
    const batchSize = values['batch-size'];
    if (!/^[1-9]\d*$/.test(batchSize) || Number(batchSize) > 500) {
      console.error('Use --batch-size with a whole number between 1 and 500.');
      process.exitCode = 1;
      return;
    }
    if (existsSync('.env')) process.loadEnvFile('.env');
    engine = withReindexRetries(createElasticsearch());
    if (!engine.configured) {
      console.error('Set ELASTICSEARCH_URL and ELASTICSEARCH_API_KEY in the server environment before indexing.');
      process.exitCode = 1;
      return;
    }
    const options = deploymentOptions(process.env);
    if (options.enforcePostgres && !options.databaseUrl) throw new Error('Database is not configured.');
    db = await openStorage({databasePath: process.env.DATABASE_PATH || 'data/osudh24.sqlite', databaseUrl: options.databaseUrl});
    const catalog = await createCatalogSearch({db, engine});
    const result = await catalog.reindex({maxBatches: Number(maximum), batchSize: Number(batchSize), pendingOnly: values['pending-only']});
    console.log(JSON.stringify(result));
    if (!result.complete) {
      console.error('The batch limit was reached. Increase --max-batches and rerun to finish all products.');
      process.exitCode = 1;
    }
  } catch {
    // Provider and database errors may include URLs, credentials, or SQL values.
    console.error('Catalog indexing could not complete. Check the server database and Elasticsearch settings, then retry.');
    process.exitCode = 1;
  } finally {
    try {await engine?.close(); await db?.close();}
    catch {console.error('The indexing connection could not be closed cleanly.'); process.exitCode = 1;}
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();

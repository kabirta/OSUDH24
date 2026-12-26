import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {openStorage} from '../server/storage.mjs';
import {deploymentOptions} from '../server/deployment.mjs';
import {createElasticsearch} from '../server/elasticsearch.mjs';
import {createCatalogSearch} from '../server/catalog-search.mjs';

async function main() {
  let db, engine;
  try {
    const {values} = parseArgs({options: {'max-batches': {type: 'string', default: '1000'}}});
    const maximum = values['max-batches'];
    if (!/^[1-9]\d*$/.test(maximum) || Number(maximum) > 100000) {
      console.error('Use --max-batches with a whole number between 1 and 100000.');
      process.exitCode = 1;
      return;
    }
    if (existsSync('.env')) process.loadEnvFile('.env');
    engine = createElasticsearch();
    if (!engine.configured) {
      console.error('Set ELASTICSEARCH_URL and ELASTICSEARCH_API_KEY in the server environment before indexing.');
      process.exitCode = 1;
      return;
    }
    const options = deploymentOptions(process.env);
    if (options.enforcePostgres && !options.databaseUrl) throw new Error('Database is not configured.');
    db = await openStorage({databasePath: process.env.DATABASE_PATH || 'data/osudh24.sqlite', databaseUrl: options.databaseUrl});
    const catalog = await createCatalogSearch({db, engine});
    const result = await catalog.reindex({maxBatches: Number(maximum)});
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

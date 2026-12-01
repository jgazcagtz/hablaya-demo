import { backfillExternalRefs } from '../lib/external-refs-backfill.js';

const result = await backfillExternalRefs({ apply: process.argv.includes('--apply') });
console.log(JSON.stringify(result, null, 2));

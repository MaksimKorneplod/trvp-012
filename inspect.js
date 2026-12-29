import { DatabaseSync } from 'node:sqlite';
import { dbPath } from './database.js';
import { readFileSync } from 'node:fs';

const db = new DatabaseSync(dbPath, {readOnly: true});
console.log('SQLite', dbPath);
const queries = readFileSync(new URL('./queries.sql', import.meta.url), 'utf8');
for (const query of queries.split(';').map(q => q.trim()).filter(Boolean)) {
  console.log('\n' + query + ';');
  console.table(db.prepare(query).all());
}
db.close();

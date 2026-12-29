import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { homedir } from 'node:os';

const storage = process.env.LOCALAPPDATA || process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share');
export const dbPath = resolve(process.env.DB_FILE || join(storage, 'trvp-012', 'bank.sqlite'));
export const LIMIT = 5;

export function openDatabase(file = dbPath, demo = true) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  // Существующую базу оставляем как есть.
  if (db.prepare('PRAGMA user_version').get().user_version) return db;

  db.exec(`
    BEGIN;
    CREATE TABLE profiles (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
      name_key TEXT NOT NULL UNIQUE
    );

    CREATE TABLE managers (
      id TEXT PRIMARY KEY NOT NULL,
      full_name TEXT NOT NULL CHECK(length(trim(full_name)) BETWEEN 1 AND 100),
      profile_id TEXT NOT NULL REFERENCES profiles(id),
      UNIQUE(id, profile_id)
    );

    CREATE TABLE clients (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
      legal_form TEXT NOT NULL CHECK(length(trim(legal_form)) BETWEEN 1 AND 30),
      profile_id TEXT NOT NULL REFERENCES profiles(id),
      manager_id TEXT NOT NULL,
      FOREIGN KEY(manager_id, profile_id) REFERENCES managers(id, profile_id)
    );
    CREATE INDEX clients_manager ON clients(manager_id, profile_id);
    PRAGMA user_version = 1;
  `);

  const profiles = ['Кредитование', 'Страхование', 'Лизинг', 'Расчётное обслуживание'];
  const add = db.prepare('INSERT INTO profiles VALUES (?, ?, ?)');
  for (let i = 0; i < profiles.length; i++) {
    const name = profiles[i];
    add.run('P-00' + (i + 1), name, name.toLowerCase());
  }
  if (demo) db.exec(readFileSync(new URL('./demo.sql', import.meta.url), 'utf8'));
  db.exec('COMMIT');
  return db;
}

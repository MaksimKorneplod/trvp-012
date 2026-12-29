import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { dbPath, openDatabase, LIMIT } from './database.js';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]
]);

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function field(body, key, max = 100) {
  const val = body[key];
  if (typeof val !== 'string' || !val.trim() || val.trim().length > max)
    fail(400, 'Заполните все поля и проверьте длину значений.');
  return val.trim().replace(/\s+/gu, ' ');
}

async function parseBody(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
    fail(415, 'Ожидается JSON.');
  req.setEncoding('utf8');
  let text = '';
  for await (const part of req) {
    text += part;
    if (text.length > 16384) fail(413, 'Слишком большой запрос.');
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    fail(400, 'Ошибка формата JSON.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Ожидается объект.');
  if ('id' in body) fail(400, 'ID задаёт сервер. Изменить его нельзя.');
  return body;
}

function snapshot(db) {
  return {
    limit: LIMIT,
    profiles: db.prepare('SELECT id, name FROM profiles ORDER BY rowid').all(),
    managers: db.prepare('SELECT * FROM managers ORDER BY rowid').all(),
    clients: db.prepare('SELECT * FROM clients ORDER BY rowid').all()
  };
}

function addProfile(db, id, body) {
  const name = field(body, 'name', 80);
  const key = name.normalize().toLowerCase();
  if (db.prepare('SELECT id FROM profiles WHERE name_key = ?').get(key)) {
    fail(409, 'Такой профиль уже есть.');
  }
  db.prepare('INSERT INTO profiles VALUES (?, ?, ?)').run(id, name, key);
}

function getProfile(db, body) {
  const profile = field(body, 'profile_id');
  if (!db.prepare('SELECT id FROM profiles WHERE id = ?').get(profile)) {
    fail(400, 'Укажите существующий профиль.');
  }
  return profile;
}

function saveManager(db, id, body, isNew) {
  const name = field(body, 'full_name');
  const profile = getProfile(db, body);
  if (isNew) {
    db.prepare('INSERT INTO managers VALUES (?, ?, ?)').run(id, name, profile);
    return;
  }
  const client = db.prepare('SELECT id FROM clients WHERE manager_id = ? AND profile_id <> ?');
  if (client.get(id, profile)) {
    fail(409, 'Нельзя сменить профиль. Сначала переведите клиентов к менеджеру с подходящим профилем.');
  }
  db.prepare('UPDATE managers SET full_name = ?, profile_id = ? WHERE id = ?').run(name, profile, id);
}

function saveClient(db, id, body, isNew) {
  const name = field(body, 'name');
  const form = field(body, 'legal_form', 30);
  const profile = getProfile(db, body);
  const managerId = field(body, 'manager_id');
  const manager = db.prepare('SELECT profile_id FROM managers WHERE id = ?').get(managerId);

  if (!manager) fail(400, 'Менеджер не найден.');
  if (manager.profile_id !== profile) {
    fail(409, 'Профиль клиента не совпадает с профилем менеджера. Выберите другой профиль или менеджера.');
  }

  // При редактировании клиент уже есть в базе. Второй раз его не считаем.
  const count = db.prepare('SELECT count(*) AS total FROM clients WHERE manager_id = ? AND id <> ?');
  if (count.get(managerId, id).total >= LIMIT) {
    fail(409, `У менеджера уже ${LIMIT} клиентов. Лимит исчерпан. Выберите другого менеджера.`);
  }

  if (isNew) {
    db.prepare('INSERT INTO clients VALUES (?, ?, ?, ?, ?)').run(id, name, form, profile, managerId);
  } else {
    db.prepare(`UPDATE clients SET name = ?, legal_form = ?, profile_id = ?, manager_id = ?
                WHERE id = ?`).run(name, form, profile, managerId, id);
  }
}

function remove(db, table, id) {
  if (table === 'managers' && db.prepare('SELECT id FROM clients WHERE manager_id = ?').get(id)) {
    fail(409, 'Сначала переведите или удалите всех клиентов менеджера.');
  }
  db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

export function createApp(db) {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      const method = req.method;
      if (method === 'GET' && assets.has(path)) {
        const [file, type] = assets.get(path);
        const content = readFileSync(new URL('./public/' + file, import.meta.url));
        res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
        return res.end(content);
      }
      if (method === 'GET' && path === '/api/state') return json(res, 200, snapshot(db));
      const [, api, table, id, extra] = path.split('/');
      if (api !== 'api' || !['profiles', 'managers', 'clients'].includes(table) || extra !== undefined || id === '') {
        fail(404, 'Адрес не найден.');
      }

      if (method === 'GET') {
        const rows = snapshot(db)[table];
        if (!id) return json(res, 200, rows);
        const row = rows.find(item => item.id === id);
        if (!row) fail(404, 'Запись не найдена.');
        return json(res, 200, row);
      }

      if (req.headers['sec-fetch-site'] === 'cross-site') fail(403, 'Запрос с другого сайта запрещён.');
      const isNew = method === 'POST';
      if (isNew && id) fail(405, 'Для создания не нужен ID.');
      if (!isNew && (!id || table === 'profiles' || !['PUT', 'DELETE'].includes(method))) {
        fail(405, 'Метод недоступен.');
      }

      const body = method === 'DELETE' ? null : await parseBody(req);
      const prefix = { managers: 'M-', clients: 'C-', profiles: 'P-' };
      const recordId = isNew ? prefix[table] + randomUUID().slice(0, 8).toUpperCase() : id;

      // Проверяем лимит и записываем изменения в одной транзакции.
      db.exec('BEGIN IMMEDIATE');
      try {
        if (!isNew && !db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(id)) {
          fail(404, 'Запись не найдена. Обновите страницу.');
        }
        if (method === 'DELETE') remove(db, table, id);
        else if (table === 'profiles') addProfile(db, recordId, body);
        else if (table === 'managers') saveManager(db, recordId, body, isNew);
        else saveClient(db, recordId, body, isNew);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      json(res, isNew ? 201 : 200, { id: recordId });
    } catch (error) {
      if (!error.status) console.error(error);
      json(res, error.status || 500, { error: error.status ? error.message : 'Ошибка сервера.' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = openDatabase(dbPath, process.env.DEMO !== '0');
  const port = Number(process.env.PORT || 3000);
  createApp(db).listen(port, '127.0.0.1', () => {
    console.log(`Приложение  http://127.0.0.1:${port}\nSQLite  ${dbPath}`);
  });
}

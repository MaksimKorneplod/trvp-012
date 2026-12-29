import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, LIMIT } from '../database.js';
import { createApp } from '../server.js';

async function fixture(t) {
  const db = openDatabase(':memory:', false);
  const server = createApp(db);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); db.close(); });
  const url = 'http://127.0.0.1:' + server.address().port + '/api/';
  async function api(path, method = 'GET', data, expected = method === 'POST' ? 201 : 200) {
    const response = await fetch(url + path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  }
  async function manager(profile_id = 'P-001') {
    return (await api('managers', 'POST', { full_name:'Иванов Иван Иванович', profile_id })).id;
  }
  return {api, manager, db};
}
const client = (manager_id, profile_id = 'P-001') => ({name:'Река',legal_form:'ООО', manager_id, profile_id});

test('Добавление профиля, создание и редактирование менеджера', async t => {
  const {api,manager} = await fixture(t);
  const {id} = await api('profiles','POST',{name:' Факторинг '});
  await api('profiles','POST',{name:'факторинг'},409);
  const m = await manager(id);
  const update = {full_name:'Петрова Анна Игоревна',profile_id:'P-002'};
  await api('managers/'+m,'PUT',update);
  assert.deepEqual(await api('managers/'+m),{id:m,...update});
});

test('Несовместимый профиль при создании, правке, переводе и смене профиля менеджера', async t => {
  const {api,manager} = await fixture(t);
  const a = await manager(), b = await manager('P-002');
  await api('clients','POST',client(b),409);
  const {id} = await api('clients','POST',client(a));
  await api('clients/'+id,'PUT',client(a,'P-002'),409);
  await api('clients/'+id,'PUT',client(b),409);
  await api('managers/'+a,'PUT',{full_name:'Новое имя',profile_id:'P-002'},409);
  assert.deepEqual(await api('clients'),[{id,...client(a)}]);
  assert.equal((await api('managers/'+a)).profile_id,'P-001');
  await api('clients/'+id,'PUT',client(b,'P-002'));
  assert.deepEqual(await api('clients/'+id),{id,...client(b,'P-002')});
});

test('Лимит при создании и переводе, правка в заполненном списке', async t => {
  const {api,manager} = await fixture(t);
  const a = await manager(), b = await manager();
  for (let i=0;i<LIMIT;i++) await api('clients','POST',client(a));
  await api('clients','POST',client(a),409);
  const {id} = await api('clients','POST',client(b));
  await api('clients/'+id,'PUT',client(a),409);
  assert.equal((await api('clients/'+id)).manager_id,b);
  const first = (await api('clients'))[0].id;
  await api('clients/'+first,'PUT',{...client(a),name:'Море'});
  assert.equal((await api('clients/'+first)).name,'Море');
  await api('clients/'+first,'DELETE');
  await api('clients/'+id,'PUT',client(a));
  assert.equal((await api('clients/'+id)).manager_id,a);
});

test('Параллельные запросы не нарушают лимит', async t => {
  const {api,manager} = await fixture(t);
  const data = client(await manager());
  const attempts = await Promise.allSettled(Array.from({length:LIMIT+2},()=>api('clients','POST',data)));
  assert.equal(attempts.filter(r=>r.status==='fulfilled').length,LIMIT);
  assert.equal((await api('clients')).length,LIMIT);
});

test('Защита ID и удаление менеджера только после удаления клиента', async t => {
  const {api,manager} = await fixture(t);
  const m = await manager();
  const {id} = await api('clients','POST',client(m));
  await api('clients/'+id,'PUT',{...client(m),id:'X'},400);
  await api('managers/'+m,'PUT',{full_name:'Иван',profile_id:'P-001',id:'X'},400);
  await api('managers/'+m,'DELETE',undefined,409);
  await api('clients/'+id,'DELETE');
  await api('managers/'+m,'DELETE');
  await api('managers/'+m,'GET',undefined,404);
  assert.deepEqual((await api('state')).clients,[]);
});

test('Проверка полей, профиля и назначения на несуществующего менеджера', async t => {
  const {api,manager} = await fixture(t);
  const m = await manager();
  await api('clients','POST',{...client(m),name:'  '},400);
  await api('clients','POST',{...client(m),legal_form:2},400);
  await api('clients','POST',client('M-000'),400);
  await api('clients','POST',client(m,'???'),400);
  await api('profiles','POST',{name:'   '},400);
  await api('managers','POST',{full_name:'',profile_id:'P-001'},400);
});

test('После перезапуска SQLite сохраняет изменения и не добавляет демоданные повторно', () => {
  const dir = mkdtempSync(join(tmpdir(),'trvp-test-'));
  const file = join(dir,'test.sqlite');
  let db = openDatabase(file);
  try {
    db.exec("DELETE FROM clients WHERE id='C-1001'");
    db.close();
    db = openDatabase(file);
    assert.equal(db.prepare("SELECT count(*) n FROM clients WHERE id='C-1001'").get().n,0);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  } finally { db.close(); rmSync(dir,{recursive:true}); }
});

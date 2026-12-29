const $ = selector => document.querySelector(selector);
// Вставляем введённые пользователем названия как обычный текст.
function esc(value) {
  const span = document.createElement('span');
  span.textContent = value;
  return span.innerHTML;
}

const profile = id => state.profiles.find(p => p.id === id).name;
const clients = id => state.clients.filter(c => c.manager_id === id);
const manager = () => state.managers.find(m => m.id === selected);
const company = c => c.legal_form + ' «' + c.name + '»';
function action(name, text, id = '') {
  return `<button class="${name}" data-act="${name}" data-id="${id}">${text}</button>`;
}

let state, selected, editingProfiles = false;
async function request(path, method = 'GET', body) {
  const response = await fetch('/api/' + path, {
    method,
    headers: body && { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function showError(message) {
  $('#error').textContent = message;
  $('#error').hidden = false;
}

async function refresh() {
  $('#error').hidden = true;
  state = await request('state');
  if (!manager()) selected = state.managers[0]?.id;
  render();
}

function render() {
  $('#board').hidden = editingProfiles;
  $('#catalog').hidden = !editingProfiles;
  $('#profiles').classList.toggle('active', editingProfiles);
  $('#assignment').classList.toggle('active', !editingProfiles);
  $('h1').textContent = editingProfiles ? 'Профили обслуживания' : 'Распределение клиентов';
  $('#create').textContent = editingProfiles ? 'Добавить профиль' : 'Добавить менеджера';
  if (editingProfiles) {
    $('#catalog').innerHTML = `<table>
      <thead><tr><th>Название профиля</th><th>Количество менеджеров</th></tr></thead>
      <tbody>${state.profiles.map(p => `<tr>
        <td>${esc(p.name)}</td>
        <td>${state.managers.filter(m => m.profile_id === p.id).length}</td>
      </tr>`).join('')}</tbody></table>`;
    return;
  }
  renderList();
  renderClients();
}

function renderClients() {
  const m = manager();
  const panel = $('#detail');
  if (!m) {
    panel.innerHTML = '<p class="empty">Добавьте менеджера, чтобы назначить ему клиентов.</p>';
    return;
  }
  const rows = clients(m.id);
  panel.innerHTML = `
    <div class="banner">
      <div>
        <h2>${esc(m.full_name)}</h2>
        <small>ID ${m.id} · ${esc(profile(m.profile_id))}</small>
      </div>
      <div class="tools">${action('edit','Изменить')}${action('trash','Удалить')}</div>
    </div>
    <div class="client-head">
      <h2>Клиенты (${rows.length} из ${state.limit})</h2>
      <button data-act="add">Добавить клиента</button>
    </div>
    <table>
      <thead><tr><th>Организация</th><th>Профиль</th><th>Действия</th></tr></thead>
      <tbody>${rows.map(c => `
        <tr class="org">
          <td>${esc(company(c))}<small>ID ${c.id}</small></td>
          <td>${esc(profile(c.profile_id))}</td>
          <td><div class="tools">
            ${action('edit','Изменить',c.id)}
            ${action('move','Перевести',c.id)}
            ${action('trash','Удалить',c.id)}
          </div></td>
        </tr>`).join('') || '<tr><td colspan="3">Клиентов пока нет</td></tr>'}
      </tbody>
    </table>`;
}

function renderList() {
  const query = $('#query').value.trim().toLowerCase();
  const results = state.managers.filter(m =>
    [m.full_name, profile(m.profile_id), m.id].some(v => v.toLowerCase().includes(query)));
  $('#list').innerHTML = results.map(m => {
    const count = clients(m.id).length;
    return `<button class="person" data-manager="${m.id}" aria-pressed="${selected === m.id}">
      <span>${esc(m.full_name)}<small>${esc(profile(m.profile_id))}</small></span>
      <span class="load">${count}/${state.limit}</span>
    </button>`;
  }).join('') || '<p class="empty">Менеджеры не найдены</p>';
}

const form = $('#form');
const modal = $('#modal');

function openForm(title, template, record, onSave, description = '') {
  $('#modal-heading').textContent = title;
  $('#record-id').textContent = record.id ? 'ID ' + record.id : '';
  $('#description').textContent = description;
  $('#description').hidden = !description;
  $('#warning').hidden = true;
  $('#fields').innerHTML = template ? $(template).innerHTML : '';

  const fields = form.elements;
  if (fields.profile_id) {
    for (const p of state.profiles) {
      fields.profile_id.add(new Option(p.name, p.id));
    }
  }
  if (fields.manager_id) {
    for (const m of state.managers) {
      const load = clients(m.id).length + '/' + state.limit;
      const text = m.full_name + ' · ' + profile(m.profile_id) + ' · ' + load;
      fields.manager_id.add(new Option(text, m.id));
    }
  }
  for (const input of form.querySelectorAll('[name]')) {
    if (record[input.name] !== undefined) input.value = record[input.name];
  }

  const submit = $('#submit');
  submit.textContent = record.id ? 'Сохранить' : 'Добавить';
  if (!template) submit.textContent = 'Удалить';
  if (template === '#move-form') submit.textContent = 'Перевести';
  submit.classList.toggle('danger', !template);
  modal.showModal();

  form.onsubmit = async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      await onSave(Object.fromEntries(new FormData(form)));
      modal.close();
      $('#query').value = '';
      await refresh();
      $('#list [aria-pressed=true]')?.scrollIntoView({block: 'nearest'});
    } catch (error) {
      if (!modal.open) return showError(error.message);
      $('#warning').textContent = error.message;
      $('#warning').hidden = false;
    } finally {
      submit.disabled = false;
    }
  };
}

function editManager(m = {}) {
  const title = m.id ? 'Изменить менеджера' : 'Добавить менеджера';
  openForm(title, '#manager-form', m, async data => {
    const result = m.id
      ? await request('managers/' + m.id, 'PUT', data)
      : await request('managers', 'POST', data);
    selected = result.id;
  });
}

function editClient(c = { manager_id: selected, profile_id: manager().profile_id }) {
  const title = c.id ? 'Изменить клиента' : 'Добавить клиента';
  openForm(title, '#client-form', c, async data => {
    if (c.id) await request('clients/' + c.id, 'PUT', data);
    else await request('clients', 'POST', data);
    selected = data.manager_id;
  });
}

function moveClient(c) {
  openForm('Перевести клиента', '#move-form', c, async data => {
    if (data.manager_id === c.manager_id) throw new Error('Выберите другого менеджера для перевода.');
    data.name = c.name;
    data.legal_form = c.legal_form;
    data.profile_id = c.profile_id;
    await request('clients/' + c.id, 'PUT', data);
    selected = data.manager_id;
  }, company(c) + ' · ' + profile(c.profile_id));
}

function removeRecord(table, record) {
  const title = table === 'clients' ? 'Удалить клиента?' : 'Удалить менеджера?';
  const name = table === 'clients' ? company(record) : record.full_name;
  openForm(title, null, record, () => request(table + '/' + record.id, 'DELETE'),
    name + '. Это действие нельзя отменить.');
}

$('#close').onclick = $('#cancel').onclick = () => $('#modal').close();
$('#query').oninput = renderList;
$('#assignment').onclick = () => { editingProfiles = false; render(); };
$('#profiles').onclick = () => { editingProfiles = true; render(); };
$('#create').onclick = () => {
  if (editingProfiles) {
    openForm('Добавить профиль', '#profile-form', {}, data => request('profiles', 'POST', data));
  } else {
    editManager();
  }
};
$('#list').onclick = event => {
  const button = event.target.closest('[data-manager]');
  if (!button) return;
  selected = button.dataset.manager;
  render();
  if (matchMedia('(max-width: 800px)').matches) $('#detail').scrollIntoView({block:'start'});
};
$('#detail').onclick = event => {
  const button = event.target.closest('[data-act]');
  if (!button) return;
  const {act, id} = button.dataset;
  if (act === 'add') return editClient();
  if (!id) {
    if (act === 'edit') editManager(manager());
    if (act === 'trash') removeRecord('managers', manager());
    return;
  }
  const client = state.clients.find(c => c.id === id);
  if (act === 'move') moveClient(client);
  if (act === 'edit') editClient(client);
  if (act === 'trash') removeRecord('clients', client);
};
refresh().catch(error => showError('Ошибка загрузки. ' + error.message));

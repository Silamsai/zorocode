'use strict';

// ---------------------------------------------------------------------------
// Settings tab and Extensions view, both built from settings-schema.js
// ---------------------------------------------------------------------------

const settingRows = new Map(); // key -> { row, show }

async function changeSetting(key, value) {
  try {
    await api.updateSettings({ [key]: value });
  } catch (error) {
    showError('Cannot save the setting', error);
  }
}

/** The input for a setting: its element, and how to display a value in it. */
function createControl(setting) {
  const { key, type, title } = setting;
  if (type === 'enum') {
    const select = el('select', {}, ...setting.options.map(({ value, label }) => el('option', { value, textContent: label })));
    select.setAttribute('aria-label', title);
    select.addEventListener('change', () => changeSetting(key, select.value));
    return { node: select, show: (value) => { select.value = value; } };
  }
  if (type === 'boolean') {
    const input = el('input', { type: 'checkbox' });
    input.addEventListener('change', () => changeSetting(key, input.checked));
    return { node: el('label', {}, input, el('span', { textContent: setting.description })), show: (value) => { input.checked = value; } };
  }
  const input = el('input', { type: type === 'number' ? 'number' : 'text', spellcheck: false });
  if (type === 'number') Object.assign(input, { min: setting.min, max: setting.max });
  input.setAttribute('aria-label', title);
  const show = (value) => { input.value = value; };
  input.addEventListener('change', async () => {
    const value = type === 'number' ? input.valueAsNumber : input.value;
    await changeSetting(key, value);
    show(settings[key]); // an invalid value is not accepted
  });
  return { node: input, show };
}

function createSettingRow(setting) {
  const control = createControl(setting);
  const reset = iconButton('discard', 'Reset to Default', () => changeSetting(setting.key, setting.default));
  const row = el('div', { className: 'setting' }, el('h3', {}, setting.title, reset),
    ...(setting.type === 'boolean' ? [] : [el('p', { textContent: setting.description })]), control.node);
  row.dataset.key = setting.key;
  row.searchText = `${setting.group} ${setting.title} ${setting.description} ${setting.key}`.toLowerCase();
  settingRows.set(setting.key, {
    show: (value) => {
      control.show(value);
      row.classList.toggle('modified', value !== setting.default);
      reset.hidden = value === setting.default;
    },
  });
  return row;
}

/** A form to enter or remove the API key. The key itself never comes back to the page. */
function createKeyForm(onSaved = () => {}) {
  const input = el('input', { type: 'password', autocomplete: 'off', spellcheck: false });
  input.setAttribute('aria-label', 'Claude API key');
  const remove = el('button', { type: 'button', textContent: 'Remove' });
  const form = el('form', { className: 'key-form' }, input, el('button', { className: 'primary', textContent: 'Save' }), remove);
  const refresh = async () => {
    const hasKey = await api.chat.hasKey();
    input.placeholder = hasKey ? 'A key is saved' : 'sk-ant-…';
    remove.hidden = !hasKey;
  };
  const store = async (key) => {
    try {
      const isPermanent = await api.chat.setKey(key);
      input.value = '';
      if (!isPermanent) showError('API key', 'This system offers no secure storage, so the key is only kept until you close Zoro Code');
      await refresh();
      if (key) onSaved();
    } catch (error) {
      showError('Cannot save the key', error);
    }
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (input.value.trim()) store(input.value);
  });
  remove.addEventListener('click', () => store(''));
  refresh();
  form.refresh = refresh;
  return form;
}

let settingsKeyForm = null;

function setupSettingsViews() {
  const groups = [...new Set(SETTINGS.map((s) => s.group))];
  const list = el('div', { className: 'settings-list' });
  const sections = groups.map((group) => {
    const section = el('section', {}, el('h2', { textContent: group }));
    if (group === 'Zoro') {
      settingsKeyForm = createKeyForm();
      const row = el('div', { className: 'setting' }, el('h3', { textContent: 'Claude API Key' }),
        el('p', { textContent: 'Create one at platform.claude.com. It is stored encrypted on this computer, not in settings.json.' }), settingsKeyForm);
      row.searchText = 'zoro claude api key';
      section.append(row);
    }
    section.append(...SETTINGS.filter((s) => s.group === group).map(createSettingRow));
    return section;
  });
  list.append(...sections);

  const none = el('p', { className: 'empty', textContent: 'No settings match.', hidden: true });
  list.append(none);
  const search = el('input', { type: 'text', id: 'settings-search', placeholder: 'Search settings', spellcheck: false });
  search.setAttribute('aria-label', 'Search settings');
  search.addEventListener('input', () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    for (const section of sections) {
      const rows = [...section.querySelectorAll('.setting')];
      for (const row of rows) row.hidden = !words.every((word) => row.searchText.includes(word));
      section.hidden = rows.every((row) => row.hidden);
    }
    none.hidden = !sections.every((section) => section.hidden);
  });
  const openJson = el('button', { textContent: 'Open settings.json' });
  openJson.dataset.command = 'settings.openFile';

  const nav = el('nav', { className: 'settings-groups' }, ...groups.map((group, i) => {
    const button = el('button', { textContent: group });
    button.addEventListener('click', () => {
      search.value = '';
      search.dispatchEvent(new Event('input'));
      list.scrollTop = sections[i].offsetTop;
    });
    return button;
  }));
  $('settings').append(el('div', { className: 'settings-top' }, search, openJson), el('div', { className: 'settings-main' }, nav, list));

  $('extension-input').addEventListener('input', renderExtensions);
}

function renderExtensions() {
  const query = $('extension-input').value.trim().toLowerCase();
  const matches = SETTINGS.filter((s) => s.extension && `${s.title} ${s.description}`.toLowerCase().includes(query));
  $('extension-list').replaceChildren(...matches.map((setting) => {
    const isOn = settings[setting.key];
    const button = el('button', { textContent: isOn ? 'Disable' : 'Enable' });
    button.setAttribute('aria-label', `${button.textContent} ${setting.title}`);
    button.addEventListener('click', () => changeSetting(setting.key, !isOn));
    const node = el('div', { className: `extension${isOn ? '' : ' off'}` }, icon(setting.extension),
      el('div', { className: 'body' }, el('h3', { textContent: setting.title }), el('p', { textContent: setting.description })), button);
    node.dataset.extension = setting.key;
    return node;
  }));
  if (!matches.length) $('extension-list').append(el('p', { className: 'empty', textContent: 'No extensions match.' }));
}

/** Show the current values after any change, wherever it was made. */
function refreshSettingsViews() {
  for (const [key, { show }] of settingRows) show(settings[key]);
  renderExtensions();
  $('chat-model').value = settings.zoroModel;
}

addCommand('settings.open', 'Preferences: Open Settings', 'Mod+,', () => {
  let tab = tabs.find((t) => t.kind === 'settings');
  if (!tab) {
    tab = { kind: 'settings', path: '', key: 'settings', title: 'Settings' };
    addTab(tab);
  }
  settingsKeyForm.refresh();
  activateTab(tab);
  $('settings-search').focus();
});
addViewCommand('extensions', 'Extensions', 'Mod+Shift+X', () => $('extension-input').focus());

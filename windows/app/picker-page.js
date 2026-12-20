'use strict';
const list = document.getElementById('list');
async function load() {
  const windows = await window.lensPicker.list();
  list.replaceChildren();
  if (!windows.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = 'No windows found. Start the phone mirror, then press Refresh.';
    list.append(p);
    return;
  }
  for (const w of windows) {
    const b = document.createElement('button');
    b.className = 'win';
    b.type = 'button';
    if (w.thumbnail) { const img = document.createElement('img'); img.alt = ''; img.src = w.thumbnail; b.append(img); }
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = w.name;
    b.append(name);
    if (w.mirror) { const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = 'Phone mirror'; b.append(tag); }
    b.addEventListener('click', () => window.lensPicker.choose(w.id));
    list.append(b);
  }
  list.querySelector('button')?.focus();
}
document.getElementById('refresh').addEventListener('click', load);
document.getElementById('cancel').addEventListener('click', () => window.lensPicker.cancel());
document.addEventListener('keydown', e => { if (e.key === 'Escape') window.lensPicker.cancel(); });
load();

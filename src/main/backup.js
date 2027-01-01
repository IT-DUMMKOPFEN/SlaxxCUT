/* SlaxxCUT – backup versions of projects (main process). Done by IT-DUMMKOPFEN */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KEEP = 20;        // versions per project
const PROJECTS = 40;    // projects, oldest are removed first
const NAME = /^[\w-]+\.json$/, KEY = /^[0-9a-f]{16}$/;

const files = (d) => fs.readdirSync(d).filter(f => NAME.test(f) && f !== 'meta.json').sort().reverse(); // newest first

/** id: project path or the id of an unsaved project; data: serialized project */
function write(dir, id, meta, data) {
  const key = crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 16);
  const d = path.join(dir, key);
  fs.mkdirSync(d, { recursive: true });
  const project = JSON.parse(data);
  const body = JSON.stringify(Object.assign({}, project, { savedAt: null }));
  const sum = crypto.createHash('sha1').update(body).digest('hex');
  const mf = path.join(d, 'meta.json');
  let old = {}; try { old = JSON.parse(fs.readFileSync(mf, 'utf8')); } catch (e) { /* new */ }
  if (old.sum === sum && files(d).length) return null; // nothing changed since the last version
  const now = Date.now();
  let name = String(now) + '.json';
  for (let i = 1; fs.existsSync(path.join(d, name)); i++) name = now + '-' + i + '.json';
  // write completely first, then rename – a crash never leaves half a backup
  const tmp = path.join(d, name + '.tmp');
  fs.writeFileSync(tmp, JSON.stringify({ name: meta.name, path: meta.path, time: now, clips: project.clips.length, project }));
  fs.renameSync(tmp, path.join(d, name));
  const info = Object.assign({}, old.info, { [name]: project.clips.length });
  for (const f of files(d).slice(KEEP)) { fs.unlinkSync(path.join(d, f)); delete info[f]; }
  fs.writeFileSync(mf, JSON.stringify({ name: meta.name, path: meta.path, time: now, sum, info }));
  const all = list(dir);
  for (const p of all.slice(PROJECTS)) fs.rmSync(path.join(dir, p.key), { recursive: true, force: true });
  return name;
}

/** [{ key, name, path, time, versions: [{ file, time, clips }] }], newest first */
function list(dir) {
  const out = [];
  let keys = []; try { keys = fs.readdirSync(dir).filter(k => KEY.test(k)); } catch (e) { return out; }
  for (const key of keys) {
    try {
      const d = path.join(dir, key), m = JSON.parse(fs.readFileSync(path.join(d, 'meta.json'), 'utf8'));
      const versions = files(d).map(f => ({ file: f, time: parseInt(f, 10), clips: (m.info || {})[f] }));
      if (versions.length) out.push({ key, name: m.name, path: m.path, time: m.time, versions });
    } catch (e) { /* damaged entry */ }
  }
  return out.sort((a, b) => b.time - a.time);
}

function read(dir, key, name) {
  if (!KEY.test(key) || !NAME.test(name)) throw new Error('Invalid backup');
  return fs.readFileSync(path.join(dir, key, name), 'utf8');
}

module.exports = { write, list, read };

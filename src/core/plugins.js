import fs from 'node:fs';
import path from 'node:path';

const safeId = id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(id);
export function createPluginRegistry(dir) {
  const root = path.resolve(dir);
  fs.mkdirSync(root, { recursive: true });
  const list = () => fs.readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory()).flatMap(entry => {
    const folder = path.join(root, entry.name);
    if (!safeId(entry.name) || fs.lstatSync(folder).isSymbolicLink()) return [];
    const mf = path.join(folder, 'plugin.json');
    if (!fs.existsSync(mf)) return [];
    try {
      const manifest = JSON.parse(fs.readFileSync(mf, 'utf8'));
      if (!safeId(manifest.id) || manifest.id !== entry.name) return [];
      const skill = manifest.entrypoints?.skill || 'skill.md';
      if (path.isAbsolute(skill) || skill.split(/[\\/]/).includes('..')) return [];
      const docPath = path.resolve(folder, skill);
      if (!docPath.startsWith(folder + path.sep) || !fs.existsSync(docPath) || fs.lstatSync(docPath).isSymbolicLink()) return [];
      // Description-first: avoid reading complete skill.md at discovery time
      // when the manifest already provides searchable metadata.
      const preview = manifest.description ? '' : fs.readFileSync(docPath,'utf8').slice(0,350);
      return [{
        id: manifest.id, name: manifest.name || manifest.id, version: manifest.version || '0.0.0',
        description: String(manifest.description || preview).slice(0, 500),
        capabilities: { skill: !!manifest.capabilities?.skill, tools: !!manifest.capabilities?.tools },
        permissions: manifest.permissions || [], enabled: true, skillPath: docPath
      }];
    } catch { return []; }
  });
  return {
    discover(query = '') {
      const q = String(query).trim().toLowerCase();
      return list().filter(p => !q || (p.name + ' ' + p.description).toLowerCase().includes(q))
        .map(({ skillPath, ...publicInfo }) => publicInfo);
    },
    readSkill(id) {
      if (!safeId(id)) return null;
      const p = list().find(p => p.id === id);
      if (!p) return null;
      return { ...this.discover().find(p => p.id === id), content: fs.readFileSync(p.skillPath, 'utf8') };
    }
  };
}

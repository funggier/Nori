import * as monaco from 'monaco-editor';

const workers = {
  editor: './editor.worker.js',
  json: './json.worker.js',
  css: './css.worker.js', scss: './css.worker.js', less: './css.worker.js',
  html: './html.worker.js', handlebars: './html.worker.js', razor: './html.worker.js',
  typescript: './ts.worker.js', javascript: './ts.worker.js',
};

globalThis.MonacoEnvironment = {
  getWorker(_, label) {
    return new Worker(new URL(workers[label] || workers.editor, import.meta.url), {
      type: 'module', name: 'nori-monaco-' + label,
    });
  }
};

export {monaco};

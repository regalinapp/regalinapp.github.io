// Genera dist/regalin-function.ts: la función de Supabase en UN solo archivo,
// para pegarla en el editor web de Supabase (Edge Functions → Deploy via Editor).
const fs = require('fs');
const path = require('path');
const read = (...p) => fs.readFileSync(path.join(__dirname, ...p), 'utf8');
const core = read('supabase', 'functions', '_shared', 'core.js');
const api = read('supabase', 'functions', '_shared', 'api.js');
let index = read('supabase', 'functions', 'regalin', 'index.ts');
const imports = ["import '../_shared/core.js';\n", "import '../_shared/api.js';\n"];
for (const i of imports) { if (!index.includes(i)) throw new Error('Falta ' + i); index = index.replace(i, ''); }
const out = '// @ts-nocheck\n// Archivo generado con "node build-function.js". No editar a mano: cambia supabase/functions/.\n' +
  index.replace(/^(import [^\n]+\n)/m, (m) => m + '\n// ---- core.js ----\n' + core + '\n// ---- api.js ----\n' + api + '\n');
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist', 'regalin-function.ts'), out);
console.log('dist/regalin-function.ts listo (' + Math.round(out.length / 1024) + ' KB)');

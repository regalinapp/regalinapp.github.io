// Genera dist/demo.html: una sola página que funciona sin servidor (modo demo).
const fs = require('fs');
const path = require('path');
const read = (...p) => fs.readFileSync(path.join(__dirname, ...p), 'utf8');
const core = read('supabase', 'functions', '_shared', 'core.js');
const api = read('supabase', 'functions', '_shared', 'api.js');
const app = read('web', 'app.js');
if (/<\/script/i.test(core + api + app)) throw new Error('Hay un </script> dentro del JS');
const html = read('web', 'index.html')
  .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n?/, '')
  .replace(/<script src="config\.js(\?v=\d+)?"><\/script>/, () => '<script>window.REGALIN_DEMO=true;</script>')
  .replace(/<script src="core\.js(\?v=\d+)?"><\/script>/, () => '<script>\n' + core + '</script>')
  .replace(/<script src="api\.js(\?v=\d+)?"><\/script>/, () => '<script>\n' + api + '</script>')
  .replace(/<script src="app\.js(\?v=\d+)?"><\/script>/, () => '<script>\n' + app + '</script>');
if (/src="(config|core|api|app)\.js/.test(html)) throw new Error('Quedó un script sin incrustar');
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist', 'demo.html'), html);
console.log('dist/demo.html listo (' + Math.round(html.length / 1024) + ' KB)');

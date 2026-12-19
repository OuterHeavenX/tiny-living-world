// Bundle the game's existing ES modules into a self-contained HTML file.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(resolve(root,path),'utf8');
const imports = {};
const cdn = 'https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js';

function rewrite(source, file) {
  return source.replace(/\bfrom\s*(['"])(\.{1,2}\/[^'"]+\.js|https:\/\/cdn\.jsdelivr\.net\/[^'"]+\.js)\1/g,
    (_,quote,ref) => {
      const path = ref===cdn ? 'node_modules/three/build/three.module.js' : posix.join(posix.dirname(file),ref);
      const key = 'willowbrook/'+path;
      if (!Object.hasOwn(imports,key)) {
        imports[key] = null;
        const code = rewrite(read(path),path);
        imports[key] = 'data:text/javascript;base64,'+Buffer.from(code).toString('base64');
      }
      return 'from '+quote+key+quote;
    });
}
const output = resolve(root,'dist/Willowbrook.html');
const html = rewrite(read('index.html'),'index.html')
  .replace('<link rel="stylesheet" href="./src/live.css">',()=>'<style>'+read('src/live.css')+'</style>')
  .replace('<script type="module">',()=>[
    '<!-- Three.js\n'+read('node_modules/three/LICENSE')+'-->',
    '<script type="importmap">'+JSON.stringify({imports})+'</script>',
    '<script type="module">'
  ].join('\n'));
mkdirSync(dirname(output),{recursive:true});
writeFileSync(output,html);
console.log('Wrote '+output+' with '+Object.keys(imports).length+' embedded modules.');

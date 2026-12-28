// Builds the pages into self-contained HTML files and bundles everything into dist/quiz.cjs.
import { build } from 'esbuild';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';

const target = ['chrome100', 'safari15', 'firefox100'];

async function fonts() {
  const face = async (family, pkg, weight) => {
    const parts = [['latin-ext', 'U+0100-02BA,U+1E00-1E9F,U+20A0-20C0'], ['latin', 'U+0000-00FF,U+2000-206F,U+20AC,U+2122,U+2190-2193,U+2212']];
    return (await Promise.all(parts.map(async ([subset, range]) => {
      const file = await readFile(`node_modules/@fontsource/${pkg}/files/${pkg}-${subset}-${weight}-normal.woff2`);
      return `@font-face{font-family:"${family}";font-weight:${weight};font-display:swap;unicode-range:${range};src:url(data:font/woff2;base64,${file.toString('base64')}) format("woff2")}`;
    }))).join('\n');
  };
  return (await Promise.all([
    face('Barlow', 'barlow', 500), face('Barlow', 'barlow', 700), face('Barlow Condensed', 'barlow-condensed', 700),
  ])).join('\n');
}

async function page(name, fontCss) {
  const bundle = async (entry, loader) => {
    const out = await build({ entryPoints: [entry], bundle: true, minify: true, write: false, target, charset: 'utf8', format: loader === 'js' ? 'iife' : undefined });
    return out.outputFiles[0].text.trim();
  };
  const [html, base, css, js] = await Promise.all([
    readFile(`src/web/${name}.html`, 'utf8'), bundle('src/web/base.css'), bundle(`src/web/${name}.css`), bundle(`src/web/${name}.ts`, 'js'),
  ]);
  const inject = { '/*css*/': `${fontCss}\n${base}\n${css}`, '/*js*/': js.replaceAll('</script', '<\\/script') };
  const out = html.replace(/\/\*(css|js)\*\//g, (mark) => inject[mark]);
  await writeFile(`build/${name}.html`, out);
}

await mkdir('build', { recursive: true });
const fontCss = await fonts();
await Promise.all(['phone', 'tv', 'admin', 'editor'].map((name) => page(name, fontCss)));

const server = { bundle: true, platform: 'node', target: 'node18', charset: 'utf8', loader: { '.html': 'text' }, logLevel: 'warning' };
if (process.argv.includes('--test')) {
  const tests = (await readdir('test')).filter((f) => f.endsWith('.test.ts')).map((f) => `test/${f}`);
  await build({ ...server, entryPoints: tests, outdir: 'build/test', outExtension: { '.js': '.cjs' } });
} else {
  await build({ ...server, entryPoints: ['src/server/index.ts'], outfile: 'dist/quiz.cjs' });
  console.log('dist/quiz.cjs');
}

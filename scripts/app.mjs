// Puts Node and dist/quiz.cjs into one program, so the game runs on a computer without Node.
// Makes it for the system and the processor it runs on: dist/app/QuizApp has the program and the starting data.
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 25 || (major === 25 && minor < 5)) {
  console.error(`Making the app needs Node.js 25.5 or newer, this is ${process.versions.node}.`);
  process.exit(1);
}

const windows = process.platform === 'win32';
const out = path.resolve('dist/app/QuizApp');
const program = path.join(out, windows ? 'QuizApp.exe' : 'QuizApp');

/** Windows shows the name in the firewall question and in the task manager, where "Node.js" would tell nobody anything. */
async function brandedNode() {
  const ResEdit = await import('resedit');
  const { version, description } = JSON.parse(await readFile('package.json', 'utf8'));
  // The signature of Node would not match the changed file, so it goes.
  const exe = ResEdit.NtExecutable.from(await readFile(process.execPath), { ignoreCert: true });
  const resources = ResEdit.NtExecutableResource.from(exe);
  const icon = ResEdit.Data.IconFile.from(await readFile('assets/icon.ico'));
  const [group] = ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries);
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group?.id ?? 1, group?.lang ?? 1033, icon.icons.map((i) => i.data));
  const [info] = ResEdit.Resource.VersionInfo.fromEntries(resources.entries);
  const numbers = [...version.split('.').map((n) => parseInt(n, 10) || 0), 0];
  info.setFileVersion(...numbers);
  info.setProductVersion(...numbers);
  for (const language of info.getAllLanguagesForStringValues()) {
    info.setStringValues(language, {
      CompanyName: 'QuizApp', FileDescription: 'QuizApp', ProductName: 'QuizApp', InternalName: 'QuizApp', OriginalFilename: 'QuizApp.exe',
      FileVersion: version, ProductVersion: version, Comments: description,
    });
  }
  info.outputToResourceEntries(resources.entries);
  resources.outputResource(exe);
  await writeFile('build/node.exe', Buffer.from(exe.generate()));
  return path.resolve('build/node.exe');
}

await mkdir(out, { recursive: true });
await mkdir('build', { recursive: true });
await rm(program, { force: true });
await writeFile('build/app.json', JSON.stringify({
  main: 'dist/quiz.cjs', output: program, executable: windows ? await brandedNode() : process.execPath,
  disableExperimentalSEAWarning: true, execArgvExtension: 'none',
}));
execFileSync(process.execPath, ['--build-sea', 'build/app.json'], { stdio: 'inherit' });

// Data somebody has already played with stays. What is in git goes in, private quizzes do not.
if (!existsSync(path.join(out, 'data'))) {
  execFileSync('git', ['archive', '-o', 'build/app-files.tar', 'HEAD', 'data', 'docs/usage.md', 'docs/images']);
  execFileSync('tar', ['-xf', '../../../build/app-files.tar'], { cwd: out });
}
// The licence of Node asks to be handed on with it.
const root = path.dirname(process.execPath);
const licence = [path.join(root, 'LICENSE'), path.join(root, '..', 'LICENSE')].find((f) => existsSync(f));
if (!licence) throw new Error(`The licence of Node.js is not next to ${process.execPath}.`);
await copyFile(licence, path.join(out, 'LICENSE-node.txt'));
await copyFile('LICENSE', path.join(out, 'LICENSE.txt'));
console.log(program);

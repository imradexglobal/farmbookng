import { spawnSync } from 'node:child_process';
import path from 'node:path';

const javaExecutable = process.env.JAVA_HOME
  ? path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java')
  : 'java';
const result = spawnSync(javaExecutable, ['-version'], { encoding: 'utf8' });
const output = `${result.stdout || ''}\n${result.stderr || ''}`;
const match = output.match(/version\s+"(\d+)/i);
const major = match ? Number(match[1]) : NaN;

if (result.error || !Number.isFinite(major)) {
  console.error('Could not find Java. Firebase emulators require JDK 21 or newer.');
  if (result.error?.message) console.error(result.error.message);
  process.exit(1);
}

console.log(`Java ${major} detected.`);
if (major < 21) {
  console.error('Firebase emulators require JDK 21 or newer.');
  process.exit(1);
}

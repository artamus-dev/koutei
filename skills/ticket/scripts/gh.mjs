import { execFileSync } from 'node:child_process';

// Match review-duty's argv-based override, including its Windows test launcher.
export function runGh(args, options = {}) {
  const [command, ...prefix] = process.env.TTS_GH ? JSON.parse(process.env.TTS_GH) : ['gh'];
  return execFileSync(command, [...prefix, ...args], { encoding: 'utf8', timeout: 30000, maxBuffer: 32 << 20, windowsHide: true, ...options });
}

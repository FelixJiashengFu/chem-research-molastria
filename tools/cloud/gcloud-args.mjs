// Only fixed switches, generated names and validated resource identifiers reach the CLI.
// Local paths, including spaces and non-ASCII names, are supplied to fs and spawn's cwd.
export function checkResource(value, kind) {
  const pattern = kind === 'project' ? /^[A-Za-z0-9][A-Za-z0-9.:-]*$/ : /^[a-z0-9][a-z0-9-]*$/;
  if (typeof value !== 'string' || !pattern.test(value)) throw Error('Invalid Google Cloud ' + kind);
  return value;
}
export function decimal(value, flag) {
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value))) throw Error(flag + ' needs a non-negative integer');
  return Number(value);
}
export function invocation(args, platform = process.platform) {
  if (!args.every((a) => typeof a === 'string' && /^[a-zA-Z0-9 _.:=*()/-]+$/.test(a))) throw Error('Unexpected gcloud argument');
  if (platform !== 'win32') return { file: 'gcloud', args, windowsVerbatimArguments: false };
  // The Cloud SDK installs gcloud.cmd. Only validated ASCII tokens and fixed commands
  // can reach cmd.exe. Disable AutoRun and delayed expansion, and quote every argument.
  const cmd = '"gcloud.cmd ' + args.map((a) => '"' + a + '"').join(' ') + '"';
  return { file: 'cmd.exe', args: ['/d', '/v:off', '/s', '/c', cmd], windowsVerbatimArguments: true };
}

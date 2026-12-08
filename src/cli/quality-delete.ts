import { posix, win32 } from 'node:path';

interface DeleteScope {
  cwd: string;
  home: string;
  repo?: string;
  windows: boolean;
}

const REMOVE_ITEM = new Set(['remove-item', 'ri', 'rm', 'rmdir', 'del', 'erase', 'rd']);
const HOME_VAR = /^(?:\$\{HOME\}|\$HOME|\$env:(?:USERPROFILE|HOME)|%USERPROFILE%)(?=$|[/\\])/i;

function resolveTarget(word: string, scope: DeleteScope): string {
  const path = scope.windows ? win32 : posix;
  let expanded = unquote(word);
  if (!scope.windows) expanded = expanded.replace(/\\([ \t;&|])/g, '$1');
  if (scope.windows || !/^['"]/.test(word)) expanded = expanded.replace(/^~(?=$|[/\\])/, () => scope.home);
  if (scope.windows || !word.startsWith("'")) expanded = expanded.replace(HOME_VAR, () => scope.home);
  const resolved = path.resolve(scope.cwd, expanded);
  return scope.windows ? resolved.toLowerCase() : resolved;
}

function protectedTarget(word: string, scope: DeleteScope, glob: boolean): boolean {
  const path = scope.windows ? win32 : posix;
  const target = resolveTarget(word, scope);
  const wildcard = ['*', '*.*', '.*'].includes(path.basename(target)) && (scope.windows || !/['"]\s*$/.test(word));
  const directory = glob && wildcard ? path.dirname(target) : target;
  return directory === path.parse(directory).root
    || directory === resolveTarget(scope.home, scope)
    || (scope.repo !== undefined && directory === resolveTarget(scope.repo, scope))
    || directory.split(path.sep).includes('.git');
}

function unquote(word: string): string {
  return word.replace(/"([^"]*)"|'([^']*)'/g, (_, double, single) => double ?? single);
}

function deleteTargets(exe: string, args: string[]): { targets: string[]; glob: boolean } | undefined {
  const end = exe === 'rm' ? args.indexOf('--') : -1;
  const options = end < 0 ? args : args.slice(0, end);
  if (options.some(arg => /^(?:--help|--version|-\?|\/\?|-whatif(?::\$true)?)$/i.test(arg))) return undefined;
  if (REMOVE_ITEM.has(exe) && args.some(arg => /^-recurse(?::\$true)?$/i.test(arg))
    && args.some(arg => /^-force(?::\$true)?$/i.test(arg))) {
    const targets = args.filter(arg => !arg.startsWith('-'))
      .flatMap(arg => arg.match(/(?:"[^"]*"|'[^']*'|[^,'"])+/g) ?? []);
    return { targets, glob: !args.some(arg => /^-literalpath$/i.test(arg)) };
  }
  const cmdArgs = args.flatMap(arg => /^\/(?:[sqf])+$/i.test(arg) ? [...arg.slice(1).toLowerCase()].map(flag => `/${flag}`) : [arg]);
  if (['del', 'erase', 'rd', 'rmdir'].includes(exe) && cmdArgs.includes('/s') && cmdArgs.includes('/q')) {
    return { targets: cmdArgs.filter(arg => !/^\/[a-z]$/i.test(arg)), glob: exe === 'del' || exe === 'erase' };
  }
  if (exe !== 'rm') return undefined;
  const recursive = options.some(option => option === '--recursive' || /^-[^-]*[rR]/.test(option));
  const forced = options.some(option => option === '--force' || /^-[^-]*f/.test(option));
  if (!recursive || !forced) return undefined;
  const targets = args.filter((arg, index) => index !== end && (!arg.startsWith('-') || (end >= 0 && index > end)));
  return { targets, glob: true };
}

/** Recognize direct, literal shell commands. No expansion or execution of supplied shell text. */
export function blocksDestructiveDelete(command: string, initialScope: DeleteScope, depth = 0): boolean {
  if (command.length > 128_000 || depth > 2) return false;
  let scope = initialScope;
  // Keep quotes attached to their token and keep separators inside quotes out of the command grammar.
  const lexer = initialScope.windows
    ? /(?<!\S)#[^\r\n]*|[;&|\r\n]+|(?:"[^"]*"|'[^']*'|[^\s"';&|])+/g
    : /(?<!\S)#[^\r\n]*|<<|[;&|\r\n]+|(?:"[^"]*"|'[^']*'|\\[ \t;&|]|[^\s"';&|<])+|</g;
  const tokens = command.match(lexer) ?? [];
  let segment: string[] = [];
  for (const token of [...tokens, ';']) {
    const heredoc = token === '<<';
    if (token.startsWith('#')) continue;
    if (!heredoc && !/^[;&|\r\n]+$/.test(token)) {
      segment.push(token);
      continue;
    }
    const [prefix, operand] = segment;
    const wrapped = prefix && ['sudo', 'command'].includes(executable(prefix)) && operand && !operand.startsWith('-');
    const [head, ...words] = wrapped ? segment.slice(1) : segment;
    segment = [];
    if (!head && heredoc) return false;
    if (!head) continue;
    const exe = executable(head);
    const args = words.map(unquote);
    const unixShell = ['sh', 'bash', 'zsh'].includes(exe);
    if (unixShell || ['cmd', 'pwsh', 'powershell'].includes(exe)) {
      const wrapper = exe === 'cmd' ? /^\/[ck]$/i : /^(?:-command|-[il]*c)$/i;
      const index = args.findIndex(arg => wrapper.test(arg));
      const rest = words.slice(index + 1);
      if (index >= 0 && rest.length) {
        const nested = unixShell || rest.length === 1 ? unquote(rest[0]!) : rest.join(' ');
        if (blocksDestructiveDelete(nested, scope, depth + 1)) return true;
      }
    }
    const deletion = deleteTargets(exe, words);
    if (deletion?.targets.some(target => protectedTarget(target, scope, deletion.glob))) return true;
    if (heredoc) return false; // The remainder may contain a here-document body.
    if (['cd', 'chdir', 'set-location'].includes(exe) && !token.includes('|')) {
      const destination = words.find(arg => !/^(?:\/d|-path)$/i.test(arg));
      if (destination) scope = { ...scope, cwd: resolveTarget(destination, scope) };
    }
  }
  return false;
}

function executable(word: string): string {
  return win32.basename(unquote(word).replace(/^@/, '')).toLowerCase().replace(/\.exe$/, '');
}

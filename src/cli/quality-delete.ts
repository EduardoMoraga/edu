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
  if (scope.windows) expanded = expanded.replace(/^\/([a-z])(?=\/|$)\/?/i, '$1:/');
  const resolved = path.resolve(scope.cwd, expanded);
  return scope.windows ? resolved.toLowerCase() : resolved;
}

function protectedTarget(word: string, scope: DeleteScope, glob: boolean): boolean {
  const path = scope.windows ? win32 : posix;
  const target = resolveTarget(word, scope);
  const wildcard = ['*', '*.*', '.*'].includes(path.basename(target)) && (scope.windows || !/['"]\s*$/.test(word));
  const directory = glob && wildcard ? path.dirname(target) : target;
  if (directory === path.parse(directory).root || directory.split(path.sep).includes('.git')) return true;
  return [scope.home, scope.repo].some(protectedPath => {
    if (!protectedPath) return false;
    const relative = path.relative(directory, resolveTarget(protectedPath, scope));
    if (relative === '') return true;
    const first = relative.split(path.sep)[0]!;
    if (first === '..' || path.isAbsolute(relative)) return false;
    // A broad glob in an ancestor must reach the first directory on the protected path.
    if (!glob || !wildcard) return true;
    const pattern = path.basename(target);
    if (pattern === '.*') return first.startsWith('.');
    return scope.windows || (!first.startsWith('.') && (pattern === '*' || first.includes('.')));
  });
}

function unquote(word: string): string {
  return word.replace(/"([^"]*)"|'([^']*)'/g, (_, double, single) => double ?? single);
}

interface Deletion {
  targets: string[];
  glob: boolean;
}

// PowerShell accepts unique parameter prefixes. Include switches and common parameters
// when checking uniqueness, even if they don't take a path.
const PS_VALUE_PARAMS = [
  'path', 'literalpath', 'filter', 'include', 'exclude', 'credential', 'erroraction', 'warningaction',
  'informationaction', 'progressaction', 'errorvariable', 'warningvariable', 'informationvariable',
  'outvariable', 'outbuffer', 'pipelinevariable',
];
const PS_PARAMS = [...PS_VALUE_PARAMS, 'recurse', 'force', 'whatif', 'confirm', 'debug', 'verbose'];

function powerShellDelete(words: string[]): Deletion | undefined {
  const targets: string[] = [];
  let recurse = false;
  let force = false;
  let literal = false;
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!;
    const flag = /^-([a-z]+)(?::(.*))?$/is.exec(word);
    if (!flag) {
      if (!word.startsWith('-')) targets.push(word);
      continue;
    }
    const prefix = flag[1]!.toLowerCase();
    const matches = PS_PARAMS.includes(prefix) ? [prefix] : PS_PARAMS.filter(name => name.startsWith(prefix));
    const [name] = matches;
    if (matches.length !== 1 || name === undefined) continue;
    const enabled = flag[2] === undefined || /^\$true$/i.test(flag[2]);
    if (name === 'whatif' && enabled) return undefined;
    if (name === 'recurse') recurse = enabled;
    if (name === 'force') force = enabled;
    if (!PS_VALUE_PARAMS.includes(name)) continue;
    const value = flag[2] || words[index + 1];
    if (!flag[2] && value && !value.startsWith('-')) index++;
    if ((name === 'path' || name === 'literalpath') && value && !value.startsWith('-')) {
      targets.push(value);
      literal ||= name === 'literalpath';
    }
  }
  if (!recurse || !force) return undefined;
  return {
    targets: targets.flatMap(arg => arg.match(/(?:"[^"]*"|'[^']*'|[^,'"])+/g) ?? []),
    glob: !literal,
  };
}

function deleteTargets(exe: string, words: string[]): Deletion | undefined {
  const args = words.map(unquote);
  const end = exe === 'rm' ? args.indexOf('--') : -1;
  const options = end < 0 ? args : args.slice(0, end);
  if (options.some(arg => /^(?:--help|--version|-\?|\/\?|-whatif(?::\$true)?)$/i.test(arg))) return undefined;
  const powerShell = REMOVE_ITEM.has(exe) && powerShellDelete(words);
  if (powerShell) return powerShell;
  if (['del', 'erase', 'rd', 'rmdir'].includes(exe)) {
    const switches = args.map(arg => /^(?:(?:\/[a-z])+|\/[sqf]+)$/i.test(arg) ? arg.toLowerCase().replaceAll('/', '') : '');
    const flags = switches.join('');
    if (flags.includes('s') && flags.includes('q')) {
      return { targets: words.filter((_, index) => !switches[index]), glob: exe === 'del' || exe === 'erase' };
    }
  }
  if (exe !== 'rm') return undefined;
  const recursive = options.some(option => option === '--recursive' || /^-[^-]*[rR]/.test(option));
  const forced = options.some(option => option === '--force' || /^-[^-]*f/.test(option));
  if (!recursive || !forced) return undefined;
  const targets = words.filter((_, index) => index !== end && (!args[index]!.startsWith('-') || (end >= 0 && index > end)));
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
  const tokens = [...command.matchAll(lexer), { 0: ';', index: command.length }];
  let segment: typeof tokens = [];
  for (const match of tokens) {
    const token = match[0]!;
    const heredoc = token === '<<';
    if (token.startsWith('#')) continue;
    if (!heredoc && !/^[;&|\r\n]+$/.test(token)) {
      segment.push(match);
      continue;
    }
    const [prefix, operand] = segment.map(item => item[0]!);
    const wrapped = prefix && ['sudo', 'command'].includes(executable(prefix)) && operand && !operand.startsWith('-');
    const commandTokens = wrapped ? segment.slice(1) : segment;
    const [head, ...words] = commandTokens.map(item => item[0]!);
    segment = [];
    if (!head && heredoc) return false;
    if (!head) continue;
    const exe = executable(head);
    const args = words.map(unquote);
    const unixShell = ['sh', 'bash', 'zsh'].includes(exe);
    if (unixShell || ['cmd', 'pwsh', 'powershell'].includes(exe)) {
      const wrapper = exe === 'cmd' ? /^\/[ck]$/i : unixShell ? /^-[a-z]*c$/i : /^(?:-command|-c)$/i;
      const index = args.findIndex(arg => wrapper.test(arg));
      const rest = words.slice(index + 1);
      const passesScriptArgs = unixShell && args.slice(0, index).some(arg => !arg.startsWith('-') || arg === '--');
      if (index >= 0 && rest.length && !passesScriptArgs) {
        let nested = unixShell || rest.length === 1 ? unquote(rest[0]!) : rest.join(' ');
        if (exe === 'cmd') {
          // Keep inner path quotes and spacing intact when removing cmd's outer command quotes.
          const raw = command.slice(commandTokens[index + 2]!.index, match.index).trim();
          nested = raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;
        }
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

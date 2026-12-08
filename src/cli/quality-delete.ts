import { posix, win32 } from 'node:path';

export interface DeleteScope {
  cwd: string;
  home: string;
  repo?: string;
  windows: boolean;
  /** Compare paths case-insensitively, as Windows and default macOS volumes do. Defaults to `windows`. */
  foldCase?: boolean;
}

/** How to read one command: POSIX shells take backslash escapes; cmd has no `#` comments. */
interface Dialect {
  posixShell: boolean;
  comments: boolean;
}

const REMOVE_ITEM = new Set(['remove-item', 'ri', 'rm', 'rmdir', 'del', 'erase', 'rd']);
const HOME_VAR = /^(?:\$\{HOME\}|\$HOME|\$\{env:(?:USERPROFILE|HOME)\}|\$env:(?:USERPROFILE|HOME)|%USERPROFILE%|%HOMEDRIVE%%HOMEPATH%)(?=$|[/\\])/i;
const PWD_VAR = /^(?:\$\{PWD\}|\$PWD|\$\(pwd\)|%CD%)(?=$|[/\\])/i;
const DRIVE_VAR = /^(?:\$\{env:(?:SystemDrive|HOMEDRIVE)\}|\$env:(?:SystemDrive|HOMEDRIVE)|%(?:SystemDrive|HOMEDRIVE)%)(?=$|[/\\])/i;
// PowerShell accepts en, em and horizontal-bar dashes for parameters, as it does `-`.
const PS_PARAMETER = /^[-\u2013\u2014\u2015]([a-z]+)(?::(.*))?$/is;
const PS_OPTION = /^[-\u2013\u2014\u2015]/;
const PS_HELP = /^[-\u2013\u2014\u2015]\?$/;

function resolveTarget(word: string, scope: DeleteScope, posixShell: boolean): string {
  const path = scope.windows ? win32 : posix;
  let expanded = unquote(word);
  if (posixShell) expanded = expanded.replace(/\\([ \t;&|<>(){}])/g, '$1');
  if (scope.windows || !/^['"]/.test(word)) {
    expanded = expanded.replace(/^~([^/\\]*)(?=$|[/\\])/, (_, user: string) => user ? path.join(path.dirname(scope.home), user) : scope.home);
  }
  if (scope.windows || !word.startsWith("'")) expanded = expanded.replace(HOME_VAR, () => scope.home).replace(PWD_VAR, () => scope.cwd);
  if (scope.windows) {
    expanded = expanded.replace(/^\\\\[?.]\\(?=[a-z]:)/i, '').replace(DRIVE_VAR, () => win32.parse(scope.home).root.slice(0, 2));
    expanded = expanded.replace(/^\/([a-z])(?=\/|$)\/?/i, '$1:/');
  }
  const resolved = path.resolve(scope.cwd, expanded);
  return (scope.foldCase ?? scope.windows) ? resolved.toLowerCase() : resolved;
}

/** A shell glob as a test for one path segment. POSIX globs skip dot names unless the pattern starts with a dot. */
function globMatcher(pattern: string, windows: boolean): ((name: string) => boolean) | undefined {
  if (!/[*?[]/.test(pattern)) return undefined;
  // cmd reads `*.*` as every name, with or without a dot.
  const patterns = windows && pattern.endsWith('.*') ? [pattern, pattern.slice(0, -2) || '*'] : [pattern];
  const tests = patterns.map(glob => {
    let source = windows || glob.startsWith('.') ? '' : String.raw`(?!\.)`;
    for (let index = 0; index < glob.length; index++) {
      const char = glob[index]!;
      const end = char === '[' ? glob.indexOf(']', index + 2) : -1;
      if (char === '*') source += '.*';
      else if (char === '?') source += '.';
      else if (end > 0) {
        source += `[${glob.slice(index + 1, end).replace(/^[!^]/, '^').replace(/[\\\]]/g, '\\$&')}]`;
        index = end;
      } else source += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    try {
      return new RegExp(`^${source}$`, 's');
    } catch {
      return undefined;
    }
  });
  return name => tests.some(test => test?.test(name));
}

function protectedTarget(word: string, scope: DeleteScope, glob: boolean, posixShell: boolean): boolean {
  const path = scope.windows ? win32 : posix;
  const target = resolveTarget(word, scope, posixShell);
  const pattern = path.basename(target);
  // A quoted POSIX glob is a literal name.
  const matches = glob && (scope.windows || !/['"]\s*$/.test(word)) ? globMatcher(pattern, scope.windows) : undefined;
  const directory = matches ? path.dirname(target) : target;
  if (directory.split(path.sep).some(part => part.toLowerCase() === '.git')) return true;
  const root = directory === path.parse(directory).root;
  // A broad glob such as `*` or `*.*` empties its directory.
  const broad = pattern.replace(/\[[^\]]*\]|[*?.]/g, '') === '';
  if (root && (!matches || broad)) return true;
  const repo = scope.repo && resolveTarget(scope.repo, scope, false);
  if (matches && directory === repo && matches('.git')) return true;
  return [scope.home, repo].some(protectedPath => {
    if (!protectedPath) return false;
    const relative = path.relative(directory, resolveTarget(protectedPath, scope, false));
    if (relative === '') return !matches || broad;
    const first = relative.split(path.sep)[0]!;
    if (first === '..' || path.isAbsolute(relative)) return false;
    return !matches || matches(first);
  });
}

function unquote(word: string): string {
  return word.replace(/"([^"]*)"|'([^']*)'/g, (_, double, single) => double ?? single);
}

/** One level of POSIX brace expansion, such as `~/{*,.*}`. */
function expandBraces(word: string): string[] {
  const match = /^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/s.exec(word);
  return match ? match[2]!.split(',').map(part => `${match[1]}${part}${match[3]}`) : [word];
}

interface Deletion {
  targets: string[];
  glob: boolean;
  /** PowerShell deletes the items piped into it when no path is given. */
  piped?: boolean;
}

/** What Get-ChildItem or Get-Item sends down a pipeline: the children of each path, or each path itself. */
function listedPaths(exe: string, words: string[]): string[] {
  const paths: string[] = [];
  let pattern = '*';
  for (let index = 0; index < words.length; index++) {
    const word = unquote(words[index]!);
    const named = /^-(?:path|literalpath|lp)(?::(.+))?$/i.exec(word);
    if (named) {
      const value = named[1] ?? words[++index];
      if (value) paths.push(value);
    } else if (/^-(?:filter|include)$/i.test(word)) {
      pattern = unquote(words[++index] ?? '*');
    } else if (word.startsWith('-')) {
      if (/^-(?:exclude|depth|attributes)$/i.test(word)) index++;
    } else {
      paths.push(words[index]!);
    }
  }
  const items = (paths.length ? paths : ['.']).flatMap(path => path.match(/(?:"[^"]*"|'[^']*'|[^,'"])+/g) ?? []);
  return ['gi', 'get-item'].includes(exe) ? items : items.map(path => `${unquote(path).replace(/[/\\]$/, '')}/${pattern}`);
}

// PowerShell accepts unique parameter prefixes and rejects ambiguous ones. Include switches and common parameters
// when checking uniqueness, even if they don't take a path.
const PS_VALUE_PARAMS = [
  'path', 'literalpath', 'filter', 'include', 'exclude', 'credential', 'erroraction', 'warningaction',
  'informationaction', 'progressaction', 'errorvariable', 'warningvariable', 'informationvariable',
  'outvariable', 'outbuffer', 'pipelinevariable',
];
const PS_PARAMS = [...PS_VALUE_PARAMS, 'recurse', 'force', 'whatif', 'confirm', 'debug', 'verbose'];
const PS_ALIASES: Record<string, string> = {
  ea: 'erroraction', ev: 'errorvariable', wa: 'warningaction', wv: 'warningvariable', infa: 'informationaction',
  iv: 'informationvariable', ov: 'outvariable', ob: 'outbuffer', pv: 'pipelinevariable', proga: 'progressaction',
  cf: 'confirm', wi: 'whatif', db: 'debug', vb: 'verbose',
};

function powerShellDelete(words: string[]): Deletion | undefined {
  const targets: string[] = [];
  let recurse = false;
  let literal = false;
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!;
    if (PS_HELP.test(word)) return undefined;
    const flag = PS_PARAMETER.exec(word);
    if (!flag) {
      if (!PS_OPTION.test(word)) targets.push(word);
      continue;
    }
    const prefix = flag[1]!.toLowerCase();
    const alias = PS_ALIASES[prefix];
    const matches = alias ? [alias] : PS_PARAMS.includes(prefix) ? [prefix] : PS_PARAMS.filter(name => name.startsWith(prefix));
    if (matches.length > 1) return undefined; // PowerShell refuses the whole command.
    const [name] = matches;
    if (name === undefined) continue;
    const enabled = flag[2] === undefined || /^\$true$/i.test(flag[2]);
    if (name === 'whatif' && enabled) return undefined;
    if (name === 'recurse') recurse = enabled;
    if (!PS_VALUE_PARAMS.includes(name)) continue;
    const value = flag[2] || words[index + 1];
    if (!flag[2] && value && !PS_OPTION.test(value)) index++;
    if ((name === 'path' || name === 'literalpath') && value && !PS_OPTION.test(value)) {
      targets.push(value);
      literal ||= name === 'literalpath';
    }
  }
  // Without a TTY nothing prompts, so -Recurse alone deletes all but hidden and read-only items.
  if (!recurse) return undefined;
  return {
    targets: targets.flatMap(arg => arg.match(/(?:"[^"]*"|'[^']*'|[^,'"])+/g) ?? []),
    glob: !literal,
    piped: targets.length === 0,
  };
}

function deleteTargets(exe: string, words: string[]): Deletion | undefined {
  const args = words.map(unquote);
  const powerShell = REMOVE_ITEM.has(exe) && powerShellDelete(words);
  if (powerShell) return powerShell;
  if (['del', 'erase', 'rd', 'rmdir'].includes(exe) && !args.includes('/?')) {
    const switches = args.map(arg => /^(?:(?:\/[a-z])+|\/[sqf]+)$/i.test(arg) ? arg.toLowerCase().replaceAll('/', '') : '');
    // Without /q, cmd asks for confirmation on stdin, which an agent's shell may answer.
    if (switches.join('').includes('s')) {
      return { targets: words.filter((_, index) => !switches[index]), glob: exe === 'del' || exe === 'erase' };
    }
  }
  if (exe !== 'rm') return undefined;
  const targets: string[] = [];
  let recursive = false;
  let operands = false;
  for (let index = 0, end = false; index < args.length; index++) {
    const arg = args[index]!;
    if (end || !arg.startsWith('-') || arg === '-') {
      targets.push(...expandBraces(words[index]!));
      operands = true;
      continue;
    }
    if (arg === '--') {
      end = true;
      continue;
    }
    // GNU rm takes unique prefixes of long options. BSD rm reads options only up to the first operand,
    // so a later --help or invalid option does not stop it.
    const long = /^--([a-z-]+)/.exec(arg)?.[1];
    if (long !== undefined) {
      if ('recursive'.startsWith(long)) recursive = true;
      if (!operands && (('help'.startsWith(long)) || (long.length >= 4 && 'version'.startsWith(long)))) return undefined;
    } else if (/^-[dfiIPRrvWx]+$/.test(arg)) {
      recursive ||= /[rR]/.test(arg);
    } else if (!operands) {
      return undefined; // rm rejects an unknown option before deleting anything.
    }
  }
  // Without a TTY, rm -r deletes without asking whether or not -f is given.
  return recursive ? { targets, glob: true } : undefined;
}

// Words that run the command after them: grouping and control keywords, and common wrappers.
const PREFIX_OPTIONS: Record<string, string> = { sudo: 'ugpChUrtTDR', doas: 'uC', nice: 'n', env: 'uCS', time: 'fo', exec: 'a' };
const PREFIXES = new Set(['!', '{', 'if', 'then', 'elif', 'else', 'do', 'while', 'until', 'builtin', 'command', 'nohup', ...Object.keys(PREFIX_OPTIONS)]);

function commandStart(words: string[]): number {
  let index = 0;
  while (index < words.length) {
    const word = unquote(words[index]!);
    if (/^[A-Za-z_]\w*=/.test(word)) {
      index++;
      continue;
    }
    const name = executable(word);
    if (!PREFIXES.has(name)) break;
    index++;
    if (name === 'if') index = cmdCondition(words, index);
    const valued = PREFIX_OPTIONS[name];
    while (index < words.length && /^-./.test(words[index]!)) {
      const option = words[index++]!;
      if (option === '--') break;
      if (valued && option.length === 2 && valued.includes(option[1]!)) index++;
    }
  }
  return index;
}

/** Skip a cmd `if` condition such as `not exist .git` or `/i "%a%"=="b"`. POSIX `if` conditions are commands. */
function cmdCondition(words: string[], start: number): number {
  const word = (index: number) => unquote(words[index] ?? '').toLowerCase();
  let index = start;
  if (word(index) === '/i') index++;
  if (word(index) === 'not') index++;
  if (['exist', 'defined', 'errorlevel', 'cmdextversion'].includes(word(index))) return index + 2;
  if (word(index).includes('==')) return word(index).endsWith('==') ? index + 2 : index + 1;
  if (['==', 'equ', 'neq', 'lss', 'leq', 'gtr', 'geq'].includes(word(index + 1))) return index + 3;
  return index;
}

interface Nested {
  text: string;
  dialect: Dialect;
}

/** The inline script a shell, cmd or PowerShell invocation runs, if any. */
function nestedCommand(exe: string, words: string[], raw: () => string): Nested | undefined {
  const args = words.map(unquote);
  if (['sh', 'bash', 'zsh', 'dash', 'ksh'].includes(exe)) {
    // With -c anywhere among the options, the first operand is the script; without it, a script file.
    let inline = false;
    for (let index = 0; index < args.length; index++) {
      const arg = args[index]!;
      if (/^[-+][oO]$/.test(arg) || arg === '--rcfile' || arg === '--init-file') index++;
      else if (/^-[a-zA-Z]+$/.test(arg)) inline ||= arg.includes('c');
      else if (arg !== '--' && /^[-+]/.test(arg)) continue;
      else {
        const script = arg === '--' ? args[index + 1] : arg;
        return inline && script !== undefined ? { text: script, dialect: { posixShell: true, comments: true } } : undefined;
      }
    }
    return undefined;
  }
  if (exe === 'cmd') {
    // cmd keeps the rest of the line, quotes and spacing included, so read it from the source text.
    return args.some(arg => /^\/[ckr]$/i.test(arg)) ? { text: raw(), dialect: { posixShell: false, comments: false } } : undefined;
  }
  if (exe === 'pwsh' || exe === 'powershell') {
    for (let index = 0; index < args.length; index++) {
      const name = /^[-/](\w+)$/.exec(args[index]!)?.[1]?.toLowerCase();
      if (name === undefined) {
        // A bare argument is the command for powershell.exe. pwsh reads it as a script file, which fails.
        const rest = words.slice(index);
        return { text: rest.length === 1 ? args[index]! : rest.join(' '), dialect: { posixShell: false, comments: true } };
      }
      if (name === 'c' || (name.length >= 3 && 'command'.startsWith(name))) {
        const rest = words.slice(index + 1);
        return rest.length ? { text: rest.length === 1 ? unquote(rest[0]!) : rest.join(' '), dialect: { posixShell: false, comments: true } } : undefined;
      }
      // Parameters that take a value, such as -ExecutionPolicy Bypass.
      if (/^(?:ex|ep|w|v|inp|if|o|config|settings|custompipename|psconsolefile)/.test(name)) index++;
      else if (name === 'f' || name === 'file' || name.startsWith('e')) return undefined; // A script file or an encoded command.
    }
  }
  return undefined;
}

const LISTING = new Set(['get-childitem', 'gci', 'ls', 'dir', 'get-item', 'gi']);
const CHANGE_DIRECTORY = new Set(['cd', 'chdir', 'pushd', 'set-location', 'sl', 'push-location']);
const RETURN_DIRECTORY = new Set(['popd', 'pop-location']);
type Token = RegExpExecArray;

function lexer({ posixShell, comments }: Dialect): RegExp {
  // Keep quotes attached to their token and keep separators inside quotes out of the command grammar.
  // PowerShell braces open script blocks; POSIX braces are words such as `{`, `}` or `{a,b}`.
  const comment = comments ? String.raw`(?<comment>(?<!\S)#[^\r\n]*)|` : '';
  const separators = posixShell ? ';&|()' : ';&|(){}';
  const escape = posixShell ? String.raw`\\[^\r\n]|` : '';
  const redirect = String.raw`(?:\d+|\*)?(?:>>|>&|>\||<&|<>|>|<<<|<<-?|<)`;
  return new RegExp(
    String.raw`${comment}(?<separator>[${separators}\r\n]+)|(?<redirect>${redirect})|(?:"[^"]*"|'[^']*'|\$\{[^{}$\r\n]*\}|${escape}[^\s"'<>${separators}])+`,
    'g',
  );
}

/** Where each pending here-document body ends, or `start` when a delimiter line is missing. */
function skipHereDocuments(command: string, start: number, bodies: Array<{ delimiter: string; tabs: boolean }>): number {
  let position = start;
  for (const { delimiter, tabs } of bodies) {
    const lines = /[^\n]*(?:\n|$)/gy;
    lines.lastIndex = position;
    let found = false;
    for (let line = lines.exec(command); line?.[0]; line = lines.exec(command)) {
      const text = line[0].replace(/\r?\n$/, '');
      if ((tabs ? text.replace(/^\t+/, '') : text) === delimiter) {
        position = lines.lastIndex;
        found = true;
        break;
      }
    }
    if (!found) return start;
  }
  return position;
}

const MAX_DIRECTORIES = 16;

function limit(directories: string[]): string[] {
  const unique = [...new Set(directories)];
  return unique.length > MAX_DIRECTORIES ? [unique[0]!, ...unique.slice(1 - MAX_DIRECTORIES)] : unique;
}

function scan(command: string, scope: DeleteScope, dialect: Dialect, depth: number, start = [scope.cwd]): boolean {
  if (depth > 3) return false;
  // A `cd` that may have failed leaves both directories possible, so check every candidate.
  let cwds = start;
  let seen = start;
  const subshells: string[][] = [];
  const bodies: Array<{ delimiter: string; tabs: boolean }> = [];
  let segment: Token[] = [];
  let redirect: string | undefined;
  let piped: string[] | undefined;
  const tokens = lexer(dialect);

  const evaluate = (items: Token[], separator: string): boolean => {
    const words = items.slice(commandStart(items.map(item => item[0])));
    const [head, ...rest] = words.map(item => item[0]);
    const input = piped;
    piped = undefined;
    if (!head) return false;
    const exe = executable(head);
    if (separator === '|' && LISTING.has(exe)) piped = listedPaths(exe, rest);
    const raw = () => {
      const index = rest.findIndex(arg => /^\/[ckr]$/i.test(unquote(arg)));
      const first = words[index + 2];
      const last = words.at(-1)!;
      const text = first ? command.slice(first.index, last.index + last[0].length).trim() : '';
      return text.length > 1 && text.startsWith('"') && text.endsWith('"') ? text.slice(1, -1) : text;
    };
    const nested = nestedCommand(exe, rest, raw);
    if (nested && scan(nested.text, scope, nested.dialect, depth + 1, cwds)) return true;
    const deletion = deleteTargets(exe, rest);
    if (deletion) {
      const targets = deletion.piped ? input ?? [] : deletion.targets;
      if (cwds.some(cwd => targets.some(target => protectedTarget(target, { ...scope, cwd }, deletion.glob, dialect.posixShell)))) return true;
    }
    const back = RETURN_DIRECTORY.has(exe);
    if (back || CHANGE_DIRECTORY.has(exe)) {
      const destination = back ? undefined : directoryArgument(rest);
      const next = back || destination === '-' ? seen
        : destination === undefined ? [...cwds, scope.home]
          : cwds.map(cwd => resolveTarget(destination, { ...scope, cwd }, dialect.posixShell));
      // `cd x && ...` runs only after a successful cd; `cd x || ...` only after a failed one.
      if (separator.startsWith('&&')) cwds = limit(next);
      else if (!separator.startsWith('||')) cwds = limit([...cwds, ...next]);
      seen = limit([...seen, ...cwds]);
    }
    return false;
  };

  for (;;) {
    const match = tokens.exec(command);
    if (match?.groups?.comment !== undefined) continue;
    const token = match?.[0] ?? ';';
    if (match && match.groups?.separator === undefined) {
      if (match.groups?.redirect !== undefined) {
        redirect = token;
        continue;
      }
      // A redirect's file is not an argument; a here-document's delimiter marks where its body ends.
      if (redirect === '<<' || redirect === '<<-') bodies.push({ delimiter: unquote(token).replace(/\\/g, ''), tabs: redirect === '<<-' });
      else if (!redirect) segment.push(match);
      redirect = undefined;
      continue;
    }
    redirect = undefined;
    if (evaluate(segment, token)) return true;
    segment = [];
    for (const char of token) {
      if (char === '(') subshells.push(cwds);
      else if (char === ')' && subshells.length) cwds = subshells.pop()!;
    }
    if (!match) return false;
    const newline = token.indexOf('\n');
    if (bodies.length && newline >= 0) tokens.lastIndex = skipHereDocuments(command, match.index + newline + 1, bodies.splice(0));
  }
}

/** The directory a cd, pushd or Set-Location call names, skipping options such as `-P` or `-LiteralPath`. */
function directoryArgument(words: string[]): string | undefined {
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!;
    const parameter = /^-(?:path|literalpath):(.+)$/is.exec(unquote(word));
    if (parameter) return parameter[1];
    if (word === '-' || !/^(?:-|\/d$)/i.test(unquote(word))) return word;
  }
  return undefined;
}

/**
 * Recognize literal recursive deletes of protected paths in shell text, without expanding or running it.
 * A best-effort safety net, not a parser: on Windows, read the text both as PowerShell or cmd and as Git Bash.
 */
export function blocksDestructiveDelete(command: string, scope: DeleteScope): boolean {
  if (command.length > 128_000) return false;
  // Also read line continuations joined: a backslash-newline in POSIX shells, a backtick-newline in PowerShell.
  const texts = new Set([command, command.replace(/\\\r?\n|`\r?\n/g, '')]);
  const dialects = scope.windows ? [false, true] : [true];
  return [...texts].some(text => dialects.some(posixShell => scan(text, scope, { posixShell, comments: true }, 0)));
}

function executable(word: string): string {
  return win32.basename(unquote(word).replace(/^@/, '')).toLowerCase().replace(/\.exe$/, '');
}

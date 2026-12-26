/*
 * The programs that sed and awk are handed on the command line. Each reader allows what it knows and refuses the rest, so a command or function it
 * has not heard of is a refusal.
 */

/** Whether this sed script only addresses, edits and prints its input: no r, R, w, W or e, and no s///w or s///e. */
export function sedScriptSafe(script: string): boolean {
  const s = script; let i = 0;
  const skip = (re: RegExp) => { re.lastIndex = i; const m = re.exec(s); if (m) i += m[0].length; return !!m; };
  /** Steps past the next `stop` that no backslash escapes. */
  const until = (stop: string): boolean => {
    for (; i < s.length; i++) {
      if (s[i] === '\\') { i++; continue; }
      if (s[i] === stop) { i++; return true; }
      if (s[i] === '\n') return false;
    }
    return false;
  };
  const delimiter = (d: string) => d !== '' && d !== '\n' && d !== '\\';
  /** null when there is no address here, false when there is one that cannot be read. */
  const address = (): boolean | null => {
    if (skip(/\d+(~\d+)?|\$|[+~]\d+/y)) return true;
    let d = '';
    if (s[i] === '/') d = '/';
    else if (s[i] === '\\') d = s[++i] ?? '';
    else return null;
    i++;
    if (!delimiter(d) || !until(d)) return false;
    skip(/[IM]+/y);
    return true;
  };
  while (i < s.length) {
    if (skip(/[\s;}]+/y)) continue;
    if (s[i] === '#') { skip(/[^\n]*/y); continue; }
    const a = address();
    if (a === false) return false;
    if (a) { skip(/[ \t]*/y); if (skip(/,[ \t]*/y) && address() !== true) return false; }
    skip(/[ \t!]*/y);
    const c = s[i++] ?? '';
    if (c === '{') continue;
    if (c === 's' || c === 'y') {
      const d = s[i++] ?? '';
      if (!delimiter(d) || !until(d) || !until(d)) return false;
      if (c === 's') skip(/[gpiImM0-9]*/y);
    } else if (c === 'a' || c === 'i' || c === 'c') {
      // The text runs to the first newline that no backslash escapes.
      for (; i < s.length && s[i] !== '\n'; i++) if (s[i] === '\\') i++;
      continue;
    } else if (c === 'b' || c === 't' || c === 'T' || c === ':') skip(/[ \t]*[^;\s}]*/y);
    else if (c === 'q' || c === 'Q' || c === 'l') skip(/[ \t]*\d*/y);
    else if (!/^[pPdDnNgGhHx=zF]$/.test(c)) return false;
    skip(/[ \t]*/y);
    if (i < s.length && !';\n}#'.includes(s[i]!)) return false;
  }
  return true;
}

/** Whether this awk program opens no file and starts no program of its own. */
export function awkProgramSafe(program: string): boolean {
  // Strings, patterns and comments are emptied first, so what is left is only what awk would act on.
  let code = ''; let last = '';
  for (let i = 0; i < program.length; i++) {
    const c = program[i]!;
    if (c === '#') { while (i + 1 < program.length && program[i + 1] !== '\n') i++; continue; }
    if (c === '"' || (c === '/' && (last === '' || '(,;{}!~&|=?:\n'.includes(last)))) {
      let j = i + 1; let inClass = false;
      for (; j < program.length; j++) {
        const q = program[j]!;
        if (q === '\\') { j++; continue; }
        if (q === '\n') return false;
        if (c === '/' && q === '[') inClass = true;
        else if (q === ']') inClass = false;
        else if (q === c && !inClass) break;
      }
      if (j >= program.length) return false;
      code += c === '"' ? '""' : '//'; last = 'x'; i = j; continue;
    }
    code += c;
    if (c !== ' ' && c !== '\t') last = c;
  }
  if (/\b(getline|system|ARGV|ARGC|ARGIND|ENVIRON|PROCINFO|SYMTAB|FUNCTAB|extension)\b|@/.test(code)) return false;
  // A pipe starts a program. ">" writes a file unless it compares with a number that nothing is joined to.
  if (code.replace(/\|\|/g, '  ').includes('|')) return false;
  return !/>(?!=|[ \t]*-?\d+(\.\d+)?[ \t]*([)\]{};&|?:,\n]|$))/.test(code);
}

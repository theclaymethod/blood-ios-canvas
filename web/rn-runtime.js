'use strict';

/**
 * Runs React Native .tsx/.jsx apps in the page with no build step.
 * Three layers: a TypeScript + JSX compiler, a React-compatible hook runtime that renders to HTML plus a
 * view hierarchy, and window.IosCanvasRN, which mounts instances and patches their DOM.
 *
 * Sideloaded code gets React Native globals instead of window, document and same-origin fetch. That prevents
 * accidents, not attacks: it still runs in this page's realm, so only sideload code you trust.
 */
(function (root) {

/* ---------- Compiler: TypeScript + JSX to plain JavaScript ---------- */

class CompileError extends Error {
  constructor(message, file, line, column) {
    super(message);
    Object.assign(this, { file, line, column });
  }
}

const SPACE = /(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/y;
const NAME = /[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*/uy;
const NUMBER = /0[xXbBoO][\da-fA-F_]+n?|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?n?/y;
const STRING = /"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'/y;
const REGEX = /\/(?:[^\\/[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[a-z]*/y;
/** ">" is always read alone so nested type arguments close correctly. Expressions rejoin it through GREATER. */
const PUNCTUATION = /\.\.\.|=>|===|==|!==|!=|\*\*=|\*\*|\+\+|--|<<=|<<|<=|&&=|\|\|=|\?\?=|&&|\|\||\?\?|\?\.(?!\d)|[-+*/%&|^]=|[{}()[\];,<>+\-*/%&|^!~?:=.@`]/y;
const GREATER = />>>=|>>=|>>>|>>|>=|>/y;
const JSX_NAME = /[A-Za-z_$][\w$-]*(?:[.:][A-Za-z_$][\w$-]*)*/y;

const words = (text) => new Set(text.split(' '));
const BINARY = words('+ - * / % ** << >> >>> < <= > >= == != === !== & | ^ && || ?? in instanceof');
const ASSIGNMENT = words('= += -= *= /= %= **= <<= >>= >>>= &= |= ^= &&= ||= ??=');
const PREFIX = words('! ~ + - ++ -- typeof void delete await');
const STATEMENT_ONLY = words('if for while do switch case default try catch finally return throw break continue else const var export extends enum with');
const TS_MODIFIERS = words('public private protected readonly abstract override declare');
const CLASS_MODIFIERS = new Set([...TS_MODIFIERS, 'static', 'async', 'get', 'set', 'accessor']);
const AFTER_KEY = words('( = ; : ? ! } < ,');
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', middot: '·', bull: '•', hellip: '…', mdash: '—', ndash: '–', copy: '©', reg: '®', trade: '™', times: '×', deg: '°', rarr: '→', larr: '←', uarr: '↑', darr: '↓', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', check: '✓' };

const newlines = (text) => '\n'.repeat(text.split('\n').length - 1);
const decodeEntities = (text) => text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, decimal, name) =>
  hex ? String.fromCodePoint(parseInt(hex, 16)) : decimal ? String.fromCodePoint(Number(decimal)) : ENTITIES[name] ?? all);

function jsxText(raw) {
  const lines = raw.split(/\r?\n/);
  return decodeEntities(lines.map((line, index) => {
    let text = line.replace(/\t/g, ' ');
    if (index > 0) text = text.replace(/^ +/, '');
    if (index < lines.length - 1) text = text.replace(/ +$/, '');
    return text;
  }).filter(Boolean).join(' '));
}

/**
 * Recognises the source once and records small edits: types are blanked, JSX punctuation becomes calls and
 * module syntax becomes CommonJS. Line numbers never move, so runtime errors point at the original source.
 */
class Compiler {
  constructor(source, file) {
    this.source = source;
    this.file = file;
    this.jsxAllowed = !/\.[mc]?ts$/.test(file);
    this.edits = [];
    this.exports = [];
    this.moduleCount = 0;
    this.inConsequent = false;
    this.lineStarts = [0];
    for (let i = source.indexOf('\n'); i >= 0; i = source.indexOf('\n', i + 1)) this.lineStarts.push(i + 1);
    this.end = 0;
    this.position = source.startsWith('#!') ? source.indexOf('\n') : 0;
    this.token = this.read();
  }

  compile() {
    if (this.position && this.source.startsWith('#!')) this.edit(0, this.source.indexOf('\n'), '');
    while (this.token.type !== 'end') this.statement();
    const sorted = this.edits.map((edit, order) => ({ ...edit, order })).sort((a, b) => a.start - b.start || a.order - b.order);
    let code = '';
    let last = 0;
    for (const { start, end, text } of sorted) {
      code += this.source.slice(last, start) + text;
      last = Math.max(last, end);
    }
    code += this.source.slice(last);
    const getters = this.exports.map(([name, local]) => `${JSON.stringify(name)}:()=>typeof ${local}==='undefined'?undefined:${local}`);
    return `"use strict";{${getters.length ? `__export({${getters.join(',')}});` : ''}${code}\n}`;
  }

  /* Tokens */

  at(pattern, index) {
    pattern.lastIndex = index;
    return pattern.exec(this.source)?.[0];
  }

  read() {
    const from = this.position;
    const start = from + this.at(SPACE, from).length;
    const newline = this.source.slice(from, start).includes('\n');
    const make = (type, value) => {
      this.position = start + value.length;
      return { type, value, start, end: this.position, newline };
    };
    if (start >= this.source.length) return make('end', '');
    let value;
    if ((value = this.at(NAME, start))) return make('name', value);
    if ((value = this.at(NUMBER, start))) return make('number', value);
    if ((value = this.at(STRING, start))) return make('string', value);
    if (this.source[start] === '#' && (value = this.at(NAME, start + 1))) return make('private', `#${value}`);
    if ((value = this.at(PUNCTUATION, start))) return make('punctuation', value);
    const character = this.source[start];
    this.fail(character === '"' || character === "'" ? 'This string is never closed.' : `Unexpected character “${character}”.`, start);
  }

  next() {
    this.end = this.token.end;
    this.token = this.read();
  }

  reread(pattern, type) {
    const value = this.at(pattern, this.token.start);
    if (!value) this.fail(`Unexpected “${this.token.value}”.`);
    this.position = this.token.start + value.length;
    this.token = { ...this.token, type, value, end: this.position };
  }

  is(value) { return this.token.value === value; }
  accept(value) { if (!this.is(value)) return false; this.next(); return true; }
  expect(value) { if (!this.accept(value)) this.fail(`Expected “${value}” but found ${this.describe()}.`); }
  describe() { return this.token.type === 'end' ? 'the end of the file' : `“${this.token.value}”`; }

  peek() {
    const { position } = this;
    try { return this.read(); } catch { return { type: 'end', value: '' }; } finally { this.position = position; }
  }

  locate(index) {
    let low = 0;
    let high = this.lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.lineStarts[middle] <= index) low = middle; else high = middle - 1;
    }
    return { line: low + 1, column: index - this.lineStarts[low] + 1 };
  }

  fail(message, index = this.token.start) {
    const { line, column } = this.locate(index);
    throw new CompileError(message, this.file, line, column);
  }

  attempt(parse) {
    const { position, token, end, inConsequent, moduleCount } = this;
    const editCount = this.edits.length;
    try {
      return parse() !== false;
    } catch (error) {
      if (!(error instanceof CompileError)) throw error;
      this.lastFailure = error;
    } finally {
      this.inConsequent = inConsequent;
    }
    this.edits.length = editCount;
    Object.assign(this, { position, token, end, moduleCount });
    return false;
  }

  edit(start, end, text) { this.edits.push({ start, end, text }); }

  /** Removes a range along with any edits recorded inside it since `mark`. */
  blank(start, end, mark = this.edits.length) {
    this.edits.length = mark;
    this.edit(start, end, newlines(this.source.slice(start, end)) || ' ');
  }

  dropToken() {
    this.blank(this.token.start, this.token.end);
    this.next();
  }

  /** A nested expression is no longer directly inside a conditional's middle operand. */
  nested(parse) {
    const { inConsequent } = this;
    this.inConsequent = false;
    parse();
    this.inConsequent = inConsequent;
  }

  /* Types */

  type() {
    if (this.is('asserts') && this.peek().type === 'name') this.next();
    this.unionType();
    if (this.is('is') && !this.token.newline) { this.next(); this.type(); }
    if (this.is('extends') && !this.token.newline) {
      this.next();
      this.unionType();
      this.expect('?');
      this.type();
      this.expect(':');
      this.type();
    }
  }

  unionType() {
    if (this.is('|') || this.is('&')) this.next();
    do this.unaryType(); while (this.accept('|') || this.accept('&'));
  }

  unaryType() {
    while (['keyof', 'unique', 'readonly', 'infer', 'typeof', 'abstract'].includes(this.token.value)) {
      if (!['name', 'string'].includes(this.peek().type) && !['(', '[', '{'].includes(this.peek().value)) break;
      this.next();
    }
    if (this.is('new') || this.is('<') || this.is('(')) {
      const mustBeFunction = !this.is('(');
      this.accept('new');
      if (this.is('<')) this.typeParameters();
      if (!this.is('(')) this.fail(`Expected a type but found ${this.describe()}.`);
      this.skipBalanced();
      if (mustBeFunction || this.is('=>')) { this.expect('=>'); this.type(); return; }
    } else if (this.is('{') || this.is('[')) this.skipBalanced();
    else if (this.is('`')) this.template(() => this.type());
    else if (this.accept('-')) this.next();
    else if (this.is('import')) { this.next(); this.skipBalanced(); while (this.accept('.')) this.next(); if (this.is('<')) this.typeArguments(); }
    else if (['name', 'number', 'string'].includes(this.token.type)) {
      this.next();
      while (this.accept('.')) this.next();
      if (this.is('<') && !this.token.newline) this.typeArguments();
    } else this.fail(`Expected a type but found ${this.describe()}.`);
    while (this.is('[') && !this.token.newline) this.skipBalanced();
  }

  typeArguments() {
    this.expect('<');
    while (!this.is('>')) { this.type(); if (!this.is('>')) this.expect(','); }
    this.next();
  }

  typeParameters() {
    const { start } = this.token;
    const mark = this.edits.length;
    this.expect('<');
    while (!this.is('>')) {
      while (['const', 'in', 'out'].includes(this.token.value) && this.peek().type === 'name') this.next();
      if (this.token.type !== 'name') this.fail(`Expected a type parameter but found ${this.describe()}.`);
      this.next();
      if (this.accept('extends')) this.type();
      if (this.accept('=')) this.type();
      if (!this.is('>')) this.expect(',');
    }
    this.next();
    this.blank(start, this.end, mark);
  }

  skipBalanced() {
    const opened = this.token.start;
    let depth = 0;
    do {
      if (this.token.type === 'end') this.fail('This bracket is never closed.', opened);
      if (this.is('`')) { this.template(() => this.type()); continue; }
      if (['(', '[', '{'].includes(this.token.value)) depth++;
      if ([')', ']', '}'].includes(this.token.value)) depth--;
      this.next();
    } while (depth);
  }

  annotation() {
    if (!this.is(':')) return;
    const { start } = this.token;
    const mark = this.edits.length;
    this.next();
    this.type();
    this.blank(start, this.end, mark);
  }

  /* Bindings and functions */

  pattern(names) {
    if (this.accept('{')) {
      while (!this.is('}')) {
        if (this.accept('...')) this.pattern(names);
        else {
          const key = this.token;
          this.propertyKey();
          if (this.accept(':')) this.pattern(names);
          else if (key.type === 'name') names?.push(key.value);
          else this.fail('Expected “:” after this key.');
          if (this.accept('=')) this.nested(() => this.assign());
        }
        if (!this.is('}')) this.expect(',');
      }
      this.next();
    } else if (this.accept('[')) {
      while (!this.is(']')) {
        if (this.accept(',')) continue;
        this.accept('...');
        this.pattern(names);
        if (this.accept('=')) this.nested(() => this.assign());
        if (!this.is(']')) this.expect(',');
      }
      this.next();
    } else {
      if (this.token.type !== 'name' || STATEMENT_ONLY.has(this.token.value)) this.fail(`Expected a name but found ${this.describe()}.`);
      names?.push(this.token.value);
      this.next();
    }
  }

  propertyKey() {
    if (this.accept('[')) { this.nested(() => this.assign()); this.expect(']'); return; }
    if (!['name', 'string', 'number', 'private'].includes(this.token.type)) this.fail(`Expected a property name but found ${this.describe()}.`);
    this.next();
  }

  parameters() {
    const properties = [];
    this.expect('(');
    while (!this.is(')')) {
      if (this.is('this') && this.peek().value === ':') {
        const { start } = this.token;
        const mark = this.edits.length;
        this.next(); this.next(); this.type(); this.accept(',');
        this.blank(start, this.end, mark);
        continue;
      }
      let isProperty = false;
      while (TS_MODIFIERS.has(this.token.value) && this.peek().type === 'name') { isProperty = true; this.dropToken(); }
      if (isProperty) properties.push(this.token.value);
      this.accept('...');
      this.pattern();
      if (this.is('?')) this.dropToken();
      this.annotation();
      if (this.accept('=')) this.nested(() => this.assign());
      if (!this.is(')')) this.expect(',');
    }
    this.next();
    return properties;
  }

  /** Parses from the type parameters on. Returns false for an overload signature, which has no body. */
  functionRest(derivedClass = false) {
    if (this.is('<')) this.typeParameters();
    const properties = this.parameters();
    this.annotation();
    if (!this.is('{')) return false;
    if (properties.length) {
      if (derivedClass) this.fail('Parameter properties aren’t supported in a class that extends another.');
      this.edit(this.token.end, this.token.end, properties.map((name) => `this.${name}=${name};`).join(''));
    }
    this.nested(() => this.block());
    return true;
  }

  functionDeclaration() {
    const { start } = this.token;
    const mark = this.edits.length;
    this.accept('async');
    this.expect('function');
    this.accept('*');
    const name = this.token.type === 'name' ? this.token.value : null;
    if (name) this.next();
    if (this.functionRest()) return name ? [name] : [];
    this.semicolon();
    this.blank(start, this.end, mark);
    return [];
  }

  arrow() {
    let returnsType = false;
    const { inConsequent } = this;
    const head = () => {
      this.accept('async');
      if (this.is('<')) this.typeParameters();
      this.nested(() => this.parameters());
      if (this.is(':')) {
        returnsType = true;
        const { start } = this.token;
        const mark = this.edits.length;
        this.next();
        this.type();
        this.edits.length = mark;
        this.edit(start, this.token.start, ' ');
        this.edit(this.token.end, this.token.end, newlines(this.source.slice(start, this.token.start)));
      }
      if (!this.is('=>') || (this.token.newline && !returnsType)) this.fail('Expected “=>”.');
      this.next();
    };
    if (!this.attempt(head)) return false;
    if (!returnsType || !inConsequent) { this.arrowBody(); return true; }
    this.arrowBody();
    return this.is(':');
  }

  arrowBody() {
    if (this.is('{')) this.nested(() => this.block());
    else this.assign();
  }

  /* Expressions */

  expression(noIn = false) {
    do this.assign(noIn); while (this.accept(','));
  }

  assign(noIn = false) {
    if (this.is('yield')) {
      this.next();
      this.accept('*');
      if (!this.token.newline && ![')', ']', '}', ',', ';', ':', ''].includes(this.token.value)) this.assign(noIn);
      return;
    }
    if (this.token.type === 'name' && !STATEMENT_ONLY.has(this.token.value)) {
      const following = this.peek();
      if (following.value === '=>') { this.next(); this.next(); this.arrowBody(); return; }
      if (this.is('async') && !following.newline) {
        if (following.type === 'name' && following.value !== 'function') { this.next(); this.next(); this.expect('=>'); this.arrowBody(); return; }
        if (['(', '<'].includes(following.value) && this.attempt(() => this.arrow())) return;
      }
    }
    if ((this.is('(') || this.isGenericArrow()) && this.attempt(() => this.arrow())) return;
    this.binary(noIn);
    if (this.is('?')) {
      this.next();
      const { inConsequent } = this;
      this.inConsequent = true;
      this.assign();
      this.inConsequent = inConsequent;
      this.expect(':');
      this.assign(noIn);
    } else if (ASSIGNMENT.has(this.token.value)) {
      this.next();
      this.assign(noIn);
    }
  }

  isGenericArrow() {
    if (!this.is('<')) return false;
    if (!this.jsxAllowed) return true;
    return /<\s*(?:const\s+)?[\w$]+\s*(?:,|extends\s)/y.test(this.source.slice(this.token.start, this.token.start + 200));
  }

  binary(noIn) {
    this.unary();
    for (;;) {
      if (this.is('>')) this.reread(GREATER, 'punctuation');
      const { value, newline, type } = this.token;
      if (type === 'name' && !newline && (value === 'as' || value === 'satisfies')) {
        const { start } = this.token;
        const mark = this.edits.length;
        this.next();
        this.type();
        this.blank(start, this.end, mark);
      } else if (BINARY.has(value) && !(noIn && value === 'in')) {
        this.next();
        this.unary();
      } else return;
    }
  }

  unary() {
    while (PREFIX.has(this.token.value)) this.next();
    this.atom();
    this.suffixes();
  }

  suffixes() {
    for (;;) {
      const { value, newline } = this.token;
      if (value === '.' || value === '?.') {
        this.next();
        if (['(', '[', '`', '<'].includes(this.token.value)) continue;
        if (!['name', 'private'].includes(this.token.type)) this.fail(`Expected a property name but found ${this.describe()}.`);
        this.next();
      } else if (value === '[') {
        this.next();
        this.nested(() => this.expression());
        this.expect(']');
      } else if (value === '(') this.callArguments();
      else if (value === '`') this.template(() => this.expression());
      else if (value === '!' && !newline) this.dropToken();
      else if ((value === '++' || value === '--') && !newline) this.next();
      else if (value === '<' && this.attempt(() => {
        const { start } = this.token;
        const mark = this.edits.length;
        this.typeArguments();
        if (!this.is('(') && !this.is('`')) this.fail('Not a generic call.');
        this.blank(start, this.end, mark);
      })) continue;
      else return;
    }
  }

  callArguments() {
    this.nested(() => {
      this.expect('(');
      while (!this.is(')')) {
        this.accept('...');
        this.assign();
        if (!this.is(')')) this.expect(',');
      }
      this.next();
    });
  }

  atom() {
    const { type, value } = this.token;
    if (value === '/' || value === '/=') { this.reread(REGEX, 'regex'); this.next(); return; }
    if (value === '(') { this.next(); this.nested(() => this.expression()); this.expect(')'); return; }
    if (value === '[') {
      this.next();
      this.nested(() => {
        while (!this.is(']')) {
          if (this.accept(',')) continue;
          this.accept('...');
          this.assign();
          if (!this.is(']')) this.expect(',');
        }
      });
      this.next();
      return;
    }
    if (value === '{') { this.nested(() => this.objectLiteral()); return; }
    if (value === '`') { this.template(() => this.expression()); return; }
    if (value === '<') {
      if (this.jsxAllowed) { this.position = this.nestedJsx(this.token.start, ''); this.next(); return; }
      const { start } = this.token;
      const mark = this.edits.length;
      this.typeArguments();
      this.blank(start, this.end, mark);
      this.unary();
      return;
    }
    if (value === '@') this.fail('Decorators aren’t supported.');
    if (type === 'name') {
      if (value === 'function' || (value === 'async' && this.peek().value === 'function' && !this.peek().newline)) { this.functionDeclaration(); return; }
      if (value === 'class') { this.classDeclaration(); return; }
      if (value === 'new') {
        this.next();
        if (this.accept('.')) this.next(); else this.atom();
        return;
      }
      if (value === 'import') {
        if (this.peek().value !== '(') this.fail('import.meta isn’t supported.');
        this.edit(this.token.start, this.token.end, '__import');
      } else if (STATEMENT_ONLY.has(value)) this.fail(`Unexpected “${value}”.`);
      this.next();
      return;
    }
    if (['number', 'string', 'private'].includes(type)) { this.next(); return; }
    this.fail(`Expected an expression but found ${this.describe()}.`);
  }

  objectLiteral() {
    this.expect('{');
    while (!this.is('}')) {
      if (this.accept('...')) this.assign();
      else {
        while (['get', 'set', 'async'].includes(this.token.value) && !AFTER_KEY.has(this.peek().value)) this.next();
        this.accept('*');
        this.propertyKey();
        if (this.is('(') || this.is('<')) { if (!this.functionRest()) this.fail('Expected a method body.'); }
        else if (this.accept(':') || this.accept('=')) this.assign();
      }
      if (!this.is('}')) this.expect(',');
    }
    this.next();
  }

  /** Reads from the opening backtick through the closing one. */
  template(parseHole) {
    const opened = this.token.start;
    let index = this.token.end;
    for (;;) {
      const character = this.source[index];
      if (character === undefined) this.fail('This template string is never closed.', opened);
      if (character === '\\') index += 2;
      else if (character === '`') break;
      else if (character === '$' && this.source[index + 1] === '{') {
        this.position = index + 2;
        this.next();
        this.nested(parseHole);
        if (!this.is('}')) this.fail(`Expected “}” but found ${this.describe()}.`);
        index = this.token.end;
      } else index++;
    }
    this.token = { type: 'template', value: '', start: opened, end: index + 1 };
    this.position = index + 1;
    this.next();
  }

  /* JSX. These methods work on character positions because JSX text isn't made of JavaScript tokens. */

  nestedJsx(start, prefix) {
    let end;
    this.nested(() => { end = this.jsxElement(start, prefix); });
    return end;
  }

  jsxElement(start, prefix) {
    const { source } = this;
    let index = start + 1;
    index += this.at(SPACE, index).length;
    if (source[index] === '>') {
      this.edit(start, index + 1, `${prefix}__h(__Fragment, null`);
      return this.jsxChildren(index + 1, '', start);
    }
    const name = this.at(JSX_NAME, index);
    if (!name) this.fail('Expected a component name after “<”.', index);
    this.edit(start, index, `${prefix}__h(`);
    if (/^[a-z][^.]*$/.test(name)) this.edit(index, index + name.length, JSON.stringify(name));
    index += name.length;
    if (source[index] === '<') {
      const mark = this.edits.length;
      const from = index;
      this.position = index;
      this.token = this.read();
      this.typeArguments();
      index = this.end;
      this.blank(from, index, mark);
    }
    this.edit(index, index, `, {__line: ${this.locate(start).line},`);
    for (;;) {
      index += this.at(SPACE, index).length;
      if (source.startsWith('/>', index)) { this.edit(index, index + 2, '})'); return index + 2; }
      if (source[index] === '>') { this.edit(index, index + 1, '}'); return this.jsxChildren(index + 1, name, start); }
      if (source[index] === '{') {
        this.enter(index + 1);
        if (!this.is('...')) this.fail('Expected “...” to spread props.');
        this.next();
        this.assign();
        this.edit(index, index + 1, '');
        index = this.leave(',');
        continue;
      }
      const attribute = this.at(JSX_NAME, index);
      if (!attribute) this.fail(index >= source.length ? `<${name}> is never closed.` : `Unexpected “${source[index]}” in <${name}>.`, Math.min(index, source.length));
      this.edit(index, index + attribute.length, `${JSON.stringify(attribute)}:`);
      index += attribute.length;
      let value = index + this.at(SPACE, index).length;
      if (source[value] !== '=') { this.edit(index, index, 'true,'); continue; }
      this.edit(value, value + 1, '');
      value += 1 + this.at(SPACE, value + 1).length;
      if (source[value] === '{') {
        this.enter(value + 1);
        if (this.is('}')) this.fail(`“${attribute}” needs a value.`);
        this.assign();
        this.edit(value, value + 1, '(');
        index = this.leave('),');
      } else if (source[value] === '<') {
        index = this.jsxElement(value, '');
        this.edit(index, index, ',');
      } else if (source[value] === '"' || source[value] === "'") {
        const close = source.indexOf(source[value], value + 1);
        if (close < 0) this.fail('This string is never closed.', value);
        const raw = source.slice(value + 1, close);
        index = close + 1;
        this.edit(value, index, `${JSON.stringify(decodeEntities(raw))},${newlines(raw)}`);
      } else this.fail(`“${attribute}” needs a string or a value in braces.`, value);
    }
  }

  jsxChildren(index, name, opened) {
    const { source } = this;
    for (;;) {
      const from = index;
      while (index < source.length && source[index] !== '<' && source[index] !== '{') index++;
      if (index >= source.length) this.fail(`<${name}> is never closed.`, opened);
      if (index > from) {
        const raw = source.slice(from, index);
        const text = jsxText(raw);
        this.edit(from, index, (text ? `, ${JSON.stringify(text)}` : '') + newlines(raw));
      }
      if (source[index] === '{') {
        this.enter(index + 1);
        const empty = this.is('}');
        if (!empty) {
          this.edit(index, index + 1, this.is('...') ? ', ...(' : ', (');
          if (this.is('...')) this.dropToken();
          this.expression();
        } else this.edit(index, index + 1, '');
        index = this.leave(empty ? '' : ')');
      } else if (source[index + 1] === '/') {
        let end = index + 2;
        end += this.at(SPACE, end).length;
        const closing = this.at(JSX_NAME, end) ?? '';
        if (closing !== name) this.fail(`Expected </${name}> but found </${closing}>.`, index);
        end += closing.length;
        end += this.at(SPACE, end).length;
        if (source[end] !== '>') this.fail(`Expected “>” to finish </${closing}>.`, end);
        this.edit(index, end + 1, `${newlines(source.slice(index, end))})`);
        return end + 1;
      } else index = this.jsxElement(index, ', ');
    }
  }

  enter(index) {
    this.position = index;
    this.token = this.read();
  }

  leave(text) {
    if (!this.is('}')) this.fail(`Expected “}” but found ${this.describe()}.`);
    this.edit(this.token.start, this.token.end, text);
    return this.token.end;
  }

  /* Classes */

  classDeclaration() {
    this.expect('class');
    const name = this.token.type === 'name' && !['extends', 'implements'].includes(this.token.value) ? this.token.value : null;
    if (name) this.next();
    if (this.is('<')) this.typeParameters();
    const derived = this.accept('extends');
    if (derived) {
      this.atom();
      this.suffixes();
      if (this.is('<')) {
        const { start } = this.token;
        const mark = this.edits.length;
        this.typeArguments();
        this.blank(start, this.end, mark);
      }
    }
    if (this.is('implements')) {
      const { start } = this.token;
      const mark = this.edits.length;
      do { this.next(); this.type(); } while (this.is(','));
      this.blank(start, this.end, mark);
    }
    this.expect('{');
    this.nested(() => { while (!this.is('}')) if (!this.accept(';')) this.classMember(derived); });
    this.next();
    return name ? [name] : [];
  }

  classMember(derived) {
    const { start } = this.token;
    const mark = this.edits.length;
    let drop = false;
    while (CLASS_MODIFIERS.has(this.token.value) && !AFTER_KEY.has(this.peek().value)) {
      const { value } = this.token;
      drop ||= value === 'abstract' || value === 'declare';
      if (TS_MODIFIERS.has(value)) this.dropToken(); else this.next();
    }
    if (this.is('{')) { this.block(); return; }
    this.accept('*');
    if (this.is('[') && /\[\s*[\w$]+\s*:/y.test(this.source.slice(this.token.start))) { this.skipBalanced(); drop = true; }
    else this.propertyKey();
    if (this.is('?') || this.is('!')) this.dropToken();
    if (this.is('(') || this.is('<')) {
      if (this.functionRest(derived)) return;
      drop = true;
    } else {
      this.annotation();
      if (this.accept('=')) this.assign();
    }
    this.semicolon();
    if (drop) this.blank(start, this.end, mark);
  }

  /* Statements */

  semicolon() {
    if (this.accept(';') || this.is('}') || this.token.type === 'end' || this.token.newline) return;
    this.fail(`Unexpected ${this.describe()}.`);
  }

  block() {
    const opened = this.token.start;
    this.expect('{');
    while (!this.is('}')) {
      if (this.token.type === 'end') this.fail('This “{” is never closed.', opened);
      this.statement();
    }
    this.next();
  }

  parenthesized() {
    this.expect('(');
    this.expression();
    this.expect(')');
  }

  variables(noIn = false) {
    const names = [];
    this.next();
    do {
      this.pattern(names);
      if (this.is('!')) this.dropToken();
      this.annotation();
      if (this.accept('=')) this.assign(noIn);
    } while (this.accept(','));
    return names;
  }

  /** Returns the names a declaration introduces so `export` can publish them. */
  statement() {
    const { value, type, start } = this.token;
    if (type !== 'name') {
      if (value === '{') this.block();
      else if (value !== ';') { this.expression(); this.semicolon(); }
      else this.next();
      return [];
    }
    const following = this.peek();
    const declaresName = following.type === 'name' && !following.newline;
    const mark = this.edits.length;
    switch (value) {
      case 'const': case 'let': case 'var': {
        if (value === 'const' && following.value === 'enum') { this.dropToken(); return this.enumDeclaration(); }
        if (value === 'let' && following.type !== 'name' && !['{', '['].includes(following.value)) break;
        const names = this.variables();
        this.semicolon();
        return names;
      }
      case 'function': return this.functionDeclaration();
      case 'async': if (following.value === 'function' && !following.newline) return this.functionDeclaration(); break;
      case 'class': return this.classDeclaration();
      case 'abstract': if (following.value !== 'class') break; this.dropToken(); return this.classDeclaration();
      case 'enum': if (declaresName) return this.enumDeclaration(); break;
      case 'type':
        if (!declaresName || ['in', 'instanceof', 'as'].includes(following.value)) break;
        this.next(); this.next();
        if (this.is('<')) this.typeParameters();
        this.expect('=');
        this.type();
        this.semicolon();
        this.blank(start, this.end, mark);
        return [];
      case 'interface':
        if (!declaresName) break;
        while (!this.is('{')) { if (this.token.type === 'end') this.fail('Expected “{”.'); this.next(); }
        this.skipBalanced();
        this.blank(start, this.end, mark);
        return [];
      case 'declare':
        if (!declaresName) break;
        this.next();
        if (['global', 'module', 'namespace'].includes(this.token.value)) { while (!this.is('{')) this.next(); this.skipBalanced(); }
        else this.statement();
        this.blank(start, this.end, mark);
        return [];
      case 'namespace': case 'module': if (declaresName) this.fail('Namespaces aren’t supported. Use a module file instead.'); break;
      case 'import': if (['(', '.'].includes(following.value)) break; this.importDeclaration(); return [];
      case 'export': this.exportDeclaration(); return [];
      case 'if':
        this.next(); this.parenthesized(); this.statement();
        if (this.accept('else')) this.statement();
        return [];
      case 'while': this.next(); this.parenthesized(); this.statement(); return [];
      case 'do': this.next(); this.statement(); this.expect('while'); this.parenthesized(); this.accept(';'); return [];
      case 'for': this.forStatement(); return [];
      case 'return': case 'throw':
        this.next();
        if (!this.token.newline && !this.is(';') && !this.is('}') && this.token.type !== 'end') this.expression();
        this.semicolon();
        return [];
      case 'break': case 'continue':
        this.next();
        if (this.token.type === 'name' && !this.token.newline) this.next();
        this.semicolon();
        return [];
      case 'try':
        this.next(); this.block();
        if (this.accept('catch')) {
          if (this.accept('(')) { this.pattern(); this.annotation(); this.expect(')'); }
          this.block();
        }
        if (this.accept('finally')) this.block();
        return [];
      case 'switch':
        this.next(); this.parenthesized(); this.expect('{');
        while (!this.is('}')) {
          if (this.accept('case')) { this.expression(); this.expect(':'); }
          else if (this.accept('default')) this.expect(':');
          else this.statement();
        }
        this.next();
        return [];
      default:
        if (following.value === ':') { this.next(); this.next(); this.statement(); return []; }
    }
    this.expression();
    this.semicolon();
    return [];
  }

  forStatement() {
    this.next();
    this.accept('await');
    this.expect('(');
    if (['const', 'let', 'var'].includes(this.token.value)) this.variables(true);
    else if (!this.is(';')) this.expression(true);
    if (this.accept('of') || this.accept('in')) this.expression();
    else {
      this.expect(';');
      if (!this.is(';')) this.expression();
      this.expect(';');
      if (!this.is(')')) this.expression();
    }
    this.expect(')');
    this.statement();
  }

  enumDeclaration() {
    this.edit(this.token.start, this.token.end, 'var');
    this.next();
    const name = this.token.value;
    this.next();
    this.edit(this.token.start, this.token.end, `= __enum((${name}) => [`);
    this.expect('{');
    while (!this.is('}')) {
      const key = this.token;
      if (!['name', 'string'].includes(key.type)) this.fail(`Expected an enum member but found ${this.describe()}.`);
      const label = key.type === 'string' ? key.value : JSON.stringify(key.value);
      this.next();
      if (this.is('=')) {
        this.edit(key.start, key.end, `[${label}`);
        this.edit(this.token.start, this.token.end, ', () => (');
        this.next();
        this.assign();
        this.edit(this.end, this.end, ')]');
      } else this.edit(key.start, key.end, `[${label}]`);
      if (!this.is('}')) this.expect(',');
    }
    this.edit(this.token.start, this.token.end, ']);');
    this.next();
    return [name];
  }

  specifiers() {
    const list = [];
    this.expect('{');
    while (!this.is('}')) {
      const typeOnly = this.is('type') && !['as', ',', '}'].includes(this.peek().value);
      if (typeOnly) this.next();
      const name = this.token.type === 'string' ? JSON.parse(`"${this.token.value.slice(1, -1)}"`) : this.token.value;
      this.next();
      let alias = name;
      if (this.accept('as')) { alias = this.token.value; this.next(); }
      if (!typeOnly) list.push([name, alias]);
      if (!this.is('}')) this.expect(',');
    }
    this.next();
    return list;
  }

  moduleName() {
    if (this.token.type !== 'string') this.fail(`Expected a module name in quotes but found ${this.describe()}.`);
    const { value } = this.token;
    this.next();
    return value;
  }

  importDeclaration() {
    const { start } = this.token;
    const mark = this.edits.length;
    this.next();
    let code = '';
    if (this.token.type === 'string') code = `__require(${this.moduleName()});`;
    else {
      const following = this.peek();
      const typeOnly = this.is('type') && (following.value === '{' || following.value === '*' || (following.type === 'name' && following.value !== 'from'));
      if (typeOnly) this.next();
      const binding = `__module${this.moduleCount++}`;
      if (this.token.type === 'name') {
        code += `const ${this.token.value}=__default(${binding});`;
        this.next();
        if (this.is('=')) this.fail('Use “import … from” instead of “import … = require”.');
        this.accept(',');
      }
      if (this.accept('*')) {
        this.expect('as');
        code += `const ${this.token.value}=${binding};`;
        this.next();
      } else if (this.is('{')) {
        const list = this.specifiers();
        code += `const {${list.map(([name, alias]) => `${JSON.stringify(name)}:${alias}`).join(',')}}=${binding};`;
      }
      this.expect('from');
      const from = this.moduleName();
      code = typeOnly ? '' : `const ${binding}=__require(${from});${code}`;
    }
    this.semicolon();
    this.edits.length = mark;
    this.edit(start, this.end, code + newlines(this.source.slice(start, this.end)));
  }

  exportDeclaration() {
    const { start } = this.token;
    const mark = this.edits.length;
    this.next();
    if (this.accept('default')) {
      if (this.is('interface')) { this.statement(); this.blank(start, this.end, mark); return; }
      if (this.is('abstract')) this.dropToken();
      const expressionStart = this.token.start;
      const named = /(?:(?:async\s+)?function\b\s*\*?|class\b)\s*(?!extends\b|implements\b)([\w$]+)/y;
      named.lastIndex = expressionStart;
      const local = named.exec(this.source)?.[1];
      if (local) {
        this.edit(start, expressionStart, newlines(this.source.slice(start, expressionStart)));
        this.statement();
        this.exports.push(['default', local]);
        return;
      }
      this.edit(start, expressionStart, `exports.default = ${newlines(this.source.slice(start, expressionStart))}`);
      this.assign();
      this.semicolon();
      this.edit(this.end, this.end, ';');
      return;
    }
    const typeOnly = this.is('type') && ['{', '*'].includes(this.peek().value);
    if (typeOnly) this.next();
    if (this.is('*') || this.is('{')) {
      let code = '';
      if (this.accept('*')) {
        const alias = this.accept('as') ? this.token.value : null;
        if (alias) this.next();
        this.expect('from');
        const from = this.moduleName();
        code = alias ? `exports.${alias}=__require(${from});` : `__reexport(__require(${from}));`;
      } else {
        const list = this.specifiers();
        if (this.accept('from')) {
          const binding = `__module${this.moduleCount++}`;
          code = `const ${binding}=__require(${this.moduleName()});${list.map(([name, alias]) =>
            `exports[${JSON.stringify(alias)}]=${name === 'default' ? `__default(${binding})` : `${binding}[${JSON.stringify(name)}]`};`).join('')}`;
        } else if (!typeOnly) this.exports.push(...list.map(([name, alias]) => [alias, name]));
      }
      this.semicolon();
      this.edits.length = mark;
      this.edit(start, this.end, (typeOnly ? '' : code) + newlines(this.source.slice(start, this.end)));
      return;
    }
    if (this.is('=')) this.fail('Use “export default” instead of “export =”.');
    this.edit(start, this.token.start, newlines(this.source.slice(start, this.token.start)));
    for (const name of this.statement()) this.exports.push([name, name]);
  }
}

const compile = (source, file = 'App.tsx') => new Compiler(source, file).compile();

/* ---------- Elements ---------- */

const Fragment = Symbol('Fragment');

function element(file, type, props, ...children) {
  if (type === undefined || type === null) {
    const line = props?.__line;
    throw new Error(`This component is undefined${line ? ` (${file}:${line})` : ''}. Check that it’s exported, and that the module supports it.`);
  }
  const { key = null, __line: line, ...rest } = props ?? {};
  if (children.length) rest.children = children.length === 1 ? children[0] : children;
  return { $element: true, type, props: rest, key, file, line };
}

const isElement = (value) => Boolean(value?.$element);
const flatChildren = (children) => (Array.isArray(children) ? children.flatMap(flatChildren) : children === null || children === undefined || typeof children === 'boolean' ? [] : [children]);

/* ---------- Styles ---------- */

const escapeHTML = (value) => String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const kebab = (name) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const resolveValue = (value) => (value?.$animated ? value.__get() : value);

function flatten(style) {
  if (!style) return {};
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flatten));
  return style;
}

const UNITLESS = words('opacity zIndex flex flexGrow flexShrink fontWeight aspectRatio order');
const EDGES = {
  Horizontal: ['Left', 'Right'], Vertical: ['Top', 'Bottom'],
};
const SHORTHANDS = words('margin padding borderWidth borderColor borderRadius inset gap flex');
const IGNORED_STYLES = words('elevation includeFontPadding textAlignVertical borderCurve tintColor resizeMode overlayColor shadowColor shadowOffset shadowOpacity shadowRadius textShadowColor textShadowOffset textShadowRadius');
const PLATFORM_COLORS = {
  label: ['#000', '#fff'], secondaryLabel: ['#3c3c4399', '#ebebf599'], tertiaryLabel: ['#3c3c434d', '#ebebf54d'],
  systemBackground: ['#fff', '#000'], secondarySystemBackground: ['#f2f2f7', '#1c1c1e'], tertiarySystemBackground: ['#fff', '#2c2c2e'],
  systemGroupedBackground: ['#f2f2f7', '#000'], secondarySystemGroupedBackground: ['#fff', '#1c1c1e'], separator: ['#3c3c4349', '#54545899'],
  systemBlue: ['#007aff', '#0a84ff'], systemRed: ['#ff3b30', '#ff453a'], systemGreen: ['#34c759', '#30d158'], systemOrange: ['#ff9500', '#ff9f0a'],
  systemYellow: ['#ffcc00', '#ffd60a'], systemPink: ['#ff2d55', '#ff375f'], systemPurple: ['#af52de', '#bf5af2'], systemTeal: ['#30b0c7', '#40c8e0'],
  systemIndigo: ['#5856d6', '#5e5ce6'], systemGray: ['#8e8e93', '#8e8e93'], systemGray2: ['#aeaeb2', '#636366'], systemGray3: ['#c7c7cc', '#48484a'],
  systemGray4: ['#d1d1d6', '#3a3a3c'], systemGray5: ['#e5e5ea', '#2c2c2e'], systemGray6: ['#f2f2f7', '#1c1c1e'], link: ['#007aff', '#0984ff'],
};

const length = (value) => (typeof value === 'number' ? `${value}px` : String(value));
const fade = (color, opacity) => (opacity >= 1 ? color : `color-mix(in srgb, ${color} ${Math.round(opacity * 1000) / 10}%, transparent)`);
const cssText = (value) => String(value).replace(/[;{}<>]/g, '');

function transformText(transform) {
  if (typeof transform === 'string') return transform;
  return transform.map((entry) => {
    const [name, raw] = Object.entries(entry)[0];
    const value = resolveValue(raw);
    if (name === 'matrix') return value.length === 16 ? `matrix3d(${value})` : `matrix(${value})`;
    return `${name}(${/^(translate|perspective)/.test(name) ? length(value) : value})`;
  }).join(' ');
}

const stylePriority = (name) => (SHORTHANDS.has(name) ? 0 : /(Horizontal|Vertical)$/.test(name) ? 1 : 2);

function styleToCSS(style) {
  const out = [];
  const add = (name, value) => out.push(`${name}:${cssText(value)}`);
  const names = Object.keys(style).filter((name) => !IGNORED_STYLES.has(name)).sort((a, b) => stylePriority(a) - stylePriority(b));
  for (const name of names) {
    const value = resolveValue(style[name]);
    if (value === undefined || value === null || Number.isNaN(value)) continue;
    const pair = name.match(/^(margin|padding)(Horizontal|Vertical)$/);
    if (pair) for (const edge of EDGES[pair[2]]) add(`${pair[1]}-${edge.toLowerCase()}`, length(value));
    else if (/^(margin|padding)(Start|End)$/.test(name)) add(name.replace(/(Start|End)$/, (edge) => `-inline-${edge.toLowerCase()}`), length(value));
    else if (name === 'start' || name === 'end') add(`inset-inline-${name}`, length(value));
    else if (name === 'transform') add('transform', transformText(value));
    else if (name === 'flex' && typeof value === 'number') add('flex', value > 0 ? `${value} 1 0%` : value < 0 ? '0 1 auto' : '0 0 auto');
    else if (name === 'fontFamily') { if (value !== 'System') add('font-family', `${/[\s]/.test(value) && !value.includes(',') ? `'${value.replace(/'/g, '')}'` : value}, -apple-system, system-ui, sans-serif`); }
    else if (name === 'fontVariant') add('font-variant-numeric', [].concat(value).join(' '));
    else if (name === 'textDecorationLine') add('text-decoration-line', value);
    else if (name === 'boxShadow' && Array.isArray(value)) add('box-shadow', value.map((s) => `${s.inset ? 'inset ' : ''}${length(s.offsetX)} ${length(s.offsetY)} ${length(s.blurRadius ?? 0)} ${length(s.spreadDistance ?? 0)} ${s.color ?? '#000'}`).join(','));
    else add(kebab(name), typeof value === 'number' && !UNITLESS.has(name) ? length(value) : value);
  }
  const shadowOpacity = resolveValue(style.shadowOpacity) ?? 0;
  if (shadowOpacity > 0) {
    const { width = 0, height = -3 } = style.shadowOffset ?? {};
    const shadow = `${width}px ${height}px ${(resolveValue(style.shadowRadius) ?? 3) * (style.backgroundColor ? 2 : 1)}px ${fade(style.shadowColor ?? '#000', shadowOpacity)}`;
    add(style.backgroundColor ? 'box-shadow' : 'filter', style.backgroundColor ? shadow : `drop-shadow(${shadow})`);
  }
  if (style.textShadowColor) {
    const { width = 0, height = 0 } = style.textShadowOffset ?? {};
    add('text-shadow', `${width}px ${height}px ${style.textShadowRadius ?? 0}px ${style.textShadowColor}`);
  }
  return out.join(';');
}

function describeValue(value) {
  const plain = resolveValue(value);
  if (typeof plain === 'function') return 'function';
  return typeof plain === 'object' ? JSON.stringify(plain, (key, item) => resolveValue(item)) : String(plain);
}
const styleModifiers = (style) => Object.entries(style).filter(([, value]) => value !== undefined && value !== null)
  .map(([name, value]) => ({ name, args: describeValue(value) }));

const BASE_CSS = `
.rn-root{position:relative;display:flex;flex-direction:column;height:100%;overflow:hidden;color:#000;font:14px/normal -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;-webkit-font-smoothing:antialiased;-webkit-tap-highlight-color:transparent}
.rn-root,.rn-root *{box-sizing:border-box}
.rn-c{display:contents}
.rn-v{display:flex;flex-direction:column;align-items:stretch;align-content:flex-start;position:relative;flex-shrink:0;min-width:0;min-height:0;margin:0;padding:0;border:0 solid #000}
.rn-t{display:block;position:relative;flex-shrink:0;min-width:0;margin:0;padding:0;border:0 solid #000;white-space:pre-wrap;overflow-wrap:break-word}
.rn-t .rn-t{display:inline}
.rn-clamp{display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden}
.rn-s{flex:1 1 auto;overflow:hidden auto;overscroll-behavior:contain;scrollbar-width:none}
.rn-s.rn-h{flex-direction:row;overflow:auto hidden}
.rn-s::-webkit-scrollbar{display:none}
.rn-img{display:block;flex-shrink:0;position:relative;border:0 solid #000;overflow:hidden}
.rn-p{cursor:pointer;user-select:none;-webkit-user-select:none;touch-action:manipulation}
.rn-p[aria-disabled=true]{cursor:default}
.rn-o{transition:opacity .15s}
.rn-o:active{opacity:var(--active,.2)!important;transition:none}
.rn-u:active{background-color:var(--underlay,#000)!important}
.rn-i{display:block;position:relative;flex-shrink:0;min-width:0;margin:0;padding:0;border:0 solid #000;border-radius:0;background:transparent;color:inherit;font:inherit;text-align:inherit;outline:none;resize:none;appearance:none;-webkit-appearance:none}
.rn-i::placeholder{color:var(--placeholder,#c7c7cd);opacity:1}
.rn-w{appearance:none;-webkit-appearance:none;position:relative;flex-shrink:0;width:51px;height:31px;margin:0;border-radius:16px;background:var(--off,#e9e9ea);cursor:pointer;transition:background-color .2s}
.rn-w::after{content:"";position:absolute;top:2px;left:2px;width:27px;height:27px;border-radius:50%;background:var(--thumb,#fff);box-shadow:0 3px 8px rgb(0 0 0/.15),0 1px 1px rgb(0 0 0/.16);transition:translate .2s cubic-bezier(.3,.7,.4,1)}
.rn-w:checked{background:var(--on,#34c759)}
.rn-w:checked::after{translate:20px 0}
.rn-w:disabled{opacity:.5;cursor:default}
.rn-a{align-items:center;justify-content:center}
.rn-a svg{display:block;animation:rn-spin .8s steps(8) infinite}
.rn-a[data-still] svg{animation:none}
@keyframes rn-spin{to{transform:rotate(1turn)}}
.rn-modal{position:absolute;inset:0;z-index:1000;display:flex;flex-direction:column}
.rn-slide{animation:rn-slide .35s cubic-bezier(.32,.72,0,1)}
@keyframes rn-slide{from{transform:translateY(100%)}}
.rn-fade{animation:rn-fade .2s}
@keyframes rn-fade{from{opacity:0}}
.rn-alert{position:absolute;inset:0;z-index:2000;display:flex;align-items:center;justify-content:center;background:rgb(0 0 0/.3);animation:rn-fade .15s}
.rn-alert-box{width:270px;border-radius:14px;overflow:hidden;background:rgb(249 249 249/.94);backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);color:#000;text-align:center;font-size:13px;line-height:1.3}
.rn-alert-text{padding:19px 16px 17px;white-space:pre-wrap}
.rn-alert-title{font-size:17px;font-weight:600}
.rn-alert-buttons{display:flex;border-top:.5px solid rgb(60 60 67/.3)}
.rn-alert-buttons.rn-stack{flex-direction:column}
.rn-alert-buttons div{flex:1;min-height:44px;display:flex;align-items:center;justify-content:center;font-size:17px;color:#007aff;cursor:pointer}
.rn-alert-buttons div+div{border-left:.5px solid rgb(60 60 67/.3)}
.rn-alert-buttons.rn-stack div+div{border-left:0;border-top:.5px solid rgb(60 60 67/.3)}
.rn-alert-buttons div:active{background:rgb(60 60 67/.12)}
.rn-root[data-theme=dark] .rn-alert-box{background:rgb(37 37 37/.94);color:#fff}
.rn-root[data-theme=dark] :is(.rn-alert-buttons,.rn-alert-buttons div){border-color:rgb(84 84 88/.65)}
.rn-error{height:100%;overflow:auto;padding:calc(var(--safe-top,20px) + 16px) 20px 20px;background:#fff;color:#1c1c1e;font:15px/1.4 -apple-system,system-ui,sans-serif}
.rn-error b{display:block;margin-bottom:8px;font-size:20px}
.rn-error p{margin:0 0 8px;white-space:pre-wrap;overflow-wrap:anywhere}
.rn-error code{font:13px ui-monospace,Menlo,monospace;color:#d70015}
@media (prefers-reduced-motion:reduce){.rn-slide,.rn-fade,.rn-alert{animation:none}}
`.replace(/\n/g, '');

/* ---------- Renderer ---------- */

const MAX_PASSES = 50;
const SENSOR_DEFAULTS = {
  accelerometer: { x: 0, y: 0, z: -1 }, shakeCount: 0, location: { lat: 37.7749, lon: -122.4194, city: 'San Francisco' },
  battery: { level: 1, charging: false }, network: { mode: 'wifi' }, lastPush: null, lastDeepLink: null,
};

function mergeSensors(current, partial = {}) {
  const next = { ...current };
  for (const [name, value] of Object.entries(partial ?? {})) {
    if (value === undefined) continue;
    const nested = value && typeof value === 'object' && ['accelerometer', 'location', 'battery', 'network'].includes(name);
    next[name] = nested ? { ...current[name], ...value } : value;
  }
  return next;
}

let current = null;
const now = () => root.performance?.now?.() ?? Date.now();
const sameDeps = (a, b) => Boolean(a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index])));

class Instance {
  constructor(id, options = {}) {
    this.id = id;
    this.options = options;
    this.sensors = mergeSensors(SENSOR_DEFAULTS, options.sensors);
    this.container = null;
    this.listeners = new Set();
    this.interactive = true;
    this.ids = new Map();
    this.reset();
  }

  reset() {
    this.records = new Map();
    this.actions = new Map();
    this.handlers = new Map();
    this.refs = new Map();
    this.layouts = new Map();
    this.timers = new Set();
    this.frames = new Set();
    this.alerts = [];
    this.diagnostics = [];
    this.crashed = null;
    this.pressed = null;
    this.linkListeners = new Set();
    this.sensorListeners = new Set();
    this.effects = [];
    this.html = '';
    this.hierarchy = [];
    this.renderTime = 0;
    this.alive = true;
  }

  get scheme() {
    if (this.colorScheme) return this.colorScheme;
    const host = this.container?.closest?.('[data-appearance]') ?? this.container?.getRootNode?.().host?.closest?.('[data-appearance]');
    return host?.dataset.appearance === 'dark' || String(this.state?.dark_mode) === 'true' ? 'dark' : 'light';
  }

  get size() {
    return { width: this.container?.clientWidth || 402, height: this.container?.clientHeight || 874 };
  }

  log(level, ...values) {
    const message = values.map((value) => {
      if (typeof value === 'string') return value;
      if (value instanceof Error) return `${value.name}: ${value.message}`;
      try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
    }).join(' ');
    this.options.onLog?.({ level, message, instanceId: this.id });
  }

  diagnose(error) {
    const frame = String(error?.stack ?? '').match(/ios-canvas-rn\/[^/\s]+\/([^\s:()]+):(\d+):(\d+)/);
    return {
      file: error?.file ?? frame?.[1], line: error?.line ?? (frame ? Number(frame[2]) - 2 : undefined), column: error?.column ?? (frame ? Number(frame[3]) : undefined),
      message: error?.message ?? String(error), severity: 'error',
    };
  }

  report(error) {
    const diagnostic = this.diagnose(error);
    this.diagnostics = [...this.diagnostics.slice(-19), diagnostic];
    this.log('error', diagnostic.file ? `${diagnostic.file}:${diagnostic.line} ${diagnostic.message}` : diagnostic.message);
    this.options.onError?.(diagnostic);
  }

  warnOnce(message, file, line) {
    if (this.diagnostics.some((entry) => entry.message === message && entry.line === line)) return;
    this.diagnostics = [...this.diagnostics, { file, line, message, severity: 'error' }];
    this.log('error', `${file}:${line} ${message}`);
  }

  /** Runs app code from a timer, promise or event, then renders whatever it changed. */
  run(callback, ...args) {
    if (!this.alive) return undefined;
    try {
      const result = callback?.(...args);
      if (typeof result?.then === 'function') result.then(undefined, (error) => { if (this.alive) this.report(error); });
      return result;
    } catch (error) {
      this.report(error);
      return undefined;
    }
  }

  schedule() {
    this.dirty = true;
    if (this.flushing || this.queued || !this.alive) return;
    this.queued = true;
    queueMicrotask(() => { this.queued = false; if (this.dirty && this.alive) this.flush(); });
  }

  flush() {
    if (this.flushing || !this.alive || !this.App) return;
    this.flushing = true;
    const started = now();
    const before = this.html;
    const beforeTree = this.hierarchyJSON;
    try {
      let passes = 0;
      do {
        if (++passes > MAX_PASSES) throw new Error('Too many re-renders. An effect or the render itself keeps updating state.');
        this.dirty = false;
        this.render();
        this.commit();
        this.runEffects();
      } while (this.dirty);
    } catch (error) {
      this.crash(error);
    } finally {
      current = null;
      this.flushing = false;
    }
    this.renderTime = now() - started;
    this.hierarchyJSON = JSON.stringify(this.hierarchy);
    if (this.hierarchyJSON !== beforeTree) this.options.onHierarchy?.(this.hierarchy);
    if (this.html !== before) for (const listener of [...this.listeners]) listener(this.result());
  }

  crash(error) {
    this.crashed = error;
    this.report(error);
    this.unmountComponents();
    this.App = null;
    this.showError(this.diagnostics.at(-1));
  }

  showError({ file, line, message }) {
    this.hierarchy = [];
    this.nextRefs = new Map();
    this.layouts.clear();
    this.actions.clear();
    this.html = `<style>${BASE_CSS}</style><div class="rn-error"><b>This app can’t run</b><p>${escapeHTML(message)}</p>${file ? `<code>${escapeHTML(file)}${line ? `:${line}` : ''}</code>` : ''}</div>`;
    this.commit();
  }

  result() {
    return { html: this.html, hierarchy: this.hierarchy, diagnostics: this.diagnostics, render_ms: this.renderTime };
  }

  idFor(path) {
    if (!this.ids.has(path)) this.ids.set(path, `rn${this.ids.size + 1}`);
    return this.ids.get(path);
  }

  render() {
    this.visited = new Set();
    this.actions = new Map();
    this.handlers = new Map();
    this.nextRefs = new Map();
    this.layouts = new Map([...this.layouts].map(([id, entry]) => [id, { ...entry, handler: null }]));
    this.effects = [];
    this.portals = [];
    const env = { out: [], nodes: [], text: null, contexts: new Map(), svg: false };
    const props = { ...this.options.props, state: this.state, sensors: this.sensors };
    this.renderNode(element(this.entry, this.App, { ...props, __line: this.App.line }), 'root', env);
    const { scheme } = this;
    this.html = `<style>${BASE_CSS}</style><div class="rn-root" data-theme="${scheme}" style="background:${scheme === 'dark' ? '#000' : '#fff'}">${env.out.join('')}${this.portals.join('')}${this.renderAlert(env)}</div>`;
    this.hierarchy = env.nodes;
    for (const [path, record] of this.records) if (!this.visited.has(path)) this.dispose(path, record);
  }

  renderNode(node, path, env) {
    if (node === null || node === undefined || typeof node === 'boolean' || node === '') return;
    if (Array.isArray(node)) {
      node.forEach((child, index) => this.renderNode(child, `${path}/${index}`, env));
      return;
    }
    if (typeof node === 'string' || typeof node === 'number' || typeof node === 'bigint') {
      if (env.text) { env.text.push(String(node)); env.out.push(escapeHTML(node)); return; }
      if (String(node).trim()) this.warnOnce(`Text must be inside a <Text> component: “${String(node).trim().slice(0, 40)}”.`, env.file ?? this.entry, env.line);
      return;
    }
    if (!isElement(node)) {
      throw new Error(typeof node === 'function' ? 'A function was used as a child. Did you mean to call it or render it as a component?'
        : `Objects can’t be rendered as children (found keys: ${Object.keys(node).join(', ')}).`);
    }
    const { type, props, key } = node;
    const at = key === null ? path : `${path.slice(0, path.lastIndexOf('/'))}/$${encodeURIComponent(key)}`;
    if (type === Fragment) { this.renderNode(props.children, `${at}/f`, env); return; }
    if (type.$provider) {
      this.renderNode(props.children, `${at}/p`, { ...env, contexts: new Map(env.contexts).set(type.$provider, props.value) });
      return;
    }
    if (type.$consumer) { this.renderNode(props.children(env.contexts.has(type.$consumer) ? env.contexts.get(type.$consumer) : type.$consumer.value), `${at}/k`, env); return; }
    if (type.$host) { type.$host(this, node, at, { ...env, file: node.file, line: node.line }); return; }
    if (typeof type === 'string') throw new Error(`<${type}> is a web element (${node.file}:${node.line}). Use a React Native component such as <View> or <Text>.`);
    this.renderComponent(node, at, env);
  }

  renderComponent(node, path, env) {
    let { type } = node;
    let name = type.displayName;
    while (type.$memo) { type = type.$memo; name ??= type.displayName; }
    const render = type.$forwardRef ?? type;
    if (typeof render !== 'function') throw new Error(`Can’t render this element type (${node.file}:${node.line}).`);
    if (render.prototype?.render || render.prototype?.$component) throw new Error(`${render.name} is a class component. Only function components are supported.`);
    name ??= render.name || 'Component';
    let record = this.records.get(path);
    if (record && record.type !== render) { this.dispose(path, record); record = null; }
    if (!record) {
      record = { type: render, hooks: [], pending: [] };
      this.records.set(path, record);
    }
    this.visited.add(path);
    record.pending = [];
    const outer = current;
    current = { instance: this, record, index: 0, contexts: env.contexts, path };
    let output;
    let hookCount;
    try {
      const props = render.defaultProps ? { ...render.defaultProps, ...node.props } : node.props;
      if (type.$forwardRef) { const { ref = null, ...rest } = props; output = render(rest, ref); } else output = render(props);
      hookCount = current.index;
    } finally {
      current = outer;
    }
    if (record.hookCount !== undefined && record.hookCount !== hookCount) throw new Error(`${name} called a different number of hooks than last time. Call hooks unconditionally, before any early return.`);
    record.hookCount = hookCount;
    const id = this.idFor(path);
    const entry = { id, name, detail: '', custom: true, file: node.file, line: node.line ?? undefined, modifiers: [], children: [] };
    env.nodes.push(entry);
    const inline = env.text || env.svg;
    const tag = env.svg ? 'g' : 'span';
    env.out.push(inline ? `<${tag} data-node-id="${id}" data-view="${escapeHTML(name)}">` : `<div class="rn-c" data-node-id="${id}" data-view="${escapeHTML(name)}">`);
    this.renderNode(output, `${path}/c`, { ...env, nodes: entry.children, file: node.file, line: node.line });
    env.out.push(inline ? `</${tag}>` : '</div>');
    this.effects.push(...record.pending);
  }

  /** Opens a native view: registers its node, ref and layout callback, and returns the shared attributes. */
  begin(node, path, env, name, { detail = '', style, extraClass = '', css = '', after } = {}) {
    const { props } = node;
    const id = this.idFor(path);
    const pressed = this.pressed === id;
    const flat = flatten(style ?? (typeof props.style === 'function' ? props.style({ pressed }) : props.style));
    const entry = { id, name, detail, custom: false, file: node.file, line: node.line, modifiers: styleModifiers(flat), children: [] };
    env.nodes.push(entry);
    const label = props.accessibilityLabel ?? props['aria-label'];
    const role = props.accessibilityRole ?? props.role;
    const text = [css, styleToCSS(flat), after?.(flat)].filter(Boolean).join(';');
    let attributes = ` class="${extraClass}" data-node-id="${id}" data-view="${name}"`;
    if (text) attributes += ` style="${escapeHTML(text)}"`;
    if (props.testID) attributes += ` data-testid="${escapeHTML(props.testID)}"`;
    if (label) attributes += ` aria-label="${escapeHTML(label)}"`;
    if (role && role !== 'none') attributes += ` role="${escapeHTML({ header: 'heading', image: 'img' }[role] ?? role)}"`;
    if (props.accessibilityState?.selected !== undefined) attributes += ` aria-pressed="${Boolean(props.accessibilityState.selected)}"`;
    if (props.pointerEvents === 'none') attributes += ' inert';
    if (props.onLayout) this.layouts.set(id, { ...this.layouts.get(id), handler: props.onLayout });
    if (props.ref) this.nextRefs.set(id, props.ref);
    return { id, entry, attributes, flat, pressed };
  }

  pressable(id, props, role) {
    if (!props.onPress && !props.onLongPress && !props.onPressIn && !props.onPressOut) return '';
    if (props.disabled) return ' aria-disabled="true"';
    this.actions.set(`press:${id}`, () => props.onPress?.(this.event()));
    this.handlers.set(id, { ...this.handlers.get(id), pressIn: props.onPressIn, pressOut: props.onPressOut, longPress: props.onLongPress });
    return `${role ? '' : ' role="button"'} tabindex="0" data-action="press:${id}"`;
  }

  event(nativeEvent = {}) {
    return { nativeEvent: { timestamp: Date.now(), ...nativeEvent }, target: null, stopPropagation() {}, preventDefault() {}, persist() {} };
  }

  renderAlert(env) {
    const alert = this.alerts[0];
    if (!alert) return '';
    const buttons = alert.buttons.map((button, index) => {
      const action = `alert:${index}`;
      this.actions.set(action, () => { this.alerts.shift(); this.schedule(); button.onPress?.(); });
      const style = `${button.style === 'destructive' ? 'color:#ff3b30;' : ''}${button.style === 'cancel' || button.isPreferred || alert.buttons.length === 1 ? 'font-weight:600' : ''}`;
      return { action, index, label: button.text ?? 'OK', style };
    });
    env.nodes.push({ id: 'alert', name: 'Alert', detail: alert.title, custom: false, modifiers: [],
      children: buttons.map(({ index, label }) => ({ id: `alert-${index}`, name: 'Button', detail: label, custom: false, modifiers: [], children: [] })) });
    return `<div class="rn-alert" data-node-id="alert" data-view="Alert" role="alertdialog"><div class="rn-alert-box"><div class="rn-alert-text"><div class="rn-alert-title">${escapeHTML(alert.title)}</div>${escapeHTML(alert.message)}</div>`
      + `<div class="rn-alert-buttons${buttons.length > 2 ? ' rn-stack' : ''}">${buttons.map(({ action, index, label, style }) =>
        `<div role="button" tabindex="0" data-node-id="alert-${index}" data-view="Button" data-action="${action}" style="${style}">${escapeHTML(label)}</div>`).join('')}</div></div></div>`;
  }

  /* Commit */

  commit() {
    if (this.container) {
      const template = root.document.createElement('template');
      template.innerHTML = this.html;
      morphChildren(this.container, template.content);
    }
    this.commitRefs();
    this.commitLayouts();
  }

  find(id) { return this.container?.querySelector(`[data-node-id="${id}"]`) ?? null; }

  commitRefs() {
    const next = this.nextRefs ?? new Map();
    const assign = (ref, value) => { if (typeof ref === 'function') ref(value); else if (ref) ref.current = value; };
    for (const [id, ref] of this.refs) if (next.get(id) !== ref) assign(ref, null);
    for (const [id, ref] of next) if (this.refs.get(id) !== ref) assign(ref, this.handle(id));
    this.refs = next;
  }

  /** The imperative API behind a ref. It looks the DOM node up on use, so it stays valid across renders. */
  handle(id) {
    const node = () => this.find(id);
    const scroll = (options) => node()?.scrollTo({ behavior: options.animated === false ? 'instant' : 'smooth', ...options });
    return {
      focus: () => node()?.focus(), blur: () => node()?.blur(), isFocused: () => Boolean(node()?.matches(':focus')),
      clear: () => { const field = node(); if (field) { field.value = ''; this.dispatch(`input:${id}`, ''); } },
      scrollTo: (options = {}, ...rest) => (typeof options === 'number' ? scroll({ left: options, top: rest[0] ?? 0 }) : scroll({ left: options.x, top: options.y, animated: options.animated })),
      scrollToEnd: (options = {}) => scroll({ ...options, top: node()?.scrollHeight, left: node()?.scrollWidth }),
      scrollToOffset: ({ offset, animated }) => scroll({ [node()?.classList.contains('rn-h') ? 'left' : 'top']: offset, animated }),
      scrollToIndex: ({ index, animated }) => node()?.querySelectorAll('[data-cell]')[index]?.scrollIntoView({ behavior: animated === false ? 'instant' : 'smooth', block: 'nearest', inline: 'nearest' }),
      measure: (callback) => { const box = node(); if (box) callback(box.offsetLeft, box.offsetTop, box.offsetWidth, box.offsetHeight, box.offsetLeft, box.offsetTop); },
      setNativeProps() {},
    };
  }

  commitLayouts() {
    if (!this.container) return;
    for (const [id, entry] of this.layouts) {
      const node = this.find(id);
      if (!node || !entry.handler) { this.layouts.delete(id); continue; }
      const layout = { x: node.offsetLeft, y: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight };
      const key = JSON.stringify(layout);
      if (entry.key === key) continue;
      entry.key = key;
      this.run(entry.handler, this.event({ layout }));
    }
  }

  runEffects() {
    const ready = this.effects;
    this.effects = [];
    for (const layoutPhase of [true, false]) {
      const phase = ready.filter((hook) => hook.layout === layoutPhase);
      for (const hook of phase) this.cleanUp(hook);
      for (const hook of phase) {
        const result = this.run(hook.effect);
        hook.cleanup = typeof result === 'function' ? result : null;
      }
    }
  }

  cleanUp(hook) {
    const { cleanup } = hook;
    hook.cleanup = null;
    if (cleanup) this.run(cleanup);
  }

  dispose(path, record) {
    this.records.delete(path);
    record.disposed = true;
    for (const hook of record.hooks) if (hook.effect) this.cleanUp(hook);
  }

  unmountComponents() {
    for (const [path, record] of [...this.records]) this.dispose(path, record);
    for (const cancel of this.timers) cancel();
    this.timers.clear();
  }

  destroy() {
    this.unmountComponents();
    this.nextRefs = new Map();
    this.commitRefs();
    this.alive = false;
    this.App = null;
  }

  /* Input */

  dispatch(actionId, payload) {
    const action = this.actions.get(actionId);
    if (!action) throw new Error(this.crashed ? 'This app stopped after an error. Fix the source to restart it.' : `No action “${actionId}” on screen. Available: ${[...this.actions.keys()].join(', ') || 'none'}.`);
    this.run(action, payload);
    if (this.dirty) this.flush();
  }

  updateSensors(partial) {
    const previous = this.sensors;
    this.sensors = mergeSensors(previous, partial);
    if (JSON.stringify(previous) === JSON.stringify(this.sensors)) return;
    for (const listener of [...this.sensorListeners]) this.run(listener, this.sensors, previous);
    if (this.sensors.lastDeepLink && this.sensors.lastDeepLink.at !== previous.lastDeepLink?.at) {
      for (const listener of [...this.linkListeners]) this.run(listener, { url: this.sensors.lastDeepLink.url });
    }
    this.dirty = true;
    this.flush();
  }

  attach(container) {
    if (this.container === container) return;
    this.detach();
    this.container = container;
    this.listening = new AbortController();
    const listen = (type, handler, options) => container.addEventListener(type, handler, { signal: this.listening.signal, ...options });
    const inspecting = () => !this.interactive || Boolean(container.closest('[data-inspecting]') || container.getRootNode().host?.closest('[data-inspecting]'));
    const control = (event) => (inspecting() ? null : event.target.closest?.('[data-action]'));
    const isField = (node) => /^(INPUT|TEXTAREA)$/.test(node.nodeName);
    let longPressed = null;
    let holdTimer;

    listen('click', (event) => {
      const target = control(event);
      if (!target) return;
      event.stopPropagation();
      if (isField(target) || target.getAttribute('aria-disabled') === 'true') return;
      const held = longPressed === target.dataset.nodeId;
      longPressed = null;
      if (held) return;
      this.dispatch(target.dataset.action);
    });
    listen('pointerdown', (event) => {
      const target = control(event);
      const id = target?.dataset.nodeId;
      const handlers = this.handlers.get(id);
      longPressed = null;
      if (!handlers) return;
      this.pressed = id;
      if (handlers.styled || handlers.pressIn) { this.run(handlers.pressIn, this.event()); this.dirty = true; this.flush(); }
      if (handlers.longPress) holdTimer = setTimeout(() => { longPressed = id; this.run(handlers.longPress, this.event()); if (this.dirty) this.flush(); }, 500);
    });
    const release = () => {
      clearTimeout(holdTimer);
      if (!this.pressed) return;
      const handlers = this.handlers.get(this.pressed);
      this.pressed = null;
      if (handlers?.styled || handlers?.pressOut) { this.run(handlers.pressOut, this.event()); this.dirty = true; this.flush(); }
    };
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) listen(type, release);
    listen('input', (event) => {
      const target = control(event);
      if (!target || !isField(target)) return;
      event.stopPropagation();
      this.dispatch(target.dataset.action, target.type === 'checkbox' ? target.checked : target.value);
      if (target.type === 'checkbox') target.checked = target.hasAttribute('checked');
      else if (target.dataset.controlled !== undefined && target.value !== target.defaultValue) target.value = target.defaultValue;
    });
    listen('change', (event) => { if (control(event)) event.stopPropagation(); });
    listen('keydown', (event) => {
      const target = control(event);
      if (!target) return;
      if (event.key === 'Enter' && target.dataset.submit && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        this.dispatch(target.dataset.submit, target.value);
        if (target.dataset.blur !== undefined) target.blur();
      } else if (['Enter', ' '].includes(event.key) && !isField(target)) {
        event.preventDefault();
        event.stopPropagation();
        this.dispatch(target.dataset.action);
      }
    });
    for (const [type, name] of [['focusin', 'focus'], ['focusout', 'blur']]) {
      listen(type, (event) => {
        const handler = this.handlers.get(event.target.dataset?.nodeId)?.[name];
        if (handler) { this.run(handler, this.event({ text: event.target.value })); if (this.dirty) this.flush(); }
      });
    }
    listen('scroll', (event) => {
      const { target } = event;
      const handlers = this.handlers.get(target.dataset?.nodeId);
      if (!handlers) return;
      if (handlers.scroll) {
        this.run(handlers.scroll, this.event({
          contentOffset: { x: target.scrollLeft, y: target.scrollTop }, contentSize: { width: target.scrollWidth, height: target.scrollHeight },
          layoutMeasurement: { width: target.clientWidth, height: target.clientHeight },
        }));
      }
      const nearEnd = target.scrollHeight - target.scrollTop - target.clientHeight < target.clientHeight / 2;
      if (handlers.endReached && nearEnd && handlers.endReached.at !== target.scrollHeight) this.run(handlers.endReached, { distanceFromEnd: 0 });
      if (this.dirty) this.flush();
    }, { capture: true });
  }

  detach() {
    this.listening?.abort();
    this.container?.replaceChildren();
    this.container = null;
  }
}

/** Patches the live DOM in place, keeping scroll position, focus and loaded images across renders. */
function morphChildren(parent, next) {
  const compatible = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && a.dataset?.nodeId === b.dataset?.nodeId && a.dataset?.view === b.dataset?.view;
  const remaining = new Set(parent.childNodes);
  let cursor = parent.firstChild;
  for (const incoming of [...next.childNodes]) {
    let match = cursor && remaining.has(cursor) && compatible(cursor, incoming) ? cursor : null;
    if (!match && incoming.dataset?.nodeId) match = [...remaining].find((node) => compatible(node, incoming));
    if (!match) { parent.insertBefore(incoming, cursor); continue; }
    remaining.delete(match);
    if (match === cursor) cursor = cursor.nextSibling;
    else parent.insertBefore(match, cursor);
    morphNode(match, incoming);
  }
  for (const node of remaining) node.remove();
}

function morphNode(node, next) {
  if (node.nodeType !== 1) {
    if (node.data !== next.data) node.data = next.data;
    return;
  }
  for (const { name } of [...node.attributes]) if (!next.hasAttribute(name)) node.removeAttribute(name);
  for (const { name, value } of next.attributes) if (node.getAttribute(name) !== value) node.setAttribute(name, value);
  if (node.nodeName === 'TEXTAREA') { if (next.dataset.controlled !== undefined && node.value !== next.value) node.value = next.value; return; }
  morphChildren(node, next);
  if (node.nodeName !== 'INPUT') return;
  if (node.type === 'checkbox') node.checked = next.hasAttribute('checked');
  else if (next.dataset.controlled !== undefined && node.value !== next.getAttribute('value')) node.value = next.getAttribute('value');
}

/* ---------- React ---------- */

function useHook(create) {
  if (!current) throw new Error('Hooks can only be called while a component renders.');
  const { record } = current;
  const index = current.index++;
  return record.hooks[index] ??= create(current);
}

function useReducer(reducer, initial, init) {
  const hook = useHook(({ instance, record }) => {
    const created = { value: init ? init(initial) : initial };
    created.dispatch = (action) => {
      if (record.disposed) return;
      const next = created.reducer(created.value, action);
      if (Object.is(next, created.value)) return;
      created.value = next;
      instance.schedule();
    };
    return created;
  });
  hook.reducer = reducer;
  return [hook.value, hook.dispatch];
}

const applyUpdate = (value, update) => (typeof update === 'function' ? update(value) : update);
const useState = (initial) => useReducer(applyUpdate, initial, (value) => (typeof value === 'function' ? value() : value));
const useRef = (initial = null) => useHook(() => ({ current: initial }));

function useMemo(factory, deps) {
  const hook = useHook(() => ({}));
  if (!hook.filled || !sameDeps(hook.deps, deps)) Object.assign(hook, { value: factory(), deps, filled: true });
  return hook.value;
}
const useCallback = (callback, deps) => useMemo(() => callback, deps);

function addEffect(effect, deps, layout) {
  const hook = useHook(() => ({ layout }));
  if (hook.effect && sameDeps(hook.deps, deps)) return;
  hook.effect = effect;
  hook.deps = deps;
  current.record.pending.push(hook);
}
const useEffect = (effect, deps) => addEffect(effect, deps, false);
const useLayoutEffect = (effect, deps) => addEffect(effect, deps, true);
const useContext = (context) => { useHook(() => ({})); return current.contexts.has(context) ? current.contexts.get(context) : context.value; };
const useId = () => useHook(({ path, index }) => ({ value: `:${path}:${index}:` })).value;
const useInstance = () => { if (!current) throw new Error('Hooks can only be called while a component renders.'); return current.instance; };
const useSensors = () => useInstance().sensors;

function createContext(value) {
  const context = { value };
  context.Provider = { $provider: context };
  context.Consumer = { $consumer: context };
  context.$provider = context;
  return context;
}

class Component {
  constructor() { throw new Error('Class components aren’t supported. Use a function component with hooks.'); }
}
Component.prototype.$component = true;

const Children = {
  toArray: flatChildren,
  map: (children, callback) => flatChildren(children).map((child, index) => { const result = callback(child, index); return isElement(result) && result.key === null ? { ...result, key: child?.key ?? index } : result; }),
  forEach: (children, callback) => flatChildren(children).forEach(callback),
  count: (children) => flatChildren(children).length,
  only: (children) => { if (!isElement(children)) throw new Error('Children.only expects one element.'); return children; },
};

const React = {
  Fragment, StrictMode: Fragment, Children, Component, PureComponent: Component, createContext,
  createElement: (type, props, ...children) => element('App', type, props, ...children),
  cloneElement: (original, props = {}, ...children) => {
    const { key = original.key, ...rest } = props ?? {};
    return { ...original, key, props: { ...original.props, ...rest, ...(children.length && { children: children.length === 1 ? children[0] : children }) } };
  },
  isValidElement: isElement, memo: (type) => ({ $memo: type }), forwardRef: (render) => ({ $forwardRef: render, displayName: render.name || undefined }),
  createRef: () => ({ current: null }), startTransition: (callback) => callback(),
  useState, useReducer, useEffect, useLayoutEffect, useInsertionEffect: useLayoutEffect, useMemo, useCallback, useRef, useContext, useId,
  useImperativeHandle: (ref, create, deps) => useLayoutEffect(() => {
    const value = create();
    if (typeof ref === 'function') ref(value); else if (ref) ref.current = value;
  }, deps), useTransition: () => [false, (callback) => callback()], useDeferredValue: (value) => value, useDebugValue() {},
  useSyncExternalStore: (subscribe, getSnapshot) => {
    const [, refresh] = useReducer((count) => count + 1, 0);
    useEffect(() => subscribe(refresh), [subscribe]);
    return getSnapshot();
  },
};

/* ---------- React Native views ---------- */

const host = (name, render) => ({ $host: render, displayName: name });
const childEnv = (env, entry, extra) => ({ ...env, nodes: entry.children, text: null, ...extra });

function plainText(children) {
  return flatChildren(children).map((child) => (typeof child === 'string' || typeof child === 'number' ? child : isElement(child) ? plainText(child.props.children) : '')).join('');
}

function box(name, { className = '', css = '', tag = 'div', detail, attributes: extra, before, after } = {}) {
  return host(name, (instance, node, path, env) => {
    const { props } = node;
    const view = instance.begin(node, path, env, name, {
      extraClass: `rn-v${className ? ` ${className}` : ''}`, css: typeof css === 'function' ? css(props, instance) : css, detail: detail?.(props), after: after && ((style) => after(props, style)),
    });
    env.out.push(`<${tag}${view.attributes}${extra?.(props) ?? ''}>`);
    before?.(instance, props, env);
    instance.renderNode(props.children, `${path}/h`, childEnv(env, view.entry));
    env.out.push(`</${tag}>`);
  });
}

function touchable(name, className, css) {
  return host(name, (instance, node, path, env) => {
    const { props } = node;
    const label = props.accessibilityLabel ?? (typeof props.children === 'function' ? '' : plainText(props.children)).trim();
    const id = instance.idFor(path);
    const attributes = instance.pressable(id, props, props.accessibilityRole ?? props.role);
    const view = instance.begin(node, path, env, name, { extraClass: `rn-v${className && ` ${className}`}${attributes ? ' rn-p' : ''}`, css: css?.(props), detail: label.slice(0, 60) });
    if (typeof props.style === 'function' || typeof props.children === 'function') instance.handlers.set(id, { ...instance.handlers.get(id), styled: true });
    env.out.push(`<div${view.attributes}${attributes}>`);
    instance.renderNode(typeof props.children === 'function' ? props.children({ pressed: view.pressed }) : props.children, `${path}/h`, childEnv(env, view.entry));
    env.out.push('</div>');
  });
}

const Text = host('Text', (instance, node, path, env) => {
  const { props } = node;
  const id = instance.idFor(path);
  const attributes = instance.pressable(id, props, props.accessibilityRole ?? props.role);
  const clamp = props.numberOfLines > 0 && !env.text;
  const view = instance.begin(node, path, env, 'Text', {
    extraClass: `rn-t${attributes ? ' rn-p' : ''}${clamp ? ' rn-clamp' : ''}`, css: clamp ? `-webkit-line-clamp:${Number(props.numberOfLines)}` : '',
  });
  const text = [];
  env.out.push(`<span${view.attributes}${attributes}>`);
  instance.renderNode(props.children, `${path}/h`, childEnv(env, view.entry, { text }));
  env.out.push('</span>');
  view.entry.detail = text.join('').trim();
  env.text?.push(...text);
});

const imageSource = (source) => {
  const value = Array.isArray(source) ? source[0] : source;
  const uri = typeof value === 'string' ? value : value?.uri ?? '';
  return /^(https?:|data:image\/|blob:|\/)/i.test(uri) ? uri : '';
};
const FITS = { cover: 'cover', contain: 'contain', stretch: 'fill', center: 'none', repeat: 'cover' };

const Image = host('Image', (instance, node, path, env) => {
  const { props } = node;
  const source = imageSource(props.source ?? props.src);
  const view = instance.begin(node, path, env, 'Image', { extraClass: 'rn-img', detail: source.startsWith('data:') ? '' : source.split('/').at(-1) });
  const fit = FITS[props.resizeMode ?? view.flat.resizeMode ?? 'cover'];
  const attributes = view.attributes.includes(' style="') ? view.attributes.replace(' style="', ` style="object-fit:${fit};`) : `${view.attributes} style="object-fit:${fit}"`;
  env.out.push(`<img${attributes}${source ? ` src="${escapeHTML(source)}"` : ''} alt="${escapeHTML(props.alt ?? props.accessibilityLabel ?? '')}" draggable="false">`);
});

const ImageBackground = box('ImageBackground', {
  before: (instance, props, env) => {
    const source = imageSource(props.source);
    const style = styleToCSS({ position: 'absolute', inset: 0, width: '100%', height: '100%', ...flatten(props.imageStyle) });
    if (source) env.out.push(`<img class="rn-img" style="${escapeHTML(style)};object-fit:${FITS[props.resizeMode ?? 'cover']}" src="${escapeHTML(source)}" alt="" draggable="false">`);
  },
});

/** The insets add to the app's own padding, as in react-native-safe-area-context. */
const SafeAreaView = box('SafeAreaView', {
  after: ({ edges }, style) => ['Top', 'Bottom'].filter((edge) => !edges || (Array.isArray(edges) ? edges.includes(edge.toLowerCase()) : edges[edge.toLowerCase()] !== 'off'))
    .map((edge) => {
      const padding = resolveValue(style[`padding${edge}`] ?? style.paddingVertical ?? style.padding ?? 0);
      return `padding-${edge.toLowerCase()}:calc(var(--safe-${edge.toLowerCase()},0px) + ${cssText(length(padding))})`;
    }).join(';'),
});

function renderScroll(instance, node, path, env, name, content) {
  const { props } = node;
  const extra = [
    props.pagingEnabled && `scroll-snap-type:${props.horizontal ? 'x' : 'y'} mandatory`,
    props.scrollEnabled === false && 'overflow:hidden',
    ['automatic', 'always'].includes(props.contentInsetAdjustmentBehavior) && 'padding-top:var(--safe-top,0px);padding-bottom:var(--safe-bottom,0px)',
  ].filter(Boolean).join(';');
  const view = instance.begin(node, path, env, name, { extraClass: `rn-v rn-s${props.horizontal ? ' rn-h' : ''}`, after: () => extra });
  instance.handlers.set(view.id, { ...instance.handlers.get(view.id), scroll: props.onScroll, endReached: props.onEndReached });
  const style = styleToCSS({ ...(props.horizontal && { flexDirection: 'row' }), ...flatten(props.contentContainerStyle) });
  env.out.push(`<div${view.attributes} data-scroll="${view.id}"><div class="rn-v"${style ? ` style="${escapeHTML(style)}"` : ''}>`);
  content(childEnv(env, view.entry));
  env.out.push('</div></div>');
}

const ScrollView = host('ScrollView', (instance, node, path, env) => {
  renderScroll(instance, node, path, env, 'ScrollView', (inner) => instance.renderNode(node.props.children, `${path}/h`, inner));
});

const slot = (value) => (!value || isElement(value) ? value : { $element: true, type: value, props: {}, key: null });
const separators = { highlight() {}, unhighlight() {}, updateProps() {} };
const cellKey = (props, item, index) => props.keyExtractor?.(item, index) ?? item?.key ?? item?.id ?? index;

const FlatList = host('FlatList', (instance, node, path, env) => {
  const { props } = node;
  const data = Array.from(props.data ?? []);
  const columns = props.numColumns ?? 1;
  renderScroll(instance, node, path, env, 'FlatList', (inner) => {
    const show = (value, name) => instance.renderNode(slot(value), `${path}/${name}`, inner);
    show(props.ListHeaderComponent, 'header');
    if (!data.length) show(props.ListEmptyComponent, 'empty');
    const cell = (item, index) => {
      const at = `${path}/item/${encodeURIComponent(cellKey(props, item, index))}`;
      const output = typeof props.renderItem === 'function' ? props.renderItem({ item, index, separators }) : slot(props.ListItemComponent);
      env.out.push('<div class="rn-c" data-cell>');
      instance.renderNode(output && { ...output, key: null }, `${at}/c`, inner);
      env.out.push('</div>');
    };
    for (let index = 0; index < data.length; index += columns) {
      if (columns > 1) env.out.push(`<div class="rn-v" style="${escapeHTML(styleToCSS({ flexDirection: 'row', ...flatten(props.columnWrapperStyle) }))}">`);
      data.slice(index, index + columns).forEach((item, offset) => cell(item, index + offset));
      if (columns > 1) env.out.push('</div>');
      if (props.ItemSeparatorComponent && index + columns < data.length) show(props.ItemSeparatorComponent, `separator${index}`);
    }
    show(props.ListFooterComponent, 'footer');
  });
});

const SectionList = host('SectionList', (instance, node, path, env) => {
  const { props } = node;
  renderScroll(instance, node, path, env, 'SectionList', (inner) => {
    const show = (value, name) => instance.renderNode(slot(value), `${path}/${name}`, inner);
    show(props.ListHeaderComponent, 'header');
    if (!props.sections?.length) show(props.ListEmptyComponent, 'empty');
    (props.sections ?? []).forEach((section, position) => {
      const at = `s${section.key ?? position}`;
      if (position) show(props.SectionSeparatorComponent, `${at}/gap`);
      show(props.renderSectionHeader?.({ section }), `${at}/header`);
      section.data.forEach((item, index) => {
        const output = (section.renderItem ?? props.renderItem)({ item, index, section, separators });
        show(output && { ...output, key: null }, `${at}/${encodeURIComponent(cellKey(props, item, index))}`);
        if (index < section.data.length - 1) show(props.ItemSeparatorComponent, `${at}/separator${index}`);
      });
      show(props.renderSectionFooter?.({ section }), `${at}/footer`);
    });
    show(props.ListFooterComponent, 'footer');
  });
});

const INPUT_MODES = { numeric: 'numeric', 'number-pad': 'numeric', 'decimal-pad': 'decimal', 'phone-pad': 'tel', 'email-address': 'email', url: 'url', 'web-search': 'search' };

const TextInput = host('TextInput', (instance, node, path, env) => {
  const { props } = node;
  const controlled = props.value !== undefined && props.value !== null;
  const value = String(controlled ? props.value : props.defaultValue ?? '');
  const css = props.placeholderTextColor ? `--placeholder:${cssText(props.placeholderTextColor)}` : '';
  const view = instance.begin(node, path, env, 'TextInput', { extraClass: 'rn-i', css, detail: value || props.placeholder || '' });
  const { id } = view;
  const event = (text) => instance.event({ text });
  instance.actions.set(`input:${id}`, (payload) => {
    const text = String(payload ?? '').slice(0, props.maxLength ?? Infinity);
    props.onChange?.(event(text));
    props.onChangeText?.(text);
  });
  instance.handlers.set(id, { focus: props.onFocus, blur: (e) => { props.onBlur?.(e); props.onEndEditing?.(e); } });
  let attributes = `${view.attributes} data-action="input:${id}"`;
  if (props.onSubmitEditing || !props.multiline) {
    instance.actions.set(`submit:${id}`, (payload) => props.onSubmitEditing?.(event(String(payload ?? value))));
    if (!props.multiline) attributes += ` data-submit="submit:${id}"${props.blurOnSubmit === false ? '' : ' data-blur'}`;
  }
  if (controlled) attributes += ' data-controlled';
  if (props.placeholder) attributes += ` placeholder="${escapeHTML(props.placeholder)}"`;
  if (props.maxLength) attributes += ` maxlength="${Number(props.maxLength)}"`;
  if (props.editable === false || props.readOnly) attributes += ' readonly';
  if (props.autoFocus) attributes += ' autofocus';
  const mode = props.inputMode ?? INPUT_MODES[props.keyboardType];
  if (mode) attributes += ` inputmode="${escapeHTML(mode)}"`;
  attributes += ` autocomplete="off" autocapitalize="${escapeHTML(props.autoCapitalize ?? 'sentences')}" spellcheck="${props.autoCorrect !== false}"`;
  if (props.multiline) env.out.push(`<textarea${attributes} rows="${Number(props.numberOfLines ?? 2)}">\n${escapeHTML(value)}</textarea>`);
  else env.out.push(`<input${attributes} type="${props.secureTextEntry ? 'password' : 'text'}" value="${escapeHTML(value)}">`);
});

const Switch = host('Switch', (instance, node, path, env) => {
  const { props } = node;
  const colors = { '--off': props.trackColor?.false ?? props.ios_backgroundColor, '--on': props.trackColor?.true, '--thumb': props.thumbColor };
  const css = Object.entries(colors).filter(([, color]) => color).map(([name, color]) => `${name}:${cssText(color)}`).join(';');
  const view = instance.begin(node, path, env, 'Switch', { extraClass: 'rn-w', css, detail: props.value ? 'on' : 'off' });
  const action = `toggle:${view.id}`;
  if (!props.disabled) {
    instance.actions.set(action, (payload) => {
      const next = payload === undefined || payload === null || payload === '' ? !props.value : String(payload) === 'true';
      props.onChange?.(instance.event({ value: next }));
      props.onValueChange?.(next);
    });
  }
  env.out.push(`<input type="checkbox"${/ role="/.test(view.attributes) ? '' : ' role="switch"'}${view.attributes}${props.disabled ? ' disabled' : ` data-action="${action}"`}${props.value ? ' checked' : ''}>`);
});

const SPOKES = Array.from({ length: 8 }, (_, index) => `<path d="M10 1.500v4.500" opacity="${(1 - index * 0.11).toFixed(2)}" transform="rotate(${-index * 45} 10 10)"/>`).join('');
const ActivityIndicator = host('ActivityIndicator', (instance, node, path, env) => {
  const { props } = node;
  const size = typeof props.size === 'number' ? props.size : props.size === 'large' ? 36 : 20;
  const hidden = props.animating === false && props.hidesWhenStopped !== false;
  const view = instance.begin(node, path, env, 'ActivityIndicator', { extraClass: 'rn-v rn-a', css: hidden ? 'visibility:hidden' : '' });
  env.out.push(`<div${view.attributes}${/ role="/.test(view.attributes) ? '' : ' role="progressbar"'}${props.animating === false ? ' data-still' : ''}><svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" stroke="${escapeHTML(props.color ?? '#999999')}" stroke-width="2" stroke-linecap="round">${SPOKES}</svg></div>`);
});

const Button = host('Button', (instance, node, path, env) => {
  const { props } = node;
  const attributes = instance.pressable(instance.idFor(path), props, props.accessibilityRole);
  const view = instance.begin(node, path, env, 'Button', { extraClass: 'rn-t rn-p rn-o', css: `padding:8px;text-align:center;font-size:18px;color:${props.disabled ? '#cdcdcd' : cssText(props.color ?? '#007aff')}`, detail: props.title });
  env.out.push(`<div${view.attributes}${attributes}>${escapeHTML(props.title ?? '')}</div>`);
});

const Modal = host('Modal', (instance, node, path, env) => {
  const { props } = node;
  if (props.visible === false) return;
  const animation = { slide: ' rn-slide', fade: ' rn-fade' }[props.animationType] ?? '';
  const view = instance.begin(node, path, env, 'Modal', { extraClass: `rn-modal${animation}`, css: `background:${props.transparent ? 'transparent' : instance.scheme === 'dark' ? '#000' : '#fff'}` });
  const out = [`<div${view.attributes} role="dialog" aria-modal="true">`];
  instance.renderNode(props.children, `${path}/h`, childEnv(env, view.entry, { out }));
  out.push('</div>');
  instance.portals.push(out.join(''));
});

const LinearGradient = box('LinearGradient', {
  css: ({ colors = [], locations, start = { x: 0.5, y: 0 }, end = { x: 0.5, y: 1 } }) => {
    const point = (value) => (Array.isArray(value) ? { x: value[0], y: value[1] } : value);
    const [a, b] = [point(start), point(end)];
    const angle = Math.round(90 + Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI);
    return `background-image:linear-gradient(${angle}deg,${colors.map((color, index) => cssText(color) + (locations ? ` ${locations[index] * 100}%` : '')).join(',')})`;
  },
});

const nothing = () => null;

/* ---------- SVG ---------- */

const SVG_TAGS = 'Svg Circle Ellipse G Line Path Polygon Polyline Rect Defs LinearGradient RadialGradient Stop ClipPath Mask Text TSpan Use Symbol'.split(' ');
const SVG_SAME_NAME = words('viewBox preserveAspectRatio gradientUnits gradientTransform clipPathUnits maskUnits pathLength textLength');
const SVG_IGNORED = words('children style ref onPress onPressIn onPressOut onLongPress testID rotation rotate origin originX originY scale translateX translateY accessibilityLabel accessibilityRole accessible disabled');

function svgHost(name) {
  const tag = name === 'G' || name === 'Svg' ? name.toLowerCase() : name[0].toLowerCase() + name.slice(1).replace(/^Span$/, 'span');
  const element = name === 'TSpan' ? 'tspan' : tag;
  return host(name, (instance, node, path, env) => {
    const { props } = node;
    const id = instance.idFor(path);
    const press = instance.pressable(id, props, null);
    const view = instance.begin(node, path, env, name, { extraClass: name === 'Svg' ? 'rn-img' : '', css: name === 'Svg' ? 'overflow:visible' : '' });
    let attributes = press;
    for (const [key, raw] of Object.entries(props)) {
      const value = resolveValue(raw);
      if (SVG_IGNORED.has(key) || value === undefined || value === null || typeof value === 'function') continue;
      if (!/^[A-Za-z][\w:-]*$/.test(key) || /^(on|href|xlinkHref)/i.test(key)) { if (/^(xlinkH|h)ref$/.test(key) && String(value).startsWith('#')) attributes += ` href="${escapeHTML(value)}"`; continue; }
      attributes += ` ${SVG_SAME_NAME.has(key) ? key : kebab(key)}="${escapeHTML(value)}"`;
    }
    const moves = [];
    const [ox, oy] = props.origin ? String(props.origin).split(/[\s,]+/) : [props.originX ?? 0, props.originY ?? 0];
    if (props.translateX || props.translateY) moves.push(`translate(${resolveValue(props.translateX) ?? 0} ${resolveValue(props.translateY) ?? 0})`);
    const rotation = resolveValue(props.rotation ?? props.rotate);
    if (rotation) moves.push(`rotate(${rotation} ${ox} ${oy})`);
    if (props.scale) moves.push(`scale(${resolveValue(props.scale)})`);
    if (moves.length && !props.transform) attributes += ` transform="${escapeHTML(moves.join(' '))}"`;
    if (name === 'Svg' && !props.fill) attributes += ' fill="#000"';
    const text = name === 'Text' || name === 'TSpan' ? [] : null;
    env.out.push(`<${element}${view.attributes}${attributes}>`);
    instance.renderNode(props.children, `${path}/h`, childEnv(env, view.entry, { text, svg: true }));
    env.out.push(`</${element}>`);
    if (text) { view.entry.detail = text.join('').trim(); env.text?.push(...text); }
  });
}

/* ---------- Animated ---------- */

function mixColor(value) {
  const hex = String(value).match(/^#([\da-f]{3,8})$/i)?.[1];
  if (!hex) return String(value);
  const full = hex.length < 6 ? [...hex].map((c) => c + c).join('') : hex;
  const [r, g, b, a = 255] = full.match(/../g).map((part) => parseInt(part, 16));
  return `rgba(${r}, ${g}, ${b}, ${Math.round(a / 2.55) / 100})`;
}

function interpolateValue(input, { inputRange, outputRange, extrapolate = 'extend', extrapolateLeft = extrapolate, extrapolateRight = extrapolate, easing = (t) => t }) {
  let index = inputRange.findIndex((stop, position) => position > 0 && input <= stop) - 1;
  if (index < 0) index = input <= inputRange[0] ? 0 : inputRange.length - 2;
  const [from, to] = [inputRange[index], inputRange[index + 1]];
  let progress = to === from ? 1 : (input - from) / (to - from);
  if (progress < 0 && extrapolateLeft === 'clamp') progress = 0;
  if (progress > 1 && extrapolateRight === 'clamp') progress = 1;
  progress = easing(progress);
  const [a, b] = [outputRange[index], outputRange[index + 1]];
  if (typeof a === 'number') return a + (b - a) * progress;
  const target = mixColor(b).match(/-?[\d.]+/g) ?? [];
  let part = 0;
  return mixColor(a).replace(/-?[\d.]+/g, (number) => {
    const mixed = Number(number) + ((target[part++] ?? number) - number) * progress;
    return /^rgba/.test(mixColor(a)) && part < 4 ? Math.round(mixed) : mixed;
  });
}

const Easing = {
  linear: (t) => t, quad: (t) => t * t, cubic: (t) => t ** 3, sin: (t) => 1 - Math.cos((t * Math.PI) / 2), exp: (t) => 2 ** (10 * (t - 1)), circle: (t) => 1 - Math.sqrt(1 - t * t),
  poly: (n) => (t) => t ** n, back: (s = 1.70158) => (t) => t * t * ((s + 1) * t - s),
  in: (easing) => easing, out: (easing) => (t) => 1 - easing(1 - t),
  inOut: (easing) => (t) => (t < 0.5 ? easing(t * 2) / 2 : 1 - easing((1 - t) * 2) / 2),
  bezier: (x1, y1, x2, y2) => (x) => {
    const curve = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
    let [low, high] = [0, 1];
    for (let step = 0; step < 24; step++) { const middle = (low + high) / 2; if (curve(x1, x2, middle) < x) low = middle; else high = middle; }
    return curve(y1, y2, low);
  },
};
Easing.ease = Easing.bezier(0.42, 0, 1, 1);

function createAnimated(instance, sandbox) {
  class Value {
    constructor(value) { Object.assign(this, { $animated: true, value, listeners: new Map(), animation: null }); }
    __get() { return this.value; }
    __set(value) {
      this.value = value;
      for (const listener of this.listeners.values()) instance.run(listener, { value });
      instance.schedule();
    }
    setValue(value) { this.stopAnimation(); this.__set(value); }
    addListener(listener) { const id = String(this.listeners.size + Math.random()); this.listeners.set(id, listener); return id; }
    removeListener(id) { this.listeners.delete(id); }
    removeAllListeners() { this.listeners.clear(); }
    stopAnimation(callback) { const { animation } = this; this.animation = null; animation?.stop(); callback?.(this.value); }
    interpolate(config) { return derived(() => interpolateValue(this.__get(), config)); }
  }
  const derived = (read) => ({ $animated: true, __get: read, interpolate: (config) => derived(() => interpolateValue(read(), config)) });
  const combine = (operate) => (a, b) => derived(() => operate(resolveValue(a), resolveValue(b)));

  /** `step(elapsed)` returns the next value, or null once settled. Without a mounted phone, animations jump to the end. */
  const drive = (value, target, delay, createStep) => {
    let frame;
    let running = false;
    let done;
    const finish = (finished) => {
      if (!running) return;
      running = false;
      sandbox.cancelAnimationFrame(frame);
      if (value.animation === controls) value.animation = null;
      done?.({ finished });
    };
    const controls = {
      start(callback) {
        value.stopAnimation();
        value.animation = controls;
        done = callback;
        running = true;
        if (!instance.container) { value.__set(resolveValue(target)); finish(true); return; }
        const started = now() + delay;
        const step = createStep(value.value, resolveValue(target));
        const tick = () => {
          if (!running) return;
          const elapsed = now() - started;
          const next = elapsed < 0 ? value.value : step(elapsed);
          if (next === null) { value.__set(resolveValue(target)); finish(true); return; }
          if (next !== value.value) value.__set(next);
          frame = sandbox.requestAnimationFrame(tick);
        };
        tick();
      },
      stop: () => finish(false),
      reset: () => finish(false),
    };
    return controls;
  };
  const timing = (value, { toValue, duration = 500, easing = Easing.inOut(Easing.ease), delay = 0 }) =>
    drive(value, toValue, delay, (from, to) => (elapsed) => (elapsed >= duration ? null : from + (to - from) * easing(elapsed / duration)));
  const spring = (value, config) => {
    const { toValue, delay = 0, mass = 1, velocity = 0 } = config;
    const [stiffness, damping] = config.stiffness ? [config.stiffness, config.damping ?? 10]
      : [((config.tension ?? config.speed ?? 40) - 30) * 3.62 + 194, ((config.friction ?? 7) - 8) * 3 + 25];
    return drive(value, toValue, delay, (from, to) => {
      let [position, speed, last] = [from, velocity, 0];
      return (elapsed) => {
        for (; last < elapsed; last += 1) {
          speed += ((-stiffness * (position - to) - damping * speed) / mass) / 1000;
          position += speed / 1000;
        }
        const scale = Math.abs(to - from) || 1;
        return Math.abs(speed) < scale * 0.01 && Math.abs(position - to) < scale * 0.001 ? null : position;
      };
    });
  };
  const parallel = (animations) => ({
    start(callback) {
      let left = animations.length;
      let finished = true;
      if (!left) callback?.({ finished });
      for (const animation of animations) animation.start((result) => { finished &&= result.finished; if (--left === 0) callback?.({ finished }); });
    },
    stop() { for (const animation of animations) animation.stop(); },
    reset() { for (const animation of animations) animation.reset(); },
  });
  const sequence = (animations) => {
    let active;
    return {
      start(callback) {
        const next = (index) => {
          active = animations[index];
          if (!active) callback?.({ finished: true });
          else active.start((result) => (result.finished ? next(index + 1) : callback?.(result)));
        };
        next(0);
      },
      stop() { active?.stop(); },
      reset() { active?.reset(); },
    };
  };
  const delay = (duration) => timing(new Value(0), { toValue: 1, duration });
  const loop = (animation, { iterations = -1, resetBeforeIteration = true } = {}) => {
    let stopped = false;
    return {
      start(callback) {
        stopped = false;
        let count = 0;
        const values = animation.values;
        const run = () => {
          if (stopped || count === iterations || (!instance.container && count > 0)) { callback?.({ finished: !stopped }); return; }
          count++;
          if (resetBeforeIteration) values?.forEach(([value, initial]) => { value.value = initial; });
          animation.start((result) => { if (result.finished) sandbox.requestAnimationFrame(run); else callback?.(result); });
        };
        run();
      },
      stop() { stopped = true; animation.stop(); },
      reset() { stopped = true; animation.reset(); },
    };
  };
  /** Remembers each value's starting point so a loop can rewind it. */
  const remembered = (create) => (value, config) => Object.assign(create(value, config), { values: [[value, value.value]] });
  const grouped = (create) => (animations) => {
    const starts = new Map();
    for (const [value, initial] of animations.flatMap((animation) => animation.values ?? [])) if (!starts.has(value)) starts.set(value, initial);
    return Object.assign(create(animations), { values: [...starts] });
  };
  const group = { parallel: grouped(parallel), sequence: grouped(sequence) };
  return {
    Value, View, Text, Image, ScrollView, FlatList, createAnimatedComponent: (component) => component,
    timing: remembered(timing), spring: remembered(spring), ...group, delay, loop,
    stagger: (gap, animations) => group.parallel(animations.map((animation, index) => group.sequence([delay(gap * index), animation]))),
    add: combine((a, b) => a + b), subtract: combine((a, b) => a - b), multiply: combine((a, b) => a * b), divide: combine((a, b) => a / b), modulo: combine((a, b) => ((a % b) + b) % b),
    event: ([mapping], options) => (event) => {
      const apply = (target, source) => { for (const [key, value] of Object.entries(target ?? {})) if (value?.$animated) value.setValue(source?.[key]); else apply(value, source?.[key]); };
      apply(mapping, event);
      options?.listener?.(event);
    },
  };
}

/* ---------- Modules ---------- */

const View = box('View');
const TouchableOpacity = touchable('TouchableOpacity', 'rn-o', ({ activeOpacity }) => (activeOpacity === undefined ? '' : `--active:${Number(activeOpacity)}`));
const StyleSheet = {
  create: (styles) => styles, flatten, compose: (a, b) => [a, b], hairlineWidth: 0.5,
  absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
};
StyleSheet.absoluteFillObject = StyleSheet.absoluteFill;

/** Globals and modules bound to one running app, so stopping the app stops its timers and subscriptions. */
function createEnvironment(instance) {
  const timer = (start, stop, repeat) => (callback, delay, ...args) => {
    const cancel = () => stop(id);
    const id = start(() => { if (!repeat) instance.timers.delete(cancel); instance.run(callback, ...args); }, delay);
    instance.timers.add(cancel);
    return { cancel, valueOf: () => Number(id) };
  };
  const clear = (handle) => { if (handle?.cancel) { handle.cancel(); instance.timers.delete(handle.cancel); } };
  const frame = timer((callback) => (root.requestAnimationFrame ? root.requestAnimationFrame(() => callback()) : setTimeout(callback, 16)),
    (id) => (root.cancelAnimationFrame ? root.cancelAnimationFrame(id) : clearTimeout(id)), false);
  const logger = (level) => (...values) => instance.log(level, ...values);
  const position = ({ location } = instance.sensors) => ({ coords: { latitude: location.lat, longitude: location.lon, altitude: 0, accuracy: 5, heading: 0, speed: 0 }, timestamp: Date.now() });

  const sandbox = {
    console: { log: logger('log'), info: logger('log'), debug: logger('log'), warn: logger('warn'), error: logger('error') },
    fetch: (input, options) => sandboxFetch(instance, input, options),
    setTimeout: timer(setTimeout, clearTimeout, false), clearTimeout: clear,
    setInterval: timer(setInterval, clearInterval, true), clearInterval: clear,
    requestAnimationFrame: (callback) => frame(() => callback(now())), cancelAnimationFrame: clear,
    setImmediate: (callback, ...args) => sandbox.setTimeout(callback, 0, ...args), clearImmediate: clear,
    queueMicrotask: (callback) => queueMicrotask(() => instance.run(callback)),
    alert: (message) => Alert.alert('', String(message)),
    navigator: { product: 'ReactNative', geolocation: { getCurrentPosition: (success) => sandbox.setTimeout(success, 0, position()) } },
    __DEV__: true, useSensors,
  };
  sandbox.globalThis = sandbox.global = Object.assign(Object.create(null), sandbox);

  const listen = (set, listener) => { set.add(listener); return { remove: () => set.delete(listener) }; };
  const sensorListener = (select, listener) => listen(instance.sensorListeners, (next, previous) => {
    const value = select(next);
    if (JSON.stringify(value) !== JSON.stringify(select(previous))) listener(value);
  });
  const Alert = {
    alert(title, message = '', buttons) {
      instance.alerts.push({ title: String(title ?? ''), message: String(message ?? ''), buttons: buttons?.length ? buttons : [{ text: 'OK' }] });
      instance.schedule();
    },
  };
  const insets = () => {
    const style = instance.container && root.getComputedStyle?.(instance.container);
    const read = (name, fallback) => { const value = parseFloat(style?.getPropertyValue(name)); return Number.isFinite(value) ? value : fallback; };
    return { top: read('--safe-top', 62), bottom: read('--safe-bottom', 34), left: 0, right: 0 };
  };
  const dimensions = () => ({ ...instance.size, scale: 3, fontScale: 1 });
  const Animated = createAnimated(instance, sandbox);
  const quiet = async () => {};

  const reactNative = {
    View, Text, Image, ImageBackground, SafeAreaView, ScrollView, FlatList, VirtualizedList: FlatList, SectionList, TextInput, Switch, ActivityIndicator, Button, Modal,
    TouchableOpacity, Pressable: touchable('Pressable', ''), TouchableWithoutFeedback: touchable('TouchableWithoutFeedback', ''),
    TouchableHighlight: touchable('TouchableHighlight', 'rn-u', ({ underlayColor }) => (underlayColor ? `--underlay:${cssText(underlayColor)}` : '')),
    KeyboardAvoidingView: box('KeyboardAvoidingView'), StatusBar: Object.assign(() => null, { displayName: 'StatusBar', setBarStyle() {}, setHidden() {} }), RefreshControl: nothing,
    StyleSheet, Alert, Animated, Easing, useSensors,
    Platform: { OS: 'ios', Version: '18.0', isPad: false, isTV: false, isTesting: false, constants: {}, select: (options) => options.ios ?? options.native ?? options.default },
    Dimensions: { get: dimensions, addEventListener: () => ({ remove() {} }) }, useWindowDimensions: () => { useInstance(); return dimensions(); },
    PixelRatio: { get: () => 3, getFontScale: () => 1, roundToNearestPixel: (value) => Math.round(value * 3) / 3 },
    Appearance: { getColorScheme: () => instance.scheme, addChangeListener: () => ({ remove() {} }) }, useColorScheme: () => useInstance().scheme,
    PlatformColor: (...names) => { const pair = PLATFORM_COLORS[names.find((name) => PLATFORM_COLORS[name])]; return pair ? pair[instance.scheme === 'dark' ? 1 : 0] : '#000'; },
    DynamicColorIOS: ({ light, dark }) => (instance.scheme === 'dark' ? dark : light),
    Linking: {
      openURL: async (url) => { instance.log('log', `Open ${url}`); return true; }, canOpenURL: async () => true,
      getInitialURL: async () => instance.sensors.lastDeepLink?.url ?? null, addEventListener: (type, listener) => listen(instance.linkListeners, listener),
    },
    Keyboard: { dismiss: () => root.document?.activeElement?.blur?.(), addListener: () => ({ remove() {} }) },
    Vibration: { vibrate() {}, cancel() {} }, LayoutAnimation: { configureNext() {}, easeInEaseOut() {}, spring() {}, Presets: {}, Types: {}, Properties: {} },
    AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) }, InteractionManager: { runAfterInteractions: (callback) => { sandbox.setTimeout(callback, 0); return { cancel() {} }; } },
    LogBox: { ignoreLogs() {}, ignoreAllLogs() {} }, UIManager: {}, I18nManager: { isRTL: false },
    AppRegistry: { registerComponent: (name, provider) => { instance.registered = provider(); return name; } },
  };

  const accelerometer = {
    addListener: (listener) => { sandbox.setTimeout(listener, 0, instance.sensors.accelerometer); return sensorListener((sensors) => sensors.accelerometer, listener); },
    setUpdateInterval() {}, isAvailableAsync: async () => true, removeAllListeners: () => instance.sensorListeners.clear(), requestPermissionsAsync: async () => ({ status: 'granted', granted: true }),
  };
  const granted = async () => ({ status: 'granted', granted: true, canAskAgain: true });
  const batteryState = ({ battery } = instance.sensors) => (battery.charging ? (battery.level >= 1 ? 3 : 2) : 1);
  const storageKey = (key) => `ios-canvas-rn:${instance.id}:${key}`;
  const storage = root.localStorage;
  const AsyncStorage = {
    getItem: async (key) => storage?.getItem(storageKey(key)) ?? null,
    setItem: async (key, value) => { storage?.setItem(storageKey(key), value); },
    removeItem: async (key) => { storage?.removeItem(storageKey(key)); },
    getAllKeys: async () => Object.keys(storage ?? {}).filter((key) => key.startsWith(storageKey(''))).map((key) => key.slice(storageKey('').length)),
    clear: async () => { for (const key of await AsyncStorage.getAllKeys()) await AsyncStorage.removeItem(key); },
  };
  const svg = Object.fromEntries(SVG_TAGS.map((name) => [name, svgHost(name)]));
  const canvas = { useSensors, sensors: () => instance.sensors };

  return {
    sandbox,
    modules: {
      react: { ...React, default: React },
      'react-native': reactNative,
      'ios-canvas': canvas, '@ios-canvas/sensors': canvas,
      'react-native-safe-area-context': {
        SafeAreaView, SafeAreaProvider: Fragment, SafeAreaInsetsContext: createContext(null), useSafeAreaInsets: () => { useInstance(); return insets(); }, useSafeAreaFrame: () => ({ x: 0, y: 0, ...dimensions() }),
      },
      'react-native-svg': { ...svg, default: svg.Svg },
      'expo-linear-gradient': { LinearGradient },
      'expo-status-bar': { StatusBar: nothing },
      expo: { registerRootComponent: (component) => { instance.registered = component; } },
      'expo-sensors': { Accelerometer: accelerometer, DeviceMotion: undefined },
      'expo-location': {
        Accuracy: { Lowest: 1, Low: 2, Balanced: 3, High: 4, Highest: 5, BestForNavigation: 6 }, requestForegroundPermissionsAsync: granted, getForegroundPermissionsAsync: granted, hasServicesEnabledAsync: async () => true,
        getCurrentPositionAsync: async () => position(), getLastKnownPositionAsync: async () => position(),
        watchPositionAsync: async (options, listener) => { listener(position()); return sensorListener((sensors) => sensors.location, () => listener(position())); },
        reverseGeocodeAsync: async () => [{ city: instance.sensors.location.city, name: instance.sensors.location.city }],
      },
      'expo-battery': {
        BatteryState: { UNKNOWN: 0, UNPLUGGED: 1, CHARGING: 2, FULL: 3 }, getBatteryLevelAsync: async () => instance.sensors.battery.level, getBatteryStateAsync: async () => batteryState(),
        addBatteryLevelListener: (listener) => sensorListener((sensors) => sensors.battery.level, (batteryLevel) => listener({ batteryLevel })),
        addBatteryStateListener: (listener) => sensorListener(batteryState, (state) => listener({ batteryState: state })),
        useBatteryLevel: () => useInstance().sensors.battery.level, useBatteryState: () => batteryState(useInstance().sensors),
      },
      'expo-haptics': {
        impactAsync: quiet, notificationAsync: quiet, selectionAsync: quiet,
        ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy', Soft: 'soft', Rigid: 'rigid' }, NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
      },
      '@react-native-async-storage/async-storage': { default: AsyncStorage, ...AsyncStorage },
    },
  };
}

/** /api/db/* reaches the in-browser database. Other same-origin paths are refused so an app can't drive the IDE's own API. */
async function sandboxFetch(instance, input, options = {}) {
  const origin = root.location?.origin && root.location.origin !== 'null' ? root.location.origin : 'http://localhost';
  const request = typeof input === 'string' ? { url: input } : { url: input.url ?? String(input), method: input.method };
  const url = new URL(request.url, `${origin}/`);
  const method = (options.method ?? request.method ?? 'GET').toUpperCase();
  const local = url.origin === origin || /^(localhost|127\.0\.0\.1)$/.test(url.hostname);
  const reply = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (local && url.pathname.startsWith('/api/db/')) {
    const backend = root.IosCanvasLocalBackend;
    if (!backend) throw new TypeError('The local database isn’t available. Load sqlite-runtime.js before rn-runtime.js.');
    let { body } = options;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { return reply({ ok: false, error: 'The request body isn’t valid JSON.' }, 400); } }
    await backend.init?.();
    const result = await backend.handleFetch(method, url.pathname + url.search, body);
    if (result instanceof Response) return result;
    return reply(result, result?.status ?? (result?.ok === false ? 400 : 200));
  }
  if (local) return reply({ ok: false, error: `${url.pathname} isn’t available to sideloaded apps. Use /api/db/.` }, 403);
  if (instance.sensors.network.mode === 'offline') throw new TypeError('Network request failed');
  if (!/^https?:$/.test(url.protocol)) throw new TypeError(`${url.protocol} requests aren’t supported.`);
  return root.fetch(url.href, { ...options, credentials: 'omit' });
}

/* ---------- Loader ---------- */

const HIDDEN_GLOBALS = 'window self document parent top frames opener location history localStorage sessionStorage indexedDB caches cookieStore XMLHttpRequest WebSocket EventSource Worker SharedWorker Function IosCanvasRN IosCanvasWebMCP IosCanvasLocalBackend __iosCanvasMCP'.split(' ');
const SOURCE_FILE = /\.[mc]?[jt]sx?$/;
const EXTENSIONS = ['', '.tsx', '.ts', '.jsx', '.js', '.json', '/index.tsx', '/index.ts', '/index.jsx', '/index.js'];
const ENTRY_NAMES = ['App.tsx', 'App.jsx', 'App.ts', 'App.js', 'index.tsx', 'index.jsx', 'index.ts', 'index.js', 'app/index.tsx', 'src/App.tsx'];

function normalizeFiles(source) {
  if (typeof source === 'string') return [{ name: 'App.tsx', content: source }];
  if (Array.isArray(source)) return source.map(({ name, content }) => ({ name: String(name).replace(/^\.?\//, ''), content: String(content ?? '') }));
  return Object.entries(source ?? {}).map(([name, content]) => ({ name: name.replace(/^\.?\//, ''), content: String(content) }));
}

function findEntry(files, wanted) {
  const byName = (name) => files.find((file) => file.name === name) ?? files.find((file) => file.name.endsWith(`/${name}`));
  const entry = (wanted && byName(wanted.replace(/^\.?\//, ''))) || ENTRY_NAMES.map(byName).find(Boolean)
    || files.find((file) => SOURCE_FILE.test(file.name) && /\bexport\s+default\b|registerComponent/.test(file.content));
  if (!entry) throw new CompileError('No entry file. Add App.tsx with a default export.');
  return entry.name;
}

function resolvePath(from, request) {
  const parts = from.split('/').slice(0, -1);
  for (const part of request.split('/')) {
    if (part === '..') parts.pop(); else if (part !== '.' && part) parts.push(part);
  }
  return parts.join('/');
}

const defaultOf = (module) => (module && typeof module === 'object' && 'default' in module ? module.default : module);

function makeEnum(define) {
  const result = {};
  let next = 0;
  for (const [name, read] of define(result)) {
    const value = read ? read() : next;
    result[name] = value;
    if (typeof value === 'number') { result[value] = name; next = value + 1; }
  }
  return result;
}

/** Evaluates the entry file and everything it imports, and returns the root component. */
function loadApp(instance, files, entry) {
  const { sandbox, modules } = createEnvironment(instance);
  const loaded = new Map();
  const load = (name) => {
    if (loaded.has(name)) return loaded.get(name).exports;
    const module = { exports: {} };
    loaded.set(name, module);
    const { content } = files.find((file) => file.name === name);
    if (name.endsWith('.json')) return (module.exports = JSON.parse(content));
    const requireModule = (request) => {
      if (!request.startsWith('.')) {
        if (modules[request]) return modules[request];
        throw new Error(`“${request}” isn’t available. Supported modules: ${Object.keys(modules).join(', ')}.`);
      }
      const base = resolvePath(name, request);
      const target = EXTENSIONS.map((extension) => base + extension).find((candidate) => files.some((file) => file.name === candidate));
      if (target) return load(target);
      if (/\.(png|jpe?g|gif|webp|svg)$/i.test(request)) return { uri: '' };
      throw new Error(`Can’t find “${request}”, imported by ${name}.`);
    };
    const scope = {
      ...sandbox, ...Object.fromEntries(HIDDEN_GLOBALS.map((hidden) => [hidden, undefined])), React, require: requireModule, module, exports: module.exports,
      __h: (type, props, ...children) => element(name, type, props, ...children), __Fragment: Fragment, __require: requireModule, __default: defaultOf, __enum: makeEnum,
      __import: async (request) => requireModule(request),
      __export: (getters) => { for (const [key, get] of Object.entries(getters)) Object.defineProperty(module.exports, key, { get, enumerable: true, configurable: true }); },
      __reexport: (source) => { for (const key of Object.keys(source)) if (key !== 'default') Object.defineProperty(module.exports, key, { get: () => source[key], enumerable: true, configurable: true }); },
    };
    const code = compile(content, name);
    const url = `ios-canvas-rn/${encodeURIComponent(instance.id)}/${name.replace(/[\s:()]/g, '_')}`;
    let evaluate;
    try {
      evaluate = new Function(...Object.keys(scope), `${code}\n//# sourceURL=${url}`);
    } catch (error) {
      throw new CompileError(error.message, name);
    }
    evaluate(...Object.values(scope));
    return module.exports;
  };
  const app = defaultOf(load(entry));
  const App = typeof app === 'function' || app?.$memo || app?.$forwardRef ? app : instance.registered;
  if (!App) throw new CompileError(`${entry} needs a default export that is a component.`, entry);
  return App;
}

/* ---------- window.IosCanvasRN ---------- */

const instances = new Map();
const pendingUpdates = new Map();

function requireInstance(id) {
  const instance = instances.get(id);
  if (!instance) throw new Error(`No React Native app is running as “${id}”.`);
  return instance;
}

/** Starts an app, or restarts it with new source. Source that doesn't compile leaves a running app untouched. */
function start(id, source, options, container, state) {
  const files = normalizeFiles(source);
  const key = JSON.stringify([files, options.entry]);
  let instance = instances.get(id);
  if (!instance) {
    instance = new Instance(id, options);
    for (const listener of pendingUpdates.get(id) ?? []) instance.listeners.add(listener);
    instances.set(id, instance);
  } else {
    instance.options = { ...instance.options, ...options };
    if (options.sensors) instance.sensors = mergeSensors(instance.sensors, options.sensors);
  }
  if (state !== undefined) instance.state = state;
  if (container) instance.attach(container);

  if (instance.source === key && instance.App) {
    instance.dirty = true;
    instance.flush();
    return instance.result();
  }
  try {
    const entry = findEntry(files, options.entry);
    for (const file of files) if (SOURCE_FILE.test(file.name) && !file.name.endsWith('.d.ts')) compile(file.content, file.name);
    instance.unmountComponents();
    instance.reset();
    instance.registered = null;
    instance.source = key;
    instance.entry = entry;
    instance.App = loadApp(instance, files, entry);
    instance.options.onError?.(null);
  } catch (error) {
    const stillRunning = Boolean(instance.App) && instance.source !== key;
    if (!stillRunning) { instance.App = null; instance.crashed = error; instance.timers.forEach((cancel) => cancel()); }
    const diagnostic = instance.diagnose(error);
    instance.log('error', diagnostic.file ? `${diagnostic.file}:${diagnostic.line ?? 1} ${diagnostic.message}` : diagnostic.message);
    instance.options.onError?.(diagnostic);
    if (stillRunning) return { ...instance.result(), diagnostics: [diagnostic] };
    instance.diagnostics = [diagnostic];
    instance.showError(diagnostic);
    instance.options.onHierarchy?.([]);
    return instance.result();
  }
  instance.flush();
  return instance.result();
}

function parseSideloadFile(filename, text) {
  const base = filename.split('/').at(-1);
  const name = base.replace(/\.[^.]+$/, '');
  const failure = (message, file = base, line, column) => ({ name, files: [], entry: null, diagnostics: [{ file, line, column, message, severity: 'error' }] });
  let bundle = { name, files: [{ name: base, content: text }], entry: base };
  if (/\.json$/i.test(base)) {
    let data;
    try { data = JSON.parse(text); } catch (error) { return failure(`This isn’t valid JSON. ${error.message}`); }
    if (!data?.files || typeof data.files !== 'object') return failure('This JSON file isn’t an app bundle. It needs “files” with each file’s name and content.');
    bundle = { name: data.name ?? name, files: normalizeFiles(data.files), entry: data.entry };
  } else if (!SOURCE_FILE.test(base)) return failure('Choose a .tsx, .jsx, .ts or .js file, or a .json bundle.');
  const diagnostics = [];
  for (const file of bundle.files) {
    if (!SOURCE_FILE.test(file.name) || file.name.endsWith('.d.ts')) continue;
    try { compile(file.content, file.name); } catch (error) {
      if (!(error instanceof CompileError)) throw error;
      diagnostics.push({ file: error.file, line: error.line, column: error.column, message: error.message, severity: 'error' });
    }
  }
  try { bundle.entry = findEntry(bundle.files, bundle.entry); } catch (error) { return { ...bundle, entry: null, diagnostics: [...diagnostics, { message: error.message, severity: 'error' }] }; }
  return { ...bundle, diagnostics };
}

root.IosCanvasRN = {
  mountInstance(container, instanceId, source, options = {}) {
    if (!container) throw new Error('mountInstance needs a container element.');
    return start(instanceId, source, options, container);
  },
  compileAndRender: (files, state, sensors, instanceId = 'default') => start(instanceId, files, sensors ? { sensors } : {}, null, state ?? undefined),
  dispatchAction(instanceId, actionId, payload) {
    const instance = requireInstance(instanceId);
    instance.dispatch(actionId, payload);
    return instance.result();
  },
  updateSensors(instanceId, sensors) {
    const instance = requireInstance(instanceId);
    instance.updateSensors(sensors);
    return instance.sensors;
  },
  getSensors: (instanceId) => requireInstance(instanceId).sensors,
  unmountInstance(instanceId) {
    const instance = instances.get(instanceId);
    if (!instance) return false;
    instance.destroy();
    instance.detach();
    instances.delete(instanceId);
    return true;
  },
  onUpdate(instanceId, listener) {
    const waiting = pendingUpdates.get(instanceId) ?? new Set();
    pendingUpdates.set(instanceId, waiting.add(listener));
    instances.get(instanceId)?.listeners.add(listener);
    return () => { waiting.delete(listener); instances.get(instanceId)?.listeners.delete(listener); };
  },
  /** Returns false when nothing is mounted yet, because the fleet UI sets modes before an app loads. */
  setInteractive(instanceId, interactive) {
    const instance = instances.get(instanceId);
    if (instance) instance.interactive = Boolean(interactive);
    return Boolean(instance);
  },
  setColorScheme(instanceId, scheme) {
    const instance = requireInstance(instanceId);
    instance.colorScheme = scheme;
    instance.dirty = true;
    instance.flush();
  },
  has: (instanceId) => instances.has(instanceId),
  getResult: (instanceId) => requireInstance(instanceId).result(),
  parseSideloadFile,
  compile,
};

})(typeof window === 'undefined' ? globalThis : window);

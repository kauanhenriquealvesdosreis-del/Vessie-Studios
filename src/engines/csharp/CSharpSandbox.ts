/* Interpretador de um subconjunto real de C# executado no navegador.
   Suporta: declarações (var/int/double/string/bool), atribuições, Console.WriteLine/Write,
   aritmética e comparações, if/else, for, while, interpolação $"...", Math.*,
   new Random().Next(...) e chamadas ImGui.* (GUI imediata capturada como widgets). */

import type { GuiState, GuiWidget } from './ImmediateGui';

type Tok =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string; interp: boolean }
  | { t: 'id'; v: string }
  | { t: 'sym'; v: string };

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
    if (c === '$' && src[i + 1] === '"') {
      i += 2; let raw = '';
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '{') { const end = src.indexOf('}', i); raw += src.slice(i, end + 1); i = end + 1; }
        else { raw += src[i]; i++; }
      }
      i++;
      toks.push({ t: 'str', v: raw, interp: true });
      continue;
    }
    if (c === '"') {
      i++; let s = '';
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\') { const n = src[i + 1]; s += n === 'n' ? '\n' : n === 't' ? '\t' : n; i += 2; }
        else { s += src[i]; i++; }
      }
      i++;
      toks.push({ t: 'str', v: s, interp: false });
      continue;
    }
    if (/[0-9]/.test(c)) {
      let s = '';
      while (i < src.length && /[0-9.]/.test(src[i])) { s += src[i]; i++; }
      toks.push({ t: 'num', v: parseFloat(s) });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let s = '';
      while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) { s += src[i]; i++; }
      toks.push({ t: 'id', v: s });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=', '++', '--'].includes(two)) { toks.push({ t: 'sym', v: two }); i += 2; continue; }
    toks.push({ t: 'sym', v: c }); i++;
  }
  return toks;
}

type Node =
  | { k: 'num'; v: number } | { k: 'str'; v: string; interp: boolean } | { k: 'bool'; v: boolean }
  | { k: 'var'; name: string } | { k: 'ref'; inner: Node }
  | { k: 'bin'; op: string; l: Node; r: Node } | { k: 'un'; op: string; e: Node }
  | { k: 'call'; obj: string; args: Node[] } | { k: 'newobj'; name: string; args: Node[] }
  | { k: 'member'; e: Node; prop: string }
  | { k: 'assign'; name: string; op: string; e: Node } | { k: 'post'; name: string; op: string };

type Stmt =
  | { k: 'block'; body: Stmt[] } | { k: 'expr'; e: Node } | { k: 'decl'; name: string; e?: Node }
  | { k: 'if'; cond: Node; then: Stmt; els?: Stmt }
  | { k: 'for'; init?: Stmt; cond?: Node; inc?: Node; body: Stmt }
  | { k: 'while'; cond: Node; body: Stmt } | { k: 'return'; e?: Node } | { k: 'empty' };

class ReturnSignal { constructor(public value: unknown) {} }

const TYPE_WORDS = new Set(['var', 'int', 'double', 'float', 'string', 'bool', 'long', 'decimal']);

class Parser {
  pos = 0;
  constructor(public toks: Tok[]) {}
  peek(off = 0): Tok | undefined { return this.toks[this.pos + off]; }
  next(): Tok | undefined { return this.toks[this.pos++]; }
  atSym(v: string) { const t = this.peek(); return !!t && t.t === 'sym' && t.v === v; }
  atId(v: string) { const t = this.peek(); return !!t && t.t === 'id' && t.v === v; }
  expectSym(v: string) { if (!this.atSym(v)) throw new Error(`Esperado "${v}" (perto de ${JSON.stringify(this.peek())})`); this.pos++; }

  parseProgram(): Stmt[] {
    // programa completo (class Program { static void Main() { ... } }): entra no corpo de Main
    const mainIdx = this.toks.findIndex(t => t.t === 'id' && t.v === 'Main');
    if (mainIdx >= 0) {
      let i = mainIdx;
      while (i < this.toks.length && !(this.toks[i].t === 'sym' && this.toks[i].v === '{')) i++;
      this.pos = i + 1;
      return this.parseBlockBody();
    }
    return this.parseBlockBody();
  }

  parseBlockBody(): Stmt[] {
    const body: Stmt[] = [];
    while (this.pos < this.toks.length && !this.atSym('}')) body.push(this.parseStatement());
    if (this.atSym('}')) this.pos++;
    return body;
  }

  parseStatement(): Stmt {
    const t = this.peek();
    if (!t) return { k: 'empty' };
    if (t.t === 'sym' && t.v === '{') { this.pos++; return { k: 'block', body: this.parseBlockBody() }; }
    if (t.t === 'sym' && t.v === ';') { this.pos++; return { k: 'empty' }; }
    if (t.t === 'id') {
      if (t.v === 'using') { while (this.pos < this.toks.length && !this.atSym(';')) this.pos++; this.expectSym(';'); return { k: 'empty' }; }
      if (t.v === 'if') {
        this.pos++; this.expectSym('('); const cond = this.parseExpr(); this.expectSym(')');
        const then = this.parseStatement();
        let els: Stmt | undefined;
        if (this.atId('else')) { this.pos++; els = this.parseStatement(); }
        return { k: 'if', cond, then, els };
      }
      if (t.v === 'while') {
        this.pos++; this.expectSym('('); const cond = this.parseExpr(); this.expectSym(')');
        return { k: 'while', cond, body: this.parseStatement() };
      }
      if (t.v === 'for') {
        this.pos++; this.expectSym('(');
        let init: Stmt | undefined;
        if (!this.atSym(';')) init = this.parseSimpleStatement();
        this.expectSym(';');
        const cond = this.atSym(';') ? undefined : this.parseExpr();
        this.expectSym(';');
        const inc = this.atSym(')') ? undefined : this.parseExpr();
        this.expectSym(')');
        return { k: 'for', init, cond, inc, body: this.parseStatement() };
      }
      if (t.v === 'return') {
        this.pos++;
        const e = this.atSym(';') ? undefined : this.parseExpr();
        this.expectSym(';');
        return { k: 'return', e };
      }
      if (TYPE_WORDS.has(t.v) && this.peek(1)?.t === 'id') {
        this.pos++;
        const name = (this.next() as { t: 'id'; v: string }).v;
        let e: Node | undefined;
        if (this.atSym('=')) { this.pos++; e = this.parseExpr(); }
        this.expectSym(';');
        return { k: 'decl', name, e };
      }
    }
    const st = this.parseSimpleStatement();
    this.expectSym(';');
    return st;
  }

  parseSimpleStatement(): Stmt {
    const t = this.peek();
    if (t?.t === 'id' && TYPE_WORDS.has(t.v) && this.peek(1)?.t === 'id') {
      this.pos++;
      const name = (this.next() as { t: 'id'; v: string }).v;
      let e: Node | undefined;
      if (this.atSym('=')) { this.pos++; e = this.parseExpr(); }
      return { k: 'decl', name, e };
    }
    return { k: 'expr', e: this.parseExpr() };
  }

  parseExpr(): Node { return this.parseAssign(); }

  parseAssign(): Node {
    const left = this.parseOr();
    const t = this.peek();
    if (left.k === 'var' && t?.t === 'sym' && ['=', '+=', '-=', '*=', '/='].includes(t.v)) {
      this.pos++;
      return { k: 'assign', name: left.name, op: t.v, e: this.parseAssign() };
    }
    return left;
  }

  parseOr(): Node { let l = this.parseAnd(); while (this.atSym('||')) { this.pos++; l = { k: 'bin', op: '||', l, r: this.parseAnd() }; } return l; }
  parseAnd(): Node { let l = this.parseEq(); while (this.atSym('&&')) { this.pos++; l = { k: 'bin', op: '&&', l, r: this.parseEq() }; } return l; }
  parseEq(): Node { let l = this.parseRel(); while (this.atSym('==') || this.atSym('!=')) { const op = (this.next() as any).v; l = { k: 'bin', op, l, r: this.parseRel() }; } return l; }
  parseRel(): Node { let l = this.parseAdd(); while (this.atSym('<') || this.atSym('>') || this.atSym('<=') || this.atSym('>=')) { const op = (this.next() as any).v; l = { k: 'bin', op, l, r: this.parseAdd() }; } return l; }
  parseAdd(): Node { let l = this.parseMul(); while (this.atSym('+') || this.atSym('-')) { const op = (this.next() as any).v; l = { k: 'bin', op, l, r: this.parseMul() }; } return l; }
  parseMul(): Node { let l = this.parseUnary(); while (this.atSym('*') || this.atSym('/') || this.atSym('%')) { const op = (this.next() as any).v; l = { k: 'bin', op, l, r: this.parseUnary() }; } return l; }

  parseUnary(): Node {
    if (this.atSym('-')) { this.pos++; return { k: 'un', op: '-', e: this.parseUnary() }; }
    if (this.atSym('!')) { this.pos++; return { k: 'un', op: '!', e: this.parseUnary() }; }
    if (this.atId('ref')) { this.pos++; return { k: 'ref', inner: this.parseUnary() }; }
    return this.parsePostfix();
  }

  parsePostfix(): Node {
    let node = this.parsePrimary();
    for (;;) {
      if (this.atSym('++') || this.atSym('--')) {
        const op = (this.next() as any).v;
        if (node.k !== 'var') throw new Error('++/-- só em variáveis');
        node = { k: 'post', name: node.name, op };
        continue;
      }
      if (this.atSym('.')) {
        this.pos++;
        const prop = this.next();
        if (prop?.t !== 'id') throw new Error('Esperado membro após "."');
        if (this.atSym('(')) {
          this.pos++;
          const args = this.parseArgs();
          const obj = node.k === 'var' ? node.name : '';
          node = { k: 'call', obj: obj ? `${obj}.${prop.v}` : prop.v, args };
        } else {
          node = { k: 'member', e: node, prop: prop.v };
        }
        continue;
      }
      break;
    }
    return node;
  }

  parseArgs(): Node[] {
    const args: Node[] = [];
    if (this.atSym(')')) { this.pos++; return args; }
    for (;;) {
      args.push(this.parseExpr());
      if (this.atSym(',')) { this.pos++; continue; }
      break;
    }
    this.expectSym(')');
    return args;
  }

  parsePrimary(): Node {
    const t = this.next();
    if (!t) throw new Error('Fim inesperado do código');
    if (t.t === 'num') return { k: 'num', v: t.v };
    if (t.t === 'str') return { k: 'str', v: t.v, interp: t.interp };
    if (t.t === 'sym' && t.v === '(') { const e = this.parseExpr(); this.expectSym(')'); return e; }
    if (t.t === 'id') {
      if (t.v === 'true') return { k: 'bool', v: true };
      if (t.v === 'false') return { k: 'bool', v: false };
      if (t.v === 'new') {
        const nameTok = this.next();
        const args = this.atSym('(') ? (this.pos++, this.parseArgs()) : [];
        return { k: 'newobj', name: nameTok?.t === 'id' ? nameTok.v : '', args };
      }
      return { k: 'var', name: t.v };
    }
    throw new Error(`Token inesperado: ${JSON.stringify(t)}`);
  }
}

function fmt(v: unknown): string {
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (v === null || v === undefined) return '';
  return String(v);
}

export interface CSharpResult { logs: string[]; widgets: GuiWidget[]; vars: Record<string, number> }

export function runCSharp(code: string, guiState?: GuiState, signal?: AbortSignal): CSharpResult {
  const logs: string[] = [];
  const widgets: GuiWidget[] = [];
  const env = new Map<string, unknown>();
  if (guiState) for (const [k, v] of Object.entries(guiState.vars)) env.set(k, v);
  let steps = 0;

  const evalNode = (n: Node): unknown => {
    if (signal?.aborted) throw new Error('Execução cancelada (shutdown)');
    if (++steps > 300_000) throw new Error('Limite de passos excedido (loop infinito?)');
    switch (n.k) {
      case 'num': return n.v;
      case 'bool': return n.v;
      case 'str': {
        if (!n.interp) return n.v;
        return n.v.replace(/\{([^{}]+)\}/g, (_, expr: string) => {
          const inner = new Parser(tokenize(expr)).parseExpr();
          return fmt(evalNode(inner));
        });
      }
      case 'var': {
        if (!env.has(n.name)) throw new Error(`Variável não declarada: ${n.name}`);
        return env.get(n.name);
      }
      case 'ref': return evalNode(n.inner);
      case 'member': {
        const target = evalNode(n.e);
        if (n.prop === 'Length' && typeof target === 'string') return target.length;
        throw new Error(`Membro não suportado: .${n.prop}`);
      }
      case 'un': {
        const v = evalNode(n.e);
        return n.op === '-' ? -(v as number) : !v;
      }
      case 'bin': {
        if (n.op === '&&') return !!evalNode(n.l) && !!evalNode(n.r);
        if (n.op === '||') return !!evalNode(n.l) || !!evalNode(n.r);
        const l = evalNode(n.l); const r = evalNode(n.r);
        switch (n.op) {
          case '+': return (typeof l === 'string' || typeof r === 'string') ? fmt(l) + fmt(r) : (l as number) + (r as number);
          case '-': return (l as number) - (r as number);
          case '*': return (l as number) * (r as number);
          case '/': return (l as number) / (r as number);
          case '%': return (l as number) % (r as number);
          case '==': return l === r;
          case '!=': return l !== r;
          case '<': return (l as number) < (r as number);
          case '>': return (l as number) > (r as number);
          case '<=': return (l as number) <= (r as number);
          case '>=': return (l as number) >= (r as number);
        }
        throw new Error(`Operador não suportado: ${n.op}`);
      }
      case 'assign': {
        const v = evalNode(n.e);
        if (n.op === '=') env.set(n.name, v);
        else {
          const cur = env.get(n.name) as number;
          env.set(n.name, n.op === '+=' ? cur + (v as number) : n.op === '-=' ? cur - (v as number) : n.op === '*=' ? cur * (v as number) : cur / (v as number));
        }
        return env.get(n.name);
      }
      case 'post': {
        const cur = env.get(n.name) as number;
        env.set(n.name, n.op === '++' ? cur + 1 : cur - 1);
        return cur;
      }
      case 'newobj': {
        if (n.name === 'Random') {
          return { __random: true, next: (a?: number, b?: number) => a === undefined ? Math.floor(Math.random() * 2_147_483_647) : a >= (b ?? a) ? a : a + Math.floor(Math.random() * ((b ?? a + 1) - a + 1)) };
        }
        throw new Error(`"new ${n.name}" não suportado neste subconjunto`);
      }
      case 'call': {
        const obj = n.obj;
        if (obj === 'Console.WriteLine') { logs.push(n.args.map(a => fmt(evalNode(a))).join(' ')); return null; }
        if (obj === 'Console.Write') { logs.push(n.args.map(a => fmt(evalNode(a))).join('')); return null; }
        if (obj.startsWith('Math.')) {
          const fn = obj.slice(5);
          const vals = n.args.map(a => Number(evalNode(a)));
          const table: Record<string, (...v: number[]) => number> = {
            Sqrt: Math.sqrt, Pow: Math.pow, Abs: Math.abs, Max: Math.max, Min: Math.min,
            Round: Math.round, Floor: Math.floor, Ceiling: Math.ceil, Sin: Math.sin, Cos: Math.cos,
          };
          if (!table[fn]) throw new Error(`Math.${fn} não suportado`);
          return table[fn](...vals);
        }
        if (obj.startsWith('ImGui.')) {
          const fn = obj.slice(6);
          if (fn === 'Text') { widgets.push({ type: 'text', label: fmt(evalNode(n.args[0])) }); return null; }
          if (fn === 'Button') {
            const label = fmt(evalNode(n.args[0]));
            widgets.push({ type: 'button', label });
            return guiState?.clickedLabel === label;
          }
          if (fn === 'SliderFloat') {
            const label = fmt(evalNode(n.args[0]));
            const varArg = n.args[1];
            const varName = varArg?.k === 'ref' && varArg.inner.k === 'var' ? varArg.inner.name : varArg?.k === 'var' ? varArg.name : label;
            const min = Number(evalNode(n.args[2] ?? { k: 'num', v: 0 }));
            const max = Number(evalNode(n.args[3] ?? { k: 'num', v: 1 }));
            const def = n.args[4] ? Number(evalNode(n.args[4])) : (min + max) / 2;
            const value = typeof env.get(varName) === 'number' ? (env.get(varName) as number) : def;
            env.set(varName, value);
            widgets.push({ type: 'slider', label, varName, value, min, max });
            return value;
          }
          if (['Begin', 'End', 'EndTable', 'Separator', 'NewLine', 'SameLine', 'PushID', 'PopID'].includes(fn)) return null;
          throw new Error(`ImGui.${fn} não suportado neste subconjunto`);
        }
        if (obj.endsWith('.Next') || obj === 'Next') {
          const target = n.args.length && (obj === 'Next') ? null : null;
          void target;
          const a = n.args[0] !== undefined ? Number(evalNode(n.args[0])) : undefined;
          const b = n.args[1] !== undefined ? Number(evalNode(n.args[1])) : undefined;
          if (a === undefined) return Math.floor(Math.random() * 2_147_483_647);
          const hi = b ?? a + 1;
          return a + Math.floor(Math.random() * Math.max(1, hi - a));
        }
        if (obj.endsWith('.ToString')) {
          const inner = n.args.length ? null : null;
          void inner;
          throw new Error('ToString() neste contexto não suportado — use interpolação $"..."');
        }
        throw new Error(`Chamada não suportada: ${obj}() — veja "help csharp"`);
      }
    }
  };

  const exec = (s: Stmt): void => {
    if (++steps > 300_000) throw new Error('Limite de passos excedido (loop infinito?)');
    switch (s.k) {
      case 'empty': return;
      case 'block': s.body.forEach(exec); return;
      case 'decl': env.set(s.name, s.e ? evalNode(s.e) : 0); return;
      case 'expr': evalNode(s.e); return;
      case 'if': if (evalNode(s.cond)) exec(s.then); else if (s.els) exec(s.els); return;
      case 'while': while (evalNode(s.cond)) exec(s.body); return;
      case 'for': {
        if (s.init) exec(s.init);
        while (!s.cond || evalNode(s.cond)) { exec(s.body); if (s.inc) evalNode(s.inc); }
        return;
      }
      case 'return': throw new ReturnSignal(s.e ? evalNode(s.e) : undefined);
    }
  };

  try {
    const program = new Parser(tokenize(code)).parseProgram();
    program.forEach(exec);
  } catch (e) {
    if (e instanceof ReturnSignal) { if (e.value !== undefined) logs.push(fmt(e.value)); }
    else throw e;
  }

  const vars: Record<string, number> = {};
  for (const [k, v] of env) if (typeof v === 'number') vars[k] = v;
  return { logs, widgets, vars };
}

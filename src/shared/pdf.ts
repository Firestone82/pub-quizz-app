// The results as a PDF, drawn in the browser. It is plain layout without the DOM, so the tests can run it too.
import PDFDocument from 'pdfkit';
import latin from '../../build/fonts/latin-500.ttf';
import latinBold from '../../build/fonts/latin-700.ttf';
import latinExt from '../../build/fonts/latin-ext-500.ttf';
import latinExtBold from '../../build/fonts/latin-ext-700.ttf';
import { t } from './i18n';
import { LETTERS } from './quiz';
import { dateOf, questionsOf, ranked, statsOf, summary, type Report } from './report';

/** Draws letters the fonts do not have, such as emoji in a name, as a picture 1.4 em high. `width` is in em. */
export type Raster = (text: string, bold: boolean, color: string) => { data: string; width: number } | null;

const PAGE = { width: 595.28, height: 841.89, side: 40, top: 40, bottom: 50 };
const INNER = PAGE.width - 2 * PAGE.side;
const INK = '#14211b';
const SOFT = '#55675e';
const LINE = '#d5ddd9';
const GREEN = '#0f4a30';
const RIGHT = { fill: '#d3f0df', ink: '#0d5a33' };
const NONE = { fill: '#fde3bd', ink: '#8a4b00' };
const WRONG = { fill: '#f9d9dd', ink: '#8f1022' };

/** Space around the text of a cell. */
const PAD = 4;
/** Headings of tables. */
const HEAD = { size: 9, bold: true };

interface Style { size?: number; bold?: boolean; color?: string }
interface Run { text: string; font: string | null; width: number }
interface Column { title: string; width: number; align?: 'left' | 'right' | 'center' }
interface Line extends Style { text: string }
interface Cell { lines: Line[]; fill?: string }

class Paper {
  readonly doc: PDFKit.PDFDocument;
  y = PAGE.top;
  private readonly fonts: Record<string, { hasGlyphForCodePoint: (code: number) => boolean }> = {};

  constructor(title: string, private readonly raster: Raster) {
    // Without a font of its own the library would look for its default one on the disk.
    this.doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, font: null as unknown as string, info: { Title: title } });
    for (const [name, bytes] of Object.entries({ latin, latinExt, latinBold, latinExtBold })) {
      this.doc.registerFont(name, bytes as unknown as Buffer).font(name);
      // The only way to ask which letters a font has.
      this.fonts[name] = (this.doc as unknown as { _font: { font: { hasGlyphForCodePoint: (code: number) => boolean } } })._font.font;
    }
  }

  /** Splits a text into parts by the font that can write them. */
  private runs(text: string, { size = 10, bold = false, color = INK }: Style): Run[] {
    const out: Run[] = [];
    const names = bold ? ['latinBold', 'latinExtBold'] : ['latin', 'latinExt'];
    for (const { segment } of new Intl.Segmenter().segment(text.normalize('NFC'))) {
      const codes = [...segment].map((c) => c.codePointAt(0) ?? 0);
      const font = names.find((n) => codes.every((c) => this.fonts[n]?.hasGlyphForCodePoint(c))) ?? null;
      const last = out[out.length - 1];
      // A space belongs to the word before it, on its own it would get lost next to a picture.
      if (last && (last.font === font || segment === ' ')) last.text += segment; else out.push({ text: segment, font, width: 0 });
    }
    for (const run of out) run.width = run.font ? this.doc.font(run.font).fontSize(size).widthOfString(run.text) : (this.raster(run.text, bold, color)?.width ?? 0) * size;
    return out;
  }
  width(text: string, style: Style): number { return this.runs(text, style).reduce((n, r) => n + r.width, 0); }

  /** Breaks a text into rows no wider than `max`. */
  wrap(text: string, max: number, style: Style): string[] {
    const rows: string[] = [];
    let row = '';
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const longer = row ? `${row} ${word}` : word;
      if (this.width(longer, style) <= max) { row = longer; continue; }
      if (row) rows.push(row);
      row = '';
      // A word wider than the column is cut where it has to be.
      for (const { segment } of new Intl.Segmenter().segment(word)) {
        if (row && this.width(row + segment, style) > max) { rows.push(row); row = ''; }
        row += segment;
      }
    }
    return row || !rows.length ? [...rows, row] : rows;
  }

  write(text: string, x: number, y: number, style: Style = {}): void {
    const { size = 10, bold = false, color = INK } = style;
    for (const run of this.runs(text, style)) {
      if (run.font) this.doc.font(run.font).fontSize(size).fillColor(color).text(run.text, x, y, { lineBreak: false });
      else {
        const picture = this.raster(run.text, bold, color);
        if (picture) this.doc.image(picture.data, x, y - size * 0.1, { width: picture.width * size, height: size * 1.4 });
      }
      x += run.width;
    }
  }

  /** Starts a new page unless this much fits on the current one. */
  room(height: number): boolean {
    if (this.y + height <= PAGE.height - PAGE.bottom) return false;
    this.doc.addPage();
    this.y = PAGE.top;
    return true;
  }

  paragraph(text: string, style: Style = {}, after = 6): void {
    const { size = 10 } = style;
    for (const row of this.wrap(text, INNER, style)) {
      this.room(size * 1.3);
      this.write(row, PAGE.side, this.y, style);
      this.y += size * 1.3;
    }
    this.y += after;
  }

  /** Widens columns with a word in the heading that does not fit, at the cost of the widest one. */
  private fit(columns: Column[]): Column[] {
    const out = columns.map((c) => ({ ...c, width: Math.max(c.width, ...c.title.split(/\s+/).map((word) => Math.ceil(this.width(word, HEAD)) + 2 * PAD)) }));
    const sum = (list: Column[]): number => list.reduce((n, c) => n + c.width, 0);
    const widest = out.reduce((a, b) => (b.width > a.width ? b : a));
    widest.width -= sum(out) - sum(columns);
    return out;
  }

  private row(columns: Column[], cells: Cell[], head = false): void {
    const laid = columns.map((c, i) => (cells[i]?.lines ?? []).flatMap((line) => this.wrap(line.text, c.width - 2 * PAD, line).map((text) => ({ ...line, text }))));
    const tall = (lines: Line[]): number => lines.reduce((n, l) => n + (l.size ?? 10) * 1.3, 0);
    const height = Math.max(...laid.map(tall)) + 2 * PAD;
    if (this.room(height) && !head) this.row(columns, columns.map((c) => ({ lines: [{ text: c.title, ...HEAD }] })), true);
    let x = PAGE.side;
    columns.forEach((c, i) => {
      const cell = cells[i];
      const fill = head ? GREEN : cell?.fill;
      if (fill) this.doc.rect(x, this.y, c.width, height).fill(fill);
      let y = this.y + PAD;
      for (const line of laid[i] ?? []) {
        const style = { ...line, ...(head && { color: '#ffffff' }) };
        const free = c.width - 2 * PAD - this.width(line.text, style);
        this.write(line.text, x + PAD + (c.align === 'right' ? free : c.align === 'center' ? free / 2 : 0), y, style);
        y += (style.size ?? 10) * 1.3;
      }
      x += c.width;
    });
    this.doc.moveTo(PAGE.side, this.y + height).lineTo(x, this.y + height).lineWidth(0.5).strokeColor(LINE).stroke();
    this.y += height;
  }

  /** A table whose header comes again on every page. */
  table(given: Column[], rows: Cell[][]): void {
    const columns = this.fit(given);
    // The header must not stay alone at the bottom.
    this.room(60);
    this.row(columns, columns.map((c) => ({ lines: [{ text: c.title, ...HEAD }] })), true);
    for (const cells of rows) this.row(columns, cells);
    this.y += 14;
  }

  finish(): Promise<Uint8Array> {
    const { count } = this.doc.bufferedPageRange();
    for (let i = 0; i < count; i++) {
      this.doc.switchToPage(i);
      const text = t.results.page(i + 1, count);
      this.write(text, PAGE.width - PAGE.side - this.width(text, { size: 9 }), PAGE.height - 32, { size: 9, color: SOFT });
    }
    return new Promise((done, fail) => {
      const parts: Uint8Array[] = [];
      this.doc.on('data', (part: Uint8Array) => parts.push(part));
      this.doc.on('error', fail);
      this.doc.on('end', () => {
        const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
        let at = 0;
        for (const p of parts) { all.set(p, at); at += p.length; }
        done(all);
      });
      this.doc.end();
    });
  }
}

const cell = (text: string | number, style: Style = {}): Cell => ({ lines: [{ text: String(text), ...style }] });
const time = (ms: number | null): string => (ms === null ? '–' : t.results.seconds(ms));

/** Questions next to each other in one table of answers. */
const ACROSS = 8;

export function resultsPdf(r: Report, raster: Raster = () => null): Promise<Uint8Array> {
  const x = t.results;
  const paper = new Paper(r.title, raster);
  const all = summary(r);
  paper.paragraph(r.title, { size: 24, bold: true }, 2);
  paper.paragraph([dateOf(r.startedAt), t.players(r.players.length), t.questions(r.questions.length)].join('  ·  '), { size: 11, color: SOFT }, 8);
  paper.paragraph(`${x.success}: ${x.percent(all.success)}  ·  ${x.average}: ${time(all.average)}`, { bold: true }, 2);
  if (all.hardest) paper.paragraph(`${x.hardest}: ${all.hardest.q.text} (${x.rightOf(all.hardest.stats.right, r.players.length)})`, {}, 2);
  if (all.fastest) paper.paragraph(`${x.fastest}: ${all.fastest.name}, ${time(all.fastest.ms)}`, {}, 2);
  if (all.streak) paper.paragraph(`${x.streak}: ${t.list(all.streak.names)}, ${x.streakOf(all.streak.length)}`, {}, 2);
  paper.y += 10;

  const right = 'right' as const;
  paper.table([
    { title: x.place, width: 42 }, { title: x.player, width: 143 }, { title: x.points, width: 50, align: right }, { title: x.right, width: 50, align: right }, { title: x.wrong, width: 48, align: right },
    { title: x.none, width: 58, align: right }, { title: x.success, width: 62, align: right }, { title: x.average, width: INNER - 453, align: right },
  ], ranked(r).map((p) => [cell(`${p.rank}.`, { bold: true }), cell(p.name, { bold: true }), cell(p.points.toLocaleString(t.locale), { bold: true }), cell(p.right), cell(p.wrong), cell(p.none), cell(x.percent(p.success)), cell(time(p.average))]));

  const names = new Map(r.players.map((p) => [p.id, p.name]));
  for (const tie of r.ties) {
    paper.room(110);
    paper.paragraph(`${x.tiebreak}: ${tie.text}`, { size: 13, bold: true });
    paper.table([{ title: x.player, width: 170 }, { title: x.answer, width: INNER - 240 }, { title: x.time, width: 70, align: right }], tie.ids.map((id) => {
      const a = tie.answers[id];
      const ok = a?.i === tie.correct;
      return [cell(names.get(id) ?? '', { bold: tie.winner === id }), { ...cell(a ? `${LETTERS[a.i]})\u00a0${tie.options[a.i]}` : x.none), fill: !a ? NONE.fill : ok ? RIGHT.fill : WRONG.fill }, cell(time(a?.ms ?? null))];
    }));
  }

  for (const round of r.rounds) {
    const questions = questionsOf(r, round.id);
    paper.room(150);
    paper.y += 6;
    paper.paragraph(round.title, { size: 17, bold: true }, 6);
    paper.table([{ title: x.no, width: 28 }, { title: x.question, width: INNER - 245 }, { title: x.success, width: 55, align: right }, { title: x.average, width: 62, align: right }, { title: x.best, width: 100, align: right }],
      questions.map((q) => {
        const s = statsOf(r, q);
        return [cell(`${q.no}.`), { lines: [
          { text: q.text, bold: true },
          { text: q.options.map((o, i) => `${LETTERS[i]})\u00a0${o}`).join('  ·  '), size: 9, color: SOFT },
          { text: `${x.correctAnswer}: ${LETTERS[q.correct]})\u00a0${q.options[q.correct]}`, size: 9, bold: true, color: RIGHT.ink },
        ] }, cell(x.percent(s.success)), cell(time(s.average)), { lines: s.fastest ? [{ text: time(s.fastest.ms) }, { text: s.fastest.name, size: 9, color: SOFT }] : [{ text: '–' }] }];
      }));
    const players = ranked(r, questions);
    for (let at = 0; at < questions.length; at += ACROSS) {
      const some = questions.slice(at, at + ACROSS);
      // Questions take only what they need, the name gets the rest of the page.
      const width = 39;
      paper.table([{ title: x.place, width: 40 }, { title: x.player, width: INNER - 105 - width * some.length }, { title: x.points, width: 65, align: right }, ...some.map((q): Column => ({ title: String(q.no), width, align: 'center' }))],
        players.map((p) => [cell(`${p.rank}.`), cell(p.name, { bold: true }), cell(p.points.toLocaleString(t.locale), { bold: true }), ...some.map((q): Cell => {
          const a = q.answers[p.id];
          if (!a) return { ...cell('–', { bold: true, color: NONE.ink }), fill: NONE.fill };
          const look = a.i === q.correct ? RIGHT : WRONG;
          return { fill: look.fill, lines: [{ text: LETTERS[a.i] ?? '', bold: true, color: look.ink }, { text: time(a.ms), size: 8, color: look.ink }] };
        })]));
    }
  }
  return paper.finish();
}

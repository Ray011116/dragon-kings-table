export interface PublicGame {
  day: string;
  id: string;
}

type Page = (page: number, collection?: string) => Promise<string>;
interface Collection { id: string; games: number }

const pageSize = 24;
const maxDirectoryPages = 4;
const maxGamesPerCollection = 512 * pageSize;
const directoryTtl = 6 * 60 * 60 * 1000;
const sourceChanged = "暂时无法识别 shogi.numberplace20.com 的公开棋谱目录，请稍后重试。";

const fail = (): never => { throw new Error(sourceChanged); };
const collectionPath = /^\/collections\/([a-z0-9-]{1,96})$/;

export function localDrawDay(date = new Date()): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part, index) =>
    String(part).padStart(index === 0 ? 4 : 2, "0")).join("-");
}

function anchors(html: string, className: string) {
  return [...html.matchAll(/<a\b([^>]+)>([\s\S]*?)<\/a>/gi)].flatMap(([, attributes, label]) => {
    const classes = /(?:^|\s)class="([^"]*)"/.exec(attributes!)?.[1]?.split(/\s+/);
    const href = /(?:^|\s)href="([^"]+)"/.exec(attributes!)?.[1];
    return classes?.includes(className) && href ? [{ href, label: label! }] : [];
  });
}

export function readPublicDirectory(html: string) {
  const totals = /<p class="cl-count">\s*([0-9]{1,4})件の棋譜集・([0-9]{1,7})局\s*<\/p>/.exec(html);
  if (!totals) return fail();
  const groups = Number(totals[1]);
  const games = Number(totals[2]);
  const collections = anchors(html, "cl-card").map(({ href, label }) => {
    const id = collectionPath.exec(href)?.[1];
    const count = /<span class="cl-card__n">\s*([0-9]{1,6})局\s*<\/span>/.exec(label)?.[1];
    if (!id || count === undefined || Number(count) > maxGamesPerCollection) return fail();
    return { id, games: Number(count) };
  });
  return { groups, games, collections };
}

async function loadPublicDirectory(fetch: Page): Promise<Collection[]> {
  const first = readPublicDirectory(await fetch(1));
  const pages = Math.ceil(first.groups / pageSize);
  if (!first.games || pages < 1 || pages > maxDirectoryPages) fail();
  const collections = [...first.collections];
  if (collections.length !== Math.min(first.groups, pageSize)) fail();
  for (let page = 2; page <= pages; page++) {
    const next = readPublicDirectory(await fetch(page));
    if (next.groups !== first.groups || next.games !== first.games ||
        next.collections.length !== Math.min(pageSize, first.groups - (page - 1) * pageSize)) fail();
    collections.push(...next.collections);
  }
  if (new Set(collections.map(item => item.id)).size !== first.groups ||
      collections.reduce((sum, item) => sum + item.games, 0) !== first.games) fail();
  return collections.filter(item => item.games > 0);
}

export function pickPublicGame(collections: readonly Collection[], random: number) {
  if (!Number.isFinite(random) || random < 0 || random >= 1) throw new Error("无法抽取棋谱");
  let index = Math.floor(random * collections.reduce((sum, item) => sum + item.games, 0));
  for (const collection of collections) {
    if (index < collection.games) return { collection, index };
    index -= collection.games;
  }
  return fail();
}

export function readPublicGamePage(html: string, count: number, page: number): string[] {
  const indicator = /<p class="cl-count">\s*全([0-9]{1,6})局中 ([0-9]{1,6})〜([0-9]{1,6})局目\s*<\/p>/.exec(html);
  const start = (page - 1) * pageSize + 1;
  const last = Math.min(count, page * pageSize);
  if (!indicator || Number(indicator[1]) !== count || Number(indicator[2]) !== start ||
      Number(indicator[3]) !== last || start > last) fail();
  const ids = anchors(html, "cl-game__stretch").map(({ href }) => {
    const id = /^\/kifu\/([1-9][0-9]{0,15})$/.exec(href)?.[1];
    return id ?? fail();
  });
  if (ids.length !== last - start + 1 || new Set(ids).size !== ids.length) fail();
  return ids;
}

interface DrawServices {
  fetch: Page;
  read: () => Promise<PublicGame | null>;
  commit: (game: PublicGame) => Promise<PublicGame>;
  now?: () => Date;
  random?: () => number;
  delay?: () => Promise<void>;
}

export class DailyPublicDraw {
  previous?: PublicGame;
  notice = "";
  pending?: Promise<void>;
  private catalog?: { entries: Collection[]; expires: number };
  private waitUntil = 0;

  constructor(private readonly services: DrawServices) {}

  get day(): string { return localDrawDay(this.now()); }
  get drawn(): boolean { return Boolean(this.previous && this.previous.day >= this.day); }

  async refresh(): Promise<void> {
    const saved = await this.services.read();
    if (saved && (!this.previous || saved.day > this.previous.day)) this.previous = saved;
  }

  draw(): Promise<void> {
    if (this.pending) return this.pending;
    this.notice = "";
    this.pending = this.run().catch(error => {
      const message = error instanceof Error ? error.message : typeof error === "string" ? error : "抽取失败，请手动重试。";
      if (message === "rate-limited") {
        this.waitUntil = this.now().getTime() + 60_000;
        this.notice = "来源暂时限制访问，请稍后手动重试。";
      } else {
        this.notice = message;
      }
    }).finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async run(): Promise<void> {
    await this.refresh();
    if (this.drawn) return;
    if (this.now().getTime() < this.waitUntil) {
      this.notice = "请稍后手动重试。";
      return;
    }
    await (this.services.delay?.() ?? new Promise(resolve => setTimeout(resolve, 150 + Math.random() * 200)));
    if (!this.catalog || this.catalog.expires <= this.now().getTime()) {
      this.catalog = { entries: await loadPublicDirectory(this.services.fetch), expires: this.now().getTime() + directoryTtl };
    }
    const { collection, index } = pickPublicGame(this.catalog.entries, this.services.random?.() ?? Math.random());
    const page = Math.floor(index / pageSize) + 1;
    const html = await this.services.fetch(page, collection.id);
    let id: string;
    try {
      id = readPublicGamePage(html, collection.games, page)[index % pageSize] ?? fail();
    } catch (error) {
      this.catalog = undefined;
      throw error;
    }
    const saved = await this.services.commit({ day: this.day, id });
    if (!this.previous || saved.day >= this.previous.day) this.previous = saved;
  }

  private now(): Date { return this.services.now?.() ?? new Date(); }
}

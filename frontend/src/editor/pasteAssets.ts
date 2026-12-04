// 粘贴内容里引用的本地图片（F6.3）：复制到当前文档的图片目录，并改写引用。
//
// 从另一个文档复制来的内容，图片引用是相对来源文档的（assets/x.png），粘贴到别的目录下的文档就显示不了；
// 从其他编辑器复制来的内容可能引用绝对路径或 file:// 地址，文档换台电脑就丢图。这里在粘贴后把这些图片
// 复制到当前文档的图片目录，引用改成相对路径。
//
//   - 复制时（doc.ts）在剪贴板里附上来源文档的路径（LITEMD_DOC_TYPE），粘贴时据此解析相对路径；
//     来源未知（其他应用）的相对路径无从解析，原样保留。
//   - 绝对路径、file://、lmasset 地址（从预览复制）不论来源都导入；网络图片、data: 等不动。
//   - 所见即所得：粘贴由 htmlPaste / markdownPaste / ProseMirror 自己的粘贴等多条路径插入，所以不在
//     插入前改写，而是记下粘贴（notePaste），在随后第一个改动文档的事务里找出新插入的图片节点，异步
//     导入后改写它们的 src。改写不进撤销历史：撤销粘贴时整段内容（含改写）一起撤掉。
//   - 源码模式：doc.ts 用 findMarkdownImageRefs / rewriteMarkdownRefs 改写粘贴的文本后再插入。
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";

/** 复制时附在剪贴板里的来源文档路径（同源页面之间可读的自定义类型）。 */
export const LITEMD_DOC_TYPE = "application/x-litemd-doc";

/** 文件路径所在的目录（/ 与 \ 都当分隔符）；没有目录部分时返回空字符串。 */
export function dirOf(path: string | null | undefined): string {
  if (!path) return "";
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i > 0 ? path.slice(0, i) : "";
}

/** 引用的种类：本地绝对（含 file:// 与 lmasset 地址）、相对、其他（网络、data:、锚点等，不处理）。 */
export function refKind(ref: string): "absolute" | "relative" | "other" {
  const s = ref.trim();
  if (!s || s.startsWith("#")) return "other";
  if (/^(lmasset:|http:\/\/lmasset\.localhost\/)/i.test(s)) return "absolute";
  if (/^file:/i.test(s)) return "absolute";
  if (/^(\/|\\\\|[a-z]:[\\/])/i.test(s)) return "absolute";
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return "other";
  return "relative";
}

/** 粘贴的引用是否要导入：绝对路径总要；相对路径只在来源文档已知、且与当前文档不在同一目录时。 */
export function needsImport(ref: string, srcDoc: string, curDir: string): boolean {
  const kind = refKind(ref);
  if (kind === "absolute") return true;
  if (kind !== "relative" || !srcDoc) return false;
  return dirOf(srcDoc) !== curDir;
}

/** Markdown 文本里一个图片引用的位置：[start, end) 是 text 里地址的范围，ref 是地址本身。 */
export interface RefSpan {
  start: number;
  end: number;
  ref: string;
  /** 地址写在 <…> 里（可以含空格） */
  angle: boolean;
}

// ![alt](地址 "标题")：地址是 <…> 或不含空白的一串（允许成对的括号）
const MD_IMAGE = /!\[(?:[^\]\\\n]|\\.)*\]\(\s*(<[^>\n]*>|(?:[^\s()\\]|\\.|\([^\s()]*\))+)/g;
// <img … src="地址"> / src='地址'
const HTML_IMG = /<img\b[^>]*?\bsrc\s*=\s*("([^"]*)"|'([^']*)')/gi;

/** 找出 Markdown 文本里的图片引用（行内图片与 <img>），按出现顺序。 */
export function findMarkdownImageRefs(text: string): RefSpan[] {
  const spans: RefSpan[] = [];
  for (const m of text.matchAll(MD_IMAGE)) {
    const raw = m[1]!;
    const start = m.index! + m[0].length - raw.length;
    const angle = raw.startsWith("<");
    spans.push({ start, end: start + raw.length, ref: angle ? raw.slice(1, -1) : raw, angle });
  }
  for (const m of text.matchAll(HTML_IMG)) {
    const ref = m[2] ?? m[3] ?? "";
    const start = m.index! + m[0].length - 1 - ref.length;
    spans.push({ start, end: start + ref.length, ref, angle: true }); // 引号里的地址可以含空格
  }
  return spans.sort((a, b) => a.start - b.start);
}

/** 按 map（旧地址 → 新地址）改写 findMarkdownImageRefs 找到的引用；新地址里的空格写成 %20。 */
export function rewriteMarkdownRefs(text: string, spans: RefSpan[], map: ReadonlyMap<string, string>): string {
  let out = text;
  for (const s of [...spans].sort((a, b) => b.start - a.start)) {
    const next = map.get(s.ref);
    if (!next) continue;
    const dest = s.angle ? next : next.replace(/ /g, "%20");
    out = out.slice(0, s.start) + (s.angle && text[s.start] === "<" ? `<${dest}>` : dest) + out.slice(s.end);
  }
  return out;
}

/** 一次粘贴的上下文（doc.ts 在粘贴事件里设置）。 */
export interface PasteContext {
  /** 来源文档路径；不是从 LiteMd 文档复制的为空 */
  srcDoc: string;
  /** 当前文档所在目录；未命名文档为空 */
  curDir: string;
  /** 导入引用：结果与 refs 一一对应，空字符串表示原样保留 */
  importRefs: (refs: string[]) => Promise<string[]>;
  onError?: (err: unknown) => void;
}

let pending: (PasteContext & { at: number }) | null = null;
/** 粘贴后多久内的第一个文档改动算作这次粘贴（异步的粘贴处理也在这个时间内完成）。 */
const PASTE_WINDOW_MS = 2000;

/** 记下一次粘贴；随后第一个改动文档的事务里新插入的图片会被导入。 */
export function notePaste(ctx: PasteContext): void {
  pending = { ...ctx, at: Date.now() };
}

interface Job {
  id: number;
  /** 图片节点的位置（随后续事务映射） */
  pos: number;
  src: string;
}
interface Meta {
  add?: Job[];
  done?: number[];
}

const key = new PluginKey<Job[]>("litemdPasteAssets");
let nextId = 1;

/** 事务改动过的范围（映射到最终文档）。 */
function changedRanges(tr: Transaction): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  tr.mapping.maps.forEach((map, i) => {
    const rest = tr.mapping.slice(i + 1);
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      ranges.push([rest.map(newStart, -1), rest.map(newEnd, 1)]);
    });
  });
  return ranges;
}

/** 范围内 src 需要导入的图片节点。 */
function findJobs(doc: PMNode, ranges: Array<[number, number]>, ctx: PasteContext): Job[] {
  const jobs: Job[] = [];
  const seen = new Set<number>();
  for (const [from, to] of ranges) {
    doc.nodesBetween(Math.max(0, from), Math.min(doc.content.size, to), (node, pos) => {
      const src = node.attrs.src;
      if (typeof src === "string" && !seen.has(pos) && needsImport(src, ctx.srcDoc, ctx.curDir)) {
        seen.add(pos);
        jobs.push({ id: nextId++, pos, src });
      }
    });
  }
  return jobs;
}

async function runJobs(view: EditorView, jobs: Job[], ctx: PasteContext): Promise<void> {
  const refs = [...new Set(jobs.map((j) => j.src))];
  let results: string[];
  try {
    results = await ctx.importRefs(refs);
  } catch (err) {
    if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, { done: jobs.map((j) => j.id) } satisfies Meta));
    ctx.onError?.(err);
    return;
  }
  if (view.isDestroyed) return;
  const map = new Map(refs.map((r, i) => [r, results[i] ?? ""]));
  const current = key.getState(view.state) ?? [];
  const ids = new Set(jobs.map((j) => j.id));
  const tr = view.state.tr;
  for (const job of current) {
    if (!ids.has(job.id)) continue;
    const next = map.get(job.src);
    const node = tr.doc.nodeAt(job.pos);
    // 节点已被删掉或改过（用户在导入期间编辑了它）就不动
    if (!next || !node || node.attrs.src !== job.src) continue;
    tr.setNodeAttribute(job.pos, "src", next);
  }
  tr.setMeta(key, { done: [...ids] } satisfies Meta).setMeta("addToHistory", false);
  view.dispatch(tr);
}

/** 所见即所得：导入粘贴内容里引用的本地图片（见文件头）。 */
export const pasteAssetsExtension = Extension.create({
  name: "litemdPasteAssets",
  addProseMirrorPlugins() {
    let view: EditorView | null = null;
    return [
      new Plugin<Job[]>({
        key,
        state: {
          init: () => [],
          apply(tr, jobs) {
            let next = jobs;
            if (tr.docChanged && next.length) {
              next = next.flatMap((j) => {
                const r = tr.mapping.mapResult(j.pos, 1);
                return r.deletedAfter ? [] : [{ ...j, pos: r.pos }];
              });
            }
            const meta = tr.getMeta(key) as Meta | undefined;
            if (meta?.add) next = [...next, ...meta.add];
            if (meta?.done) {
              const done = new Set(meta.done);
              next = next.filter((j) => !done.has(j.id));
            }
            return next;
          },
        },
        appendTransaction(transactions, _old, state) {
          if (!pending) return null;
          if (Date.now() - pending.at > PASTE_WINDOW_MS) {
            pending = null;
            return null;
          }
          const tr = transactions.find((t) => t.docChanged);
          if (!tr) return null;
          const ctx = pending;
          pending = null;
          const jobs = findJobs(state.doc, changedRanges(tr), ctx);
          if (!jobs.length) return null;
          const v = view;
          if (v) queueMicrotask(() => void runJobs(v, jobs, ctx));
          return state.tr.setMeta(key, { add: jobs } satisfies Meta);
        },
        view(v) {
          view = v;
          return {
            destroy() {
              view = null;
            },
          };
        },
      }),
    ];
  },
});

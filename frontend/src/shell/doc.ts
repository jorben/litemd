// 文档窗口外壳（技术方案 8.1–8.3 节；视觉参照 docs/prototype.html）。
//   - 四种模式：预览 / 所见即所得（同一个 Tiptap 实例，只切 editable）、源码（CodeMirror）、
//     分屏（CodeMirror + 只读 Tiptap 预览，防抖整篇重绘）；
//   - 内容同步（第 5 节）：PageSync 只对用户编辑计数，失焦、切换模式、收齐时立即推送；
//   - 状态栏、提示条、查找替换、大纲、菜单命令、快捷键、外观设置、按文件状态。
import { onDocumentReload, onDocumentState, onFileDrop, type DocumentState } from "mygo-runtime";
import { Export, FileState, Session, Settings, Assets, Update, events, type PastedFile, type ReadyInfo, type Status as UpdateStatus } from "../mygo";
import { WysiwygEditor } from "../editor/wysiwyg";
import { flushInlineMathEditing } from "../editor/extensions";
import { SourceEditor } from "../editor/source";
import { LITEMD_DOC_TYPE, dirOf, findMarkdownImageRefs, needsImport, notePaste, rewriteMarkdownRefs } from "../editor/pasteAssets";
import { PageSync } from "../sync/pageSync";
import { host, onHostCommand, realHost, toBase64 } from "../host";
import { getSettings, setSettings, type PageSettings } from "../settings/store";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { useLinkCreatePopupStore } from "@/stores/linkCreatePopupStore";
import { bindHostPopups } from "@/plugins/shared/hostPopups";
import { bindHostSettings } from "@/plugins/shared/hostSettings";
import { MATH_BLOCK_LANGUAGE } from "@/utils/markdownPipeline/mdastBlockConverters";
import { flushNearViewport } from "@/plugins/shared/nearViewport";
import { applyAppearance, stepFont, watchSystemTheme } from "./theme";
import { bindFindToVmark, findState, onFind, replaceAllInWysiwyg, replaceCurrentInWysiwyg, setFind, stepFind } from "./find";
import { commandForKey, Deduper, FIELD_COMMANDS, isTextField } from "./keys";
import { countWords, sourceHeadings } from "./text";
import { outlineHidden, outlineTree, visibleAnchor, type OutlineTree } from "./outline";
import { mapByAnchors } from "./splitScroll";
import { buildExportHtml } from "./exportHtml";
import { afterRichCopy } from "./wordCopy";
import { CaretHint, type FormatChain } from "./caretFormat";
import { ImagePopup } from "./imagePopup";
import { applyLanguage, isEnglish, t } from "./i18n";
import { errorText, isNeedSave } from "./errors";

export type Mode = "preview" | "wysiwyg" | "source" | "split";
const MODES: Mode[] = ["preview", "wysiwyg", "source", "split"];
const LARGE = 5 * 1024 * 1024; // NF2：超过 5 MB 默认源码
const HUGE = 20 * 1024 * 1024; // 超过 20 MB 只读源码
/** 拖进文档窗口时在新窗口打开的文件（与 internal/start 的 IsOpenable 一致） */
const DOC_FILE = /\.(md|markdown|mdown|mkd|txt)$/i;
const IMAGE_FILE = /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg|tiff?|heic|heif)$/i;
const isMac = /Mac/i.test(navigator.platform) || /Mac OS X/.test(navigator.userAgent);
const isWindows = /Win/i.test(navigator.platform);

const ICON = {
  preview: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  wysiwyg: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/><path d="m13.5 6.5 4 4"/>',
  source: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/>',
  split: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  swap: '<path d="M7 7h13l-3-3M17 17H4l3 3"/>',
  outline: '<path d="M4 6h16M9 12h11M9 18h11M4 12h.01M4 18h.01"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.5"/>',
  warn: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.5"/>',
};
/** 大纲跳转后标题离视口顶部的距离（分屏同步也以这条线对齐两侧） */
const OUTLINE_MARGIN = 16;
const svg = (p: string) => `<svg class="lm-i" viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

interface BannerAction {
  label: string;
  primary?: boolean;
  run: () => unknown;
}
interface Banner {
  key: string;
  kind: "info" | "warn" | "danger";
  title: string;
  detail?: string;
  actions: BannerAction[];
  closable?: boolean;
}

export async function docPage(app: HTMLElement): Promise<void> {
  performance.mark("lm:start"); // 打开耗时分段（docs/perf-report.md）
  const [info, content, view, fsState, initialState] = await Promise.all([
    Session.ready(),
    Session.content(),
    Settings.get(),
    FileState.get().catch(() => ({ mode: "", outline: false, scroll: 0 })),
    Session.state().catch(() => null),
  ]);
  performance.mark("lm:data");
  realHost.info = info;
  setSettings(view);
  applyLanguage();
  applyAppearance(getSettings());
  watchSystemTheme(getSettings);
  applyNetworkImagePolicy(getSettings());
  bindFindToVmark();
  // 原始 HTML 用 DOMPurify extended 白名单（含 kbd、mark 等 README 常用标签），不允许内联样式（NF5）
  bindHostSettings({
    tabSize: () => getSettings().tabWidth,
    tableFitToWidth: () => true, // 表格默认全宽（shell.css），右键菜单的单表开关切到「自然宽度」
    pasteMode: () => (getSettings().pasteRich ? "smart" : "plain"),
    htmlRendering: () => ({ mode: "sanitized", allowlistLevel: "extended", customTags: "" }),
  });

  const readOnly = info.readOnly || info.lossy;
  const huge = info.size > HUGE;
  let text = content.text; // Go 侧已知的最新 Markdown（推送后更新）
  let mode: Mode = initialMode(info, getSettings(), fsState.mode as Mode | "");
  let lastEdit: Mode = mode === "preview" ? (info.readOnly ? "source" : "wysiwyg") : mode;
  let outlineOn = !!fsState.outline;
  let swapped = false;
  let state: DocumentState | null = initialState as DocumentState | null;
  const banners: Banner[] = [];
  // 计时器与界面状态：编辑器创建时就可能触发回调（载入事务、大纲刷新），必须先于编辑器声明
  // 浮动格式栏状态：编辑器构造时的首个事务就会调度它，必须在编辑器之前声明
  let toolbar: HTMLElement | null = null;
  let toolbarRaf = 0;
  // 光标格式轻提示：左侧块标签 + 底栏行内格式文字（随浮动格式栏同一帧刷新）
  let caretHint: CaretHint | null = null;
  let imagePopup: ImagePopup | null = null;
  let previewDblEnterAt = 0;
  let fmtText = "";
  let fmtTitle = "";
  let splitTimer = 0;
  // 分屏同步滚动的主动方：用户正在操作的窗格，只有它的滚动带动另一侧（null 时默认源码侧）
  let splitDriver: HTMLElement | null = null;
  // 分屏两侧一一对应的标题锚点：源码行号（0 起）与预览文档位置，预览重绘时重算
  let splitAnchors: { lines: number[]; pos: number[] } = { lines: [], pos: [] };
  let splitRO: ResizeObserver | null = null;
  let splitResyncRaf = 0;
  let statusTimer = 0;
  let saveFlash = "";
  let findBuilt = false;
  let findReplace = false;
  let findGuard = false;
  let outlineTimer = 0;
  let outlineMarkRaf = 0;
  // 预览等跟视野的模式：点大纲后平滑滚动途经的标题不参与高亮，免得大纲跟着中间标题来回滚（「前摇」）
  let outlineNavLock = -1;
  let outlineNavTimer = 0;
  let fsTimer = 0;
  let heads: Array<{ level: number; text: string; pos?: number; line?: number }> = [];
  let headTree: OutlineTree = outlineTree([]);
  let headHidden: boolean[] = [];
  const collapsed = new Set<string>(); // 折叠的标题键（默认全展开）
  let outlineCur = -1; // 上次高亮的标题；变化时才把它滚进大纲视野，不跟用户手动滚大纲抢

  app.className = "lm-doc";
  app.innerHTML = `
    <div class="lm-find" role="search" hidden></div>
    <div class="lm-banners" role="region" aria-label="${t("提示")}"></div>
    <div class="lm-body">
      <div class="lm-main" data-mode="${mode}">
        <div class="editor-container lm-rich"><div class="editor-content"><div class="tiptap-editor"></div></div></div>
        <div class="lm-divider"></div>
        <div class="lm-source"></div>
      </div>
      <aside class="lm-outline" aria-label="${t("大纲")}" hidden><header>${t("大纲")}<button class="lm-icon" data-act="outline" aria-label="${t("收起大纲")}">${svg(ICON.x)}</button></header><nav></nav></aside>
    </div>
    <footer class="lm-status"></footer>`;
  const $ = <T extends HTMLElement>(s: string) => app.querySelector<T>(s)!;
  const main = $(".lm-main");
  const richScroll = $(".lm-rich .editor-content");
  const sourceHost = $(".lm-source");
  const status = $(".lm-status");
  const bannerBox = $(".lm-banners");
  const findBar = $(".lm-find");
  const outline = $(".lm-outline");

  // ---- 编辑器 ----
  const sync = new PageSync({ client: Session, getText: () => currentText(), getSize: () => text.length });
  sync.reset(content.seq);

  performance.mark("lm:pre-editor");
  const rich = new WysiwygEditor({
    element: $(".tiptap-editor"),
    text,
    editable: mode === "wysiwyg",
    onUserEdit: () => sync.edit(),
    onTransaction: () => {
      scheduleOutline();
      scheduleOutlineMark();
      scheduleToolbar();
    },
  });
  let source: SourceEditor | null = null;
  let sourceEntry = "";
  let splitPreview: WysiwygEditor | null = null;

  function currentText(): string {
    if (source && (mode === "source" || mode === "split")) text = source.text;
    else if (mode === "wysiwyg" || rich.dirty) {
      text = rich.serialize();
      if (rich.lastMode === "full") showBanner(reformatBanner());
    } else text = rich.source; // 暂停推送时离开源码模式会把未推送的文本载入为基线，text 还是旧的
    scheduleStatus();
    return text;
  }
  /**
   * 所见即所得的当前文档（不改基线）。暂停推送（竞态冲突，5.4）时 text 停在最后一次推送：有编辑就序列化，
   * 否则用基线原文（离开源码模式时 rich.load 把当时的文本设为基线）。
   */
  function richText(): string {
    return rich.dirty ? rich.peek().text : rich.source;
  }

  function createSource(t0: string): SourceEditor {
    sourceHost.innerHTML = "";
    const ed = new SourceEditor({
      parent: sourceHost,
      text: t0,
      readOnly: readOnly || huge,
      tabSize: getSettings().tabWidth,
      onUserEdit: () => sync.edit(),
      onSelection: () => scheduleOutlineMark(),
      onChange: () => {
        scheduleStatus();
        scheduleOutline();
        scheduleOutlineMark();
        if (mode === "split") scheduleSplit();
        if (findState().isOpen) runSourceFind();
      },
    });
    claimSplitDriver(ed.scroller);
    ed.scroller.addEventListener("scroll", () => {
      syncSplitScroll(ed.scroller);
      markOutline();
      saveFileState();
    });
    ed.view.contentDOM.setAttribute("spellcheck", String(!!getSettings().spellCheck));
    return ed;
  }

  // ---- 模式（技术方案 6.3「模式切换与基线」、8.2） ----
  function allowed(m: Mode): boolean {
    if (info.lossy) return m === "preview";
    if (huge) return m === "source";
    if (info.readOnly) return m === "preview" || m === "source";
    return true;
  }

  async function setMode(next: Mode, initial = false): Promise<void> {
    if (!allowed(next) || (next === mode && !initial)) return;
    imagePopup?.close();
    const ratio = initial ? fsState.scroll || 0 : scrollRatio();
    if (!initial) {
      flushInlineMathEditing(); // 行内公式输入框里还没提交的改动先写进文档
      await sync.push(); // 离开前推送未同步的编辑（5.2）
    }
    const prev = mode;
    if (!initial && (prev === "source" || prev === "split") && source) {
      const t1 = source.text;
      if (t1 !== sourceEntry) rich.load(t1); // 文本变了才重新解析并重建基线
      if (!(next === "source" || next === "split")) {
        source.destroy();
        source = null;
      }
    }
    if (splitPreview && next !== "split") {
      splitRO?.disconnect();
      splitRO = null;
      splitPreview.destroy();
      splitPreview = null;
      splitAnchors = { lines: [], pos: [] };
    }
    mode = next;
    splitDriver = null; // 源码编辑器可能已重建，旧窗格作废；回到默认的源码侧主动
    if (next !== "preview") lastEdit = next;
    main.dataset.mode = next;
    main.classList.toggle("lm-swapped", swapped);
    if (next === "preview" || next === "wysiwyg") rich.setEditable(next === "wysiwyg");
    if (next === "source" || next === "split") {
      if (!source) {
        // 暂停推送（竞态冲突，5.4）时上面的 push 被跳过，text 是旧内容：从所见即所得的当前文档取
        const t0 = richText();
        sourceEntry = t0;
        source = createSource(t0);
      } else sourceEntry = source.text;
    }
    if (next === "split") renderSplit();
    // 查找条开着时，按新模式的编辑器重新查找（两种编辑器各自计数）
    if (findState().isOpen) {
      if (next === "source" || next === "split") runSourceFind();
      else {
        // vmark search 扩展在 isOpen 变化时重新扫描：关再开一次，让所见即所得重新计数
        setFind({ isOpen: false, currentIndex: -1, matchCount: 0 });
        setFind({ isOpen: true });
      }
      findBuilt = false;
    }
    renderStatus();
    scheduleToolbar();
    renderFind();
    renderOutline();
    reportMenuState();
    saveFileState();
    requestAnimationFrame(() => {
      setScrollRatio(ratio);
      if (!initial) {
        if (next === "wysiwyg") focusRichInView();
        else if (source && (next === "source" || next === "split")) source.focus();
      }
    });
  }

  /**
   * 切到所见即所得时聚焦，但不滚动正文：刚恢复的滚动位置要保住。光标不在视野里（如刚打开文件，光标在开头）
   * 就移到视野顶部第一处可放光标的位置；Tiptap 的 focus() 默认会滚到光标处，这里关掉。
   */
  function focusRichInView(): void {
    const view = rich.editor.view;
    const sr = richScroll.getBoundingClientRect();
    const inView = (pos: number): boolean => {
      try {
        const c = view.coordsAtPos(pos);
        return c.bottom > sr.top && c.top < sr.bottom;
      } catch {
        return false;
      }
    };
    const { state } = view;
    if (!inView(state.selection.head)) {
      const dr = view.dom.getBoundingClientRect();
      const hit = view.posAtCoords({ left: dr.left + Math.min(40, dr.width / 2), top: Math.max(sr.top, dr.top) + 8 });
      if (hit) {
        const sel = TextSelection.near(state.doc.resolve(hit.pos));
        if (inView(sel.head)) view.dispatch(state.tr.setSelection(sel));
      }
    }
    rich.editor.commands.focus(null, { scrollIntoView: false });
  }

  function activeScroller(): HTMLElement | null {
    if (mode === "source" || mode === "split") return source?.scroller ?? null;
    return richScroll;
  }
  function scrollRatio(): number {
    const s = activeScroller();
    return s ? s.scrollTop / Math.max(1, s.scrollHeight - s.clientHeight) : 0;
  }
  function setScrollRatio(r: number): void {
    const s = activeScroller();
    if (s) s.scrollTop = r * (s.scrollHeight - s.clientHeight);
  }

  // 分屏：右侧只读预览（F3.4），防抖整篇重绘，比例同步滚动
  function scheduleSplit(): void {
    clearTimeout(splitTimer);
    splitTimer = window.setTimeout(renderSplit, (source?.text.length ?? 0) > 200_000 ? 500 : 200);
  }
  function renderSplit(): void {
    if (mode !== "split" || !source) return;
    if (!splitPreview) {
      // 分屏的预览放在 rich 窗格里：隐藏主 Tiptap，放一个只读实例
      const el = document.createElement("div");
      el.className = "tiptap-editor lm-split-preview";
      richScroll.appendChild(el);
      splitPreview = new WysiwygEditor({ element: el, text: source.text, editable: false });
      // 预览高度变化（重绘、图片/公式/图表延迟渲染）后按源码侧重新对齐
      splitRO = new ResizeObserver(scheduleSplitResync);
      splitRO.observe(el);
    } else splitPreview.load(source.text);
    splitAnchors = pairSplitAnchors();
    scheduleSplitResync();
  }
  /**
   * 两侧标题配对。数量一致时按序号一一对应；不一致（如标题写在 HTML 块里，两侧识别不同）时
   * 按「级别 + 文本」顺序贪心匹配，只用配上的标题做锚点。
   */
  function pairSplitAnchors(): { lines: number[]; pos: number[] } {
    if (!source || !splitPreview) return { lines: [], pos: [] };
    const src = sourceHeadings(source.text);
    const pre: Array<{ level: number; text: string; pos: number }> = [];
    splitPreview.doc.forEach((node, offset) => {
      if (node.type.name === "heading") pre.push({ level: node.attrs.level as number, text: node.textContent, pos: offset });
    });
    if (src.length === pre.length) return { lines: src.map((h) => h.line), pos: pre.map((h) => h.pos) };
    const lines: number[] = [];
    const pos: number[] = [];
    let j = 0;
    for (const h of src) {
      const k = pre.findIndex((p, idx) => idx >= j && p.level === h.level && p.text.trim() === h.text.trim());
      if (k < 0) continue;
      lines.push(h.line);
      pos.push(pre[k]!.pos);
      j = k + 1;
    }
    return { lines, pos };
  }
  function scheduleSplitResync(): void {
    if (splitResyncRaf) return;
    splitResyncRaf = requestAnimationFrame(() => {
      splitResyncRaf = 0;
      if (source && (splitDriver ?? source.scroller) === source.scroller) syncSplitScroll(source.scroller);
    });
  }
  /**
   * 只由主动方带动另一侧，被带动的一侧（含它自己的滚动锚定、延迟渲染引起的位移）不反向同步。
   * 原先用「一帧锁」防回环，但被设置一侧的 scroll 事件在下一帧才派发，锁已解开，两侧来回同步；
   * 长文档的高度又在边滚边测量（CodeMirror 估算行高、预览延迟渲染），比例换算回不到原值，
   * 于是持续互相拉扯（展开大纲改变宽度、触发重排时最明显）。
   */
  function syncSplitScroll(from: HTMLElement): void {
    if (alignSplit(from)) settleSplit();
  }
  /**
   * 设置后再逐帧复核，直到连续 3 帧不再移动（最多 30 帧）：被带动侧滚到新位置后才渲染、测量那里的内容
   * （CodeMirror 把估算行高换成实测），标题随之挪位，一次设置对不准。
   */
  let splitSettleRaf = 0;
  function settleSplit(): void {
    if (splitSettleRaf) return;
    let frames = 0;
    let still = 0;
    const step = () => {
      splitSettleRaf = 0;
      if (mode !== "split" || !source || ++frames > 30) return;
      still = alignSplit(splitDriver ?? source.scroller) ? 0 : still + 1;
      if (still < 3) splitSettleRaf = requestAnimationFrame(step);
    };
    splitSettleRaf = requestAnimationFrame(step);
  }
  /** 按主动侧位置对齐另一侧，返回是否移动了 */
  function alignSplit(from: HTMLElement): boolean {
    if (mode !== "split" || !source) return false;
    if (from !== (splitDriver ?? source.scroller)) return false;
    const to = from === richScroll ? source.scroller : richScroll;
    const toMax = to.scrollHeight - to.clientHeight;
    let top: number;
    if (from.scrollTop >= from.scrollHeight - from.clientHeight - 1) top = toMax; // 主动侧到底，另一侧也到底
    else if (from.scrollTop <= 0) top = 0;
    else {
      // 按标题锚点对齐（内容坐标），标题之间插值；比纯滚动比例准（代码块、图片等两侧高度差异大）
      const view = source.view;
      const srcRect = source.scroller.getBoundingClientRect();
      const srcBase = view.documentTop - srcRect.top + source.scroller.scrollTop;
      const srcTop = (i: number) => {
        const d = view.state.doc;
        return view.lineBlockAt(d.line(Math.min(splitAnchors.lines[i]! + 1, d.lines)).from).top + srcBase;
      };
      const preRect = richScroll.getBoundingClientRect();
      const preTop = (i: number) => {
        const dom = splitPreview?.editor.view.nodeDOM(splitAnchors.pos[i]!) as HTMLElement | null | undefined;
        return dom ? dom.getBoundingClientRect().top - preRect.top + richScroll.scrollTop : 0;
      };
      const n = splitPreview ? splitAnchors.lines.length : 0;
      // 对齐基准线：视口顶部往下 K 处，取大纲跳转后源码标题所在的位置（revealLine 的上边距），
      // 这样点大纲时两侧的标题正好落在同一高度，而不是落在插值段里
      const k = OUTLINE_MARGIN;
      const y = from.scrollTop + k;
      top =
        (from === richScroll
          ? mapByAnchors(y, n, preTop, srcTop, from.scrollHeight, to.scrollHeight)
          : mapByAnchors(y, n, srcTop, preTop, from.scrollHeight, to.scrollHeight)) - k;
      top = Math.max(0, Math.min(toMax, top));
    }
    if (Math.abs(to.scrollTop - top) < 1) return false;
    to.scrollTop = top;
    return true;
  }
  /** 用户在某个窗格滚轮、按下、触摸、聚焦或按键，它就成为分屏同步的主动方 */
  function claimSplitDriver(el: HTMLElement): void {
    const claim = () => (splitDriver = el);
    for (const ev of ["wheel", "pointerdown", "touchstart", "keydown", "focusin"]) el.addEventListener(ev, claim, { passive: true });
  }
  claimSplitDriver(richScroll);
  richScroll.addEventListener("scroll", () => {
    syncSplitScroll(richScroll);
    markOutline();
    saveFileState();
  });

  // ---- 状态栏（F9.5、F5.10） ----
  function scheduleStatus(): void {
    clearTimeout(statusTimer);
    statusTimer = window.setTimeout(renderStatus, 300);
  }
  function saveLabel(): [string, string] {
    if (!state) return ["", ""];
    if (state.conflict) return [t("冲突"), "danger"];
    if (state.deleted) return [t("已删除"), "danger"];
    if (saveFlash) return [saveFlash, "saved"];
    if (state.edited || sync.hasUnpushed) return [view.autosaveEffective && state.path && !state.readOnly ? t("编辑中…") : t("未保存"), "dirty"];
    return state.path ? [t("已保存"), "saved"] : [t("未保存"), ""];
  }
  function renderStatus(): void {
    status.hidden = !getSettings().statusBar;
    const c = countWords(mode === "source" || mode === "split" ? (source?.text ?? text) : text);
    const [label, cls] = saveLabel();
    const seg = MODES.map((m) => {
      const name = { preview: t("预览"), wysiwyg: t("所见即所得"), source: t("源码"), split: t("分屏") }[m];
      const k = isMac ? `⌘${MODES.indexOf(m) + 1}` : `Ctrl+${MODES.indexOf(m) + 1}`;
      return `<button role="radio" aria-checked="${mode === m}" data-mode="${m}" ${allowed(m) ? "" : "disabled"} title="${name}（${k}）" aria-label="${name}">${svg(ICON[m])}</button>`;
    }).join("");
    const enc = info.lossy ? `<span class="lm-tag warn">${info.encoding.toUpperCase()} · ${t("只读")}</span>` : readOnly || huge ? `<span class="lm-tag warn">${t("只读")}</span>` : `<span class="lm-sb">UTF-8${info.eol === "\r\n" ? " · CRLF" : ""}</span>`;
    status.innerHTML = `<div class="lm-seg" role="radiogroup" aria-label="${t("查看模式")}">${seg}</div>
      ${mode === "split" ? `<button class="lm-icon" data-act="swap" title="${t("交换左右")}" aria-label="${t("交换左右")}">${svg(ICON.swap)}</button>` : ""}
      <span class="lm-fmt" title="${fmtTitle}">${fmtText}</span>
      <span class="lm-gap"></span>
      <span class="lm-sb lm-save ${cls}" role="status"><span class="dot"></span>${label}</span>
      <span class="lm-sb" title="${t("{n} 个字符 · 约 {m} 分钟读完", { n: c.chars.toLocaleString(), m: c.minutes })}">${t("{n} 字", { n: c.words.toLocaleString() })}</span>
      ${enc}
      <button class="lm-icon lm-outline-toggle" data-act="outline" aria-pressed="${outlineOn}" title="${t("大纲")}（${isMac ? "⌘⇧O" : "Ctrl+Shift+O"}）" aria-label="${t("大纲")}">${svg(ICON.outline)}</button>`;
  }

  // ---- 提示条（技术方案 8.3） ----
  function showBanner(b: Banner): void {
    const i = banners.findIndex((x) => x.key === b.key);
    if (i >= 0) banners[i] = b;
    else banners.push(b);
    renderBanners();
  }
  function hideBanner(key: string): void {
    const i = banners.findIndex((x) => x.key === key);
    if (i >= 0) banners.splice(i, 1);
    renderBanners();
  }
  function renderBanners(): void {
    bannerBox.innerHTML = "";
    for (const b of banners) {
      const el = document.createElement("div");
      el.className = `lm-banner ${b.kind}`;
      el.setAttribute("role", b.kind === "danger" ? "alert" : "status");
      el.innerHTML = `${svg(b.kind === "info" ? ICON.info : ICON.warn)}<div class="msg"><b>${esc(b.title)}</b>${b.detail ? `<small>${esc(b.detail)}</small>` : ""}</div><div class="acts"></div>`;
      for (const a of b.actions) {
        const btn = document.createElement("button");
        btn.className = "lm-btn" + (a.primary ? " primary" : "");
        btn.textContent = a.label;
        btn.onclick = async () => {
          hideBanner(b.key);
          await a.run();
        };
        el.querySelector(".acts")!.appendChild(btn);
      }
      if (b.closable) {
        const x = document.createElement("button");
        x.className = "lm-icon";
        x.setAttribute("aria-label", t("关闭提示"));
        x.innerHTML = svg(ICON.x);
        x.onclick = () => hideBanner(b.key);
        el.appendChild(x);
      }
      bannerBox.appendChild(el);
    }
  }
  function reformatBanner(): Banner {
    return {
      key: "reformat", kind: "info", title: t("本次修改调整了全文格式"),
      detail: t("这次编辑无法只改动局部，已按规范格式重写全文。可以撤销。"),
      actions: [{ label: t("撤销"), run: () => runCommand("undo") }], closable: true,
    };
  }

  /** 丢弃本地编辑、载入磁盘版本（冲突「载入磁盘版本」、恢复「丢弃」）。 */
  async function loadFromDisk(revert: () => Promise<void>): Promise<void> {
    sync.paused = true;
    sync.reset(sync.pushedSeq);
    await revert();
    await reloadContent();
  }
  /** Go 侧已丢弃页面的编辑、内容是磁盘版本（conflictResolved「disk」）：丢弃本地编辑，重新取正文。 */
  async function discardAndReload(): Promise<void> {
    sync.reset(sync.pushedSeq);
    await reloadContent();
  }
  async function reloadContent(): Promise<void> {
    imagePopup?.close();
    const c = await Session.content();
    text = c.text;
    rich.load(c.text);
    if (source) {
      source.setText(c.text);
      sourceEntry = c.text;
    }
    if (splitPreview) splitPreview.load(c.text);
    sync.reset(c.seq);
    renderStatus();
    renderOutline();
  }

  function conflictBanner(title: string): Banner {
    return {
      key: "conflict", kind: "warn", title,
      detail: t("你在这里还有未保存的改动。选择保留哪个版本。"),
      actions: [
        { label: t("载入磁盘版本"), run: () => loadFromDisk(() => Session.revert()) },
        { label: t("保留我的版本"), primary: true, run: async () => { sync.release(); await sync.push(); await Session.saveAnyway(); } },
      ],
    };
  }

  // ---- Go 侧事件 ----
  events.flush.on(({ n, force }) => void sync.flush(n, force));
  // 5.4：Go 侧（关窗、退出对话框或菜单「还原」）结束了竞态冲突的暂停。关窗或退出之后可能被取消，页面要跟上：
  // keep 恢复推送（推送强制收齐之后的编辑），disk 载入 Go 侧的内容。提示条已处理过时 release() 为 false，不重复处理
  events.conflictResolved.on(({ choice }) => {
    if (!sync.release()) return;
    hideBanner("conflict");
    if (choice === "disk") void discardAndReload();
    else void sync.push();
  });
  events.command.on(({ id }) => runCommand(id, "menu"));
  events.settingsChanged.on((v) => {
    const prevNet = getSettings().networkImages;
    setSettings(v);
    applyAppearance(getSettings());
    source?.setTabSize(v.tabWidth);
    applySpellcheck();
    renderStatus();
    if (prevNet !== v.networkImages) {
      showBanner({ key: "netchanged", kind: "info", title: t("「加载网络图片」设置已更改"), detail: t("重新载入后对这个窗口生效。"),
        actions: [{ label: t("重新载入"), primary: true, run: async () => { await sync.push(); location.reload(); } }], closable: true });
    }
  });
  onHostCommand((id) => runCommand(id, "host"));
  // F11.4：更新已下载，提示重启（未保存的内容由退出流程收齐、保存或保留）
  const onUpdate = (u: UpdateStatus) => {
    if (u.state !== "ready") return;
    showBanner({ key: "update", kind: "info", title: t("LiteMd {v} 已下载", { v: u.version }), detail: t("重启后完成更新，未保存的内容会先保存。"),
      actions: [{ label: t("立即重启"), primary: true, run: async () => { await sync.push(); await Update.restart(); } }, { label: t("稍后"), run: () => {} }] });
  };
  events.updateStatus.on(onUpdate);
  void Update.status().then(onUpdate).catch(() => {});
  window.addEventListener("blur", () => void sync.push());
  document.addEventListener("visibilitychange", () => void sync.push());

  // 5.4：mygo 已重新读盘（只在 Go 侧认为未编辑时）。页面自己还有未推送的编辑：不载入，显示冲突提示。
  // 通知 Go 暂停：不再重新标记已编辑、不自动保存；关窗或退出时由 Go 弹对话框问保留哪个版本
  onDocumentReload(async () => {
    if (sync.hasUnpushed && !sync.paused) {
      sync.hold();
      void Session.holdConflict().catch(() => {});
      showBanner(conflictBanner(t("磁盘上的文件已被修改")));
      return;
    }
    if (sync.paused) return;
    const r = scrollRatio();
    await reloadContent();
    requestAnimationFrame(() => setScrollRatio(r));
    hideBanner("deleted");
  });
  onDocumentState((s) => {
    state = s;
    document.title = s.name;
    if (s.conflict && !banners.some((b) => b.key === "conflict")) showBanner(conflictBanner(t("磁盘上的文件已被其他应用修改")));
    if (!s.conflict && !sync.paused) hideBanner("conflict");
    if (s.deleted) {
      showBanner({ key: "deleted", kind: "danger", title: t("文件已被删除或移走"), detail: t("窗口里的内容仍然保留，自动保存已暂停。"),
        actions: [{ label: t("另存为…"), primary: true, run: () => Session.saveAs() }] });
    } else hideBanner("deleted");
    if (!s.edited && state.path && !sync.hasUnpushed && banners.length === 0) flash(t("已保存"));
    renderStatus();
    reportMenuState();
  });
  function flash(msg: string): void {
    saveFlash = msg;
    renderStatus();
    setTimeout(() => {
      saveFlash = "";
      renderStatus();
    }, 1500);
  }

  // ---- 启动时的提示条 ----
  if (info.recovered) {
    showBanner({ key: "recovered", kind: "info", title: t("已恢复上次未保存的内容"), detail: t("LiteMd 上次没有正常退出，这些改动还没有写入磁盘。"),
      actions: [
        { label: t("保留"), primary: true, run: () => {} },
        { label: t("丢弃，载入磁盘版本"), run: () => loadFromDisk(() => Session.discardRecovered()) },
      ] });
  }
  if (info.lossy) {
    showBanner({ key: "lossy", kind: "warn", title: t("此文件不是 UTF-8 编码（按 {enc} 显示），暂不支持编辑", { enc: info.encoding.toUpperCase() }),
      detail: t("另存为 UTF-8 后可以正常编辑，原文件不会改动。"), actions: [{ label: t("另存为 UTF-8…"), primary: true, run: () => Session.saveAsUTF8() }] });
  } else if (info.readOnly) {
    showBanner({ key: "readonly", kind: "info", title: t("此文件为只读"), detail: t("文件权限不允许写入，可以阅读、查找和复制，也可以存储一份副本后编辑。"),
      actions: [{ label: t("存储副本…"), run: () => Session.duplicate() }], closable: true });
  }
  if (info.size > LARGE) {
    showBanner({ key: "large", kind: "info", title: huge ? t("文件超过 20 MB，已用只读源码模式打开") : t("文件较大，已用源码模式打开"),
      detail: t("超过 5 MB 的文件默认用源码模式，保证输入流畅；超过 20 MB 时只读打开。"), actions: [], closable: true });
  }

  // ---- 查找替换（F7.2/F7.3） ----
  function openFind(replace: boolean): void {
    findReplace = replace || findReplace;
    setFind({ isOpen: true });
    renderFind();
    const inp = findBar.querySelector<HTMLInputElement>(".lm-find-in");
    inp?.focus();
    inp?.select();
  }
  function closeFind(): void {
    setFind({ isOpen: false });
    findBuilt = false;
    renderFind();
    if (mode === "wysiwyg") rich.editor.commands.focus();
    else source?.focus();
  }
  function canReplace(): boolean {
    return mode !== "preview" && !readOnly && !huge;
  }
  function renderFind(): void {
    const s = findState();
    findBar.hidden = !s.isOpen;
    if (!s.isOpen) return;
    if (!findBuilt) {
      findBuilt = true;
      findBar.innerHTML = `<div class="lm-find-rows">
        <div class="lm-find-row">
          <label class="lm-field"><input class="lm-find-in" placeholder="${t("查找")}" aria-label="${t("查找内容")}"><span class="lm-count" aria-live="polite"></span>
            <button class="lm-opt" data-opt="caseSensitive" title="${t("区分大小写")}">Aa</button><button class="lm-opt" data-opt="wholeWord" title="${t("全词匹配")}">W</button><button class="lm-opt" data-opt="useRegex" title="${t("正则表达式")}">.*</button></label>
          <button class="lm-icon" data-act="find-prev" aria-label="${t("上一个")}">${svg(ICON.up)}</button>
          <button class="lm-icon" data-act="find-next" aria-label="${t("下一个")}">${svg(ICON.down)}</button>
          <button class="lm-icon" data-act="find-toggle-replace" aria-label="${t("替换")}">⇄</button>
          <button class="lm-icon" data-act="find-close" aria-label="${t("关闭查找")}">${svg(ICON.x)}</button>
        </div>
        <div class="lm-find-row lm-replace-row"></div></div>`;
      const inp = findBar.querySelector<HTMLInputElement>(".lm-find-in")!;
      inp.value = s.query;
      inp.addEventListener("input", () => setFind({ query: inp.value, currentIndex: -1 }));
      inp.addEventListener("keydown", (e) => {
        if (e.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          findStep(e.shiftKey ? -1 : 1);
        }
        if (e.key === "Escape") closeFind();
      });
    }
    findBar.querySelectorAll<HTMLButtonElement>(".lm-opt").forEach((b) => {
      b.setAttribute("aria-pressed", String(s[b.dataset.opt as "caseSensitive"]));
    });
    const row = findBar.querySelector<HTMLElement>(".lm-replace-row")!;
    row.hidden = !findReplace;
    if (findReplace) {
      if (!canReplace()) {
        // 只读（含超过 20 MB 的只读源码）在任何模式下都不能替换，也切不到所见即所得；否则是在预览里
        const writable = !readOnly && !huge;
        row.innerHTML = `<span class="lm-note">${writable ? t("预览模式只能查找。") : t("只读文件只能查找。")}</span>${writable ? `<button class="lm-btn" data-act="mode-wysiwyg">${t("切换到所见即所得")}</button>` : ""}`;
      } else if (!row.querySelector(".lm-rep-in")) {
        row.innerHTML = `<label class="lm-field"><input class="lm-rep-in" placeholder="${t("替换为")}" aria-label="${t("替换为")}"></label>
          <button class="lm-btn" data-act="replace-one">${t("替换")}</button><button class="lm-btn" data-act="replace-all">${t("全部替换")}</button>`;
        const rin = row.querySelector<HTMLInputElement>(".lm-rep-in")!;
        rin.value = s.replaceText;
        rin.addEventListener("input", () => setFind({ replaceText: rin.value }));
        rin.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !e.isComposing) replaceOne();
          if (e.key === "Escape") closeFind();
        });
      }
    }
    const count = findBar.querySelector<HTMLElement>(".lm-count")!;
    count.textContent = s.query ? (s.matchCount ? `${s.currentIndex + 1}/${s.matchCount}` : t("无结果")) : "";
  }
  function runSourceFind(): void {
    if (!source || findGuard) return;
    findGuard = true;
    const s = findState();
    const r = source.find(s, s.currentIndex);
    if (r.count !== s.matchCount || r.index !== s.currentIndex) setFind({ matchCount: r.count, currentIndex: r.index });
    findGuard = false;
  }
  onFind(() => {
    if (mode === "source" || mode === "split") runSourceFind();
    renderFind();
  });
  function findStep(dir: 1 | -1): void {
    stepFind(dir);
    if (source && (mode === "source" || mode === "split")) source.reveal(findState().currentIndex);
  }
  function replaceOne(): void {
    const s = findState();
    if (!canReplace() || s.matchCount === 0) return;
    if (mode === "wysiwyg") replaceCurrentInWysiwyg();
    else if (source) source.replaceCurrent(s.currentIndex, s.replaceText, s);
  }
  function replaceAll(): void {
    const s = findState();
    if (!canReplace() || s.matchCount === 0) return;
    if (mode === "wysiwyg") replaceAllInWysiwyg();
    else if (source) source.replaceAll(s.replaceText, s);
  }

  // ---- 大纲（F7.1） ----
  function scheduleOutline(): void {
    if (!outlineOn) return;
    clearTimeout(outlineTimer);
    outlineTimer = window.setTimeout(renderOutline, 250);
  }
  function renderOutline(): void {
    outline.hidden = !outlineOn;
    if (!outlineOn) return;
    if (mode === "source" || mode === "split") heads = sourceHeadings(source?.text ?? text).map((h) => ({ ...h }));
    else {
      heads = [];
      rich.doc.forEach((node, offset) => {
        if (node.type.name === "heading") heads.push({ level: node.attrs.level as number, text: node.textContent, pos: offset });
      });
    }
    headTree = outlineTree(heads);
    for (const k of [...collapsed]) if (!headTree.keys.includes(k)) collapsed.delete(k);
    headHidden = outlineHidden(headTree, collapsed);
    const nav = outline.querySelector("nav")!;
    nav.innerHTML = heads.length
      ? heads
          .map((h, i) => {
            const kids = headTree.hasKids[i];
            const exp = kids ? ` aria-expanded="${!collapsed.has(headTree.keys[i]!)}"` : "";
            const tw = `<span class="tw"${kids ? " data-tg" : ""}>${kids ? svg(ICON.down) : ""}</span>`;
            return `<a href="#" data-i="${i}" data-l="${h.level}" style="--d:${headTree.depth[i]}"${exp}${headHidden[i] ? " hidden" : ""}>${tw}<span class="tx">${esc(h.text)}</span></a>`;
          })
          .join("")
      : `<div class="lm-empty">${t("文档里还没有标题")}</div>`;
    outlineCur = -1;
    markOutline();
  }
  function toggleHead(i: number, open?: boolean): void {
    const k = headTree.keys[i];
    if (!k || !headTree.hasKids[i]) return;
    if (open ?? collapsed.has(k)) collapsed.delete(k);
    else collapsed.add(k);
    headHidden = outlineHidden(headTree, collapsed);
    outline.querySelectorAll<HTMLAnchorElement>("a[data-i]").forEach((a, j) => {
      a.hidden = headHidden[j]!;
      if (j === i) a.setAttribute("aria-expanded", String(!collapsed.has(k)));
    });
    outlineCur = -1;
    markOutline();
  }
  /** 只滚大纲自己的滚动容器（scrollIntoView 会连带滚动外层），高亮项不在视野时滚到中间 */
  function revealOutlineItem(a: HTMLElement): void {
    const nav = outline.querySelector("nav")!;
    const n = nav.getBoundingClientRect();
    const r = a.getBoundingClientRect();
    if (r.top >= n.top && r.bottom <= n.bottom) return;
    nav.scrollTop += r.top - n.top - (n.height - r.height) / 2;
  }
  function headTop(h: (typeof heads)[number]): number {
    if (h.pos !== undefined) {
      const dom = rich.editor.view.nodeDOM(h.pos) as HTMLElement | null;
      return dom ? dom.offsetTop : 0;
    }
    if (source && h.line !== undefined) {
      const line = source.view.state.doc.line(Math.min(h.line + 1, source.view.state.doc.lines));
      return source.view.lineBlockAt(line.from).top;
    }
    return 0;
  }
  /** 编辑模式下大纲高亮跟光标走；只读的源码（只读/超大文件）没有可见光标，仍跟视野 */
  function followCaret(): boolean {
    if (mode === "wysiwyg") return true;
    return (mode === "source" || mode === "split") && !readOnly && !huge && !!source;
  }
  /** 光标移动（含纯选区事务）要刷新高亮；推迟一帧，编辑器构造时的事务触发时 rich 还没赋值 */
  function scheduleOutlineMark(): void {
    if (!outlineOn || outlineMarkRaf) return;
    outlineMarkRaf = requestAnimationFrame(() => {
      outlineMarkRaf = 0;
      if (followCaret()) markOutline();
    });
  }
  /**
   * 当前标题：编辑模式（所见即所得、源码、分屏）高亮光标所在的最细章节（光标前最近的标题，
   * 光标在首个标题之前则不高亮）；预览与只读源码高亮视野顶部的标题。
   */
  function currentHead(): number {
    if (followCaret()) {
      let cur = -1;
      if (mode === "wysiwyg") {
        const at = rich.editor.state.selection.from;
        heads.forEach((h, i) => {
          if (h.pos !== undefined && h.pos < at) cur = i;
        });
      } else if (source) {
        const st = source.view.state;
        const line = st.doc.lineAt(st.selection.main.head).number - 1; // 0 起，与 sourceHeadings 一致
        heads.forEach((h, i) => {
          if (h.line !== undefined && h.line <= line) cur = i;
        });
      }
      return cur;
    }
    const sc = activeScroller();
    if (!sc) return -1;
    let cur = 0;
    heads.forEach((h, i) => {
      if (headTop(h) - 48 <= sc.scrollTop) cur = i;
    });
    return cur;
  }
  /** 内容滚动停下 150ms 后解除点击锁定；滚动事件会经 markOutline 不断续期 */
  function armOutlineNavUnlock(): void {
    clearTimeout(outlineNavTimer);
    outlineNavTimer = window.setTimeout(() => {
      outlineNavLock = -1;
      markOutline();
    }, 150);
  }
  function markOutline(): void {
    if (!outlineOn || !heads.length) return;
    let cur: number;
    if (outlineNavLock >= 0 && !followCaret()) {
      cur = outlineNavLock;
      armOutlineNavUnlock();
    } else cur = currentHead();
    cur = visibleAnchor(headTree, headHidden, cur);
    const items = outline.querySelectorAll<HTMLAnchorElement>("a[data-i]");
    items.forEach((a, i) => a.classList.toggle("cur", i === cur));
    if (cur !== outlineCur && items[cur]) revealOutlineItem(items[cur]);
    outlineCur = cur;
  }
  outline.addEventListener("click", (e) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[data-i]");
    if (!a) return;
    e.preventDefault();
    if ((e.target as HTMLElement).closest("[data-tg]")) return toggleHead(Number(a.dataset.i));
    const h = heads[Number(a.dataset.i)];
    if (!h) return;
    // 编辑模式高亮跟光标走：点大纲时把光标放到标题末尾。所见即所得必须先移光标、交焦点，下一帧再平滑滚动：
    // 编辑器从无焦点到获得焦点时（focusPreventScroll 及选区写回 DOM）会打断正在进行的平滑滚动，
    // 表现为第一次点击只移光标、第二次才滚到位
    if (followCaret()) {
      if (mode === "wysiwyg" && h.pos !== undefined) {
        const node = rich.editor.state.doc.nodeAt(h.pos);
        if (node) {
          rich.editor.commands.setTextSelection(h.pos + node.nodeSize - 1);
          rich.editor.view.focus();
        }
      } else if (source) source.focus();
    } else {
      // 高亮直接定到目标，滚动过程中保持不动
      outlineNavLock = Number(a.dataset.i);
      markOutline();
    }
    if (source && h.line !== undefined && (mode === "source" || mode === "split")) {
      // 源码 / 分屏：交给 CodeMirror 按真实行高定位（见 revealLine）；分屏由源码侧带动预览
      splitDriver = source.scroller;
      source.revealLine(h.line, followCaret(), OUTLINE_MARGIN);
      return;
    }
    requestAnimationFrame(() => {
      const sc = activeScroller();
      if (sc) sc.scrollTo({ top: Math.max(0, headTop(h) - OUTLINE_MARGIN), behavior: "smooth" });
    });
  });

  // 键盘：← 折叠 / → 展开当前聚焦的标题
  outline.addEventListener("keydown", (e) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[data-i]");
    if (!a || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    const i = Number(a.dataset.i);
    if (!headTree.hasKids[i]) return;
    e.preventDefault();
    toggleHead(i, e.key === "ArrowRight");
  });

  // ---- 菜单状态与按文件状态 ----
  function reportMenuState(): void {
    void Session.setMenuState({ mode, editable: !readOnly && !huge, lossy: info.lossy, outline: outlineOn, statusbar: getSettings().statusBar }).catch(() => {});
  }
  function saveFileState(): void {
    clearTimeout(fsTimer);
    fsTimer = window.setTimeout(() => void FileState.set({ mode, outline: outlineOn, scroll: scrollRatio() }).catch(() => {}), 800);
  }

  // ---- 命令（菜单、快捷键、宿主共用一套 ID） ----
  const dedupe = new Deduper();
  function wys(fn: (c: ReturnType<typeof rich.editor.chain>) => unknown): void {
    if (mode !== "wysiwyg") return;
    fn(rich.editor.chain().focus());
  }
  const commands: Record<string, () => unknown> = {
    "mode-preview": () => setMode("preview"),
    "mode-wysiwyg": () => setMode("wysiwyg"),
    "mode-source": () => setMode("source"),
    "mode-split": () => setMode("split"),
    "toggle-edit": () => setMode(mode === "preview" ? (allowed(lastEdit) ? lastEdit : "source") : "preview"),
    find: () => openFind(false),
    replace: () => openFind(true),
    "find-next": () => findStep(1),
    "find-prev": () => findStep(-1),
    outline: () => {
      outlineOn = !outlineOn;
      renderOutline();
      renderStatus();
      reportMenuState();
      saveFileState();
    },
    statusbar: () => void Settings.set({ ...getSettings(), version: 1, statusBar: !getSettings().statusBar }),
    "zoom-in": () => setFontScale(1),
    "zoom-out": () => setFontScale(-1),
    "zoom-reset": () => setFontScale(0),
    "width-narrow": () => setWidth("narrow"),
    "width-medium": () => setWidth("medium"),
    "width-wide": () => setWidth("wide"),
    "width-full": () => setWidth("full"),
    undo: () => (mode === "wysiwyg" ? rich.editor.commands.undo() : source?.undo()),
    redo: () => (mode === "wysiwyg" ? rich.editor.commands.redo() : source?.redo()),
    "paste-plain": () => void pastePlain(),
    paragraph: () => wys((c) => c.setParagraph().run()),
    "bullet-list": () => wys((c) => c.toggleBulletList().run()),
    "ordered-list": () => wys((c) => c.toggleOrderedList().run()),
    "task-list": () => wys((c) => c.toggleBulletList().updateAttributes("listItem", { checked: false }).run()),
    blockquote: () => wys((c) => c.toggleBlockquote().run()),
    "code-block": () => wys((c) => c.toggleCodeBlock().run()),
    table: () => wys((c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()),
    "math-block": () => wys((c) => c.setCodeBlock({ language: MATH_BLOCK_LANGUAGE }).run()),
    hr: () => wys((c) => c.setHorizontalRule().run()),
    bold: () => wys((c) => c.toggleBold().run()),
    italic: () => wys((c) => c.toggleItalic().run()),
    strike: () => wys((c) => c.toggleStrike().run()),
    highlight: () => wys((c) => c.toggleHighlight().run()),
    "inline-code": () => wys((c) => c.toggleCode().run()),
    "clear-format": () => wys((c) => c.unsetAllMarks().run()),
    link: () => openLinkCreate(),
    "export-html": () => void doExport("html"),
    "export-pdf": () => void doExport("pdf"),
    print: () => void doExport("print"),
  };
  for (const n of [1, 2, 3, 4, 5, 6] as const) commands[`heading-${n}`] = () => wys((c) => c.toggleHeading({ level: n }).run());

  /** 焦点 / 按键目标在编辑器之外的文本输入处（查找栏、弹窗里的输入框） */
  function inTextField(el: EventTarget | null): boolean {
    return isTextField(el, [rich.editor.view.dom, source?.view.contentDOM]);
  }
  function runCommand(id: string, _from: string = "key"): void {
    const fn = commands[id];
    if (!fn || !dedupe.shouldRun(id)) return;
    if (FIELD_COMMANDS.has(id) && inTextField(document.activeElement)) {
      // 不作用于文档。撤销 / 重做交给输入框自己的撤销栈：菜单里的「撤销」是自定义项，
      // macOS 上 ⌘Z 由它接走，输入框本身收不到
      if (id === "undo" || id === "redo") document.execCommand(id);
      return;
    }
    void fn();
  }
  function setFontScale(dir: 1 | -1 | 0): void {
    void Settings.set({ ...getSettings(), version: 1, fontScale: stepFont(getSettings().fontScale, dir) });
  }
  function setWidth(w: string): void {
    void Settings.set({ ...getSettings(), version: 1, width: w });
  }
  async function pastePlain(): Promise<void> {
    const t1 = await host.readClipboardText();
    if (!t1) return;
    if (mode === "wysiwyg") {
      rich.editor.commands.focus();
      rich.insertPlainText(t1);
    } else source?.insert(t1);
  }
  function openLinkCreate(): void {
    if (mode !== "wysiwyg") return;
    const v = rich.editor.view;
    const { from, to } = v.state.selection;
    const a = v.coordsAtPos(from);
    const b = v.coordsAtPos(to);
    useLinkCreatePopupStore.getState().openPopup({
      text: v.state.doc.textBetween(from, to),
      rangeFrom: from,
      rangeTo: to,
      anchorRect: { top: a.top, left: a.left, bottom: b.bottom, right: b.right },
      showTextInput: from === to,
    });
  }
  // ---- 拼写检查（F5.11，默认关闭）：WebView 自带，写到两个编辑器的可编辑元素上 ----
  function applySpellcheck(): void {
    const on = String(!!getSettings().spellCheck);
    rich.editor.view.dom.setAttribute("spellcheck", on);
    source?.view.contentDOM.setAttribute("spellcheck", on);
  }

  // ---- 浮动格式栏（F5.3）：所见即所得中选中文字时出现 ----
  function scheduleToolbar(): void {
    cancelAnimationFrame(toolbarRaf);
    toolbarRaf = requestAnimationFrame(renderToolbar);
  }
  function renderCaretHint(): void {
    if (!caretHint) return;
    const v = rich.editor.view;
    const wysiwyg = mode === "wysiwyg" && v.editable;
    // 左侧标签只在编辑器有焦点时出现；底栏样式链在所见即所得中始终显示（失焦时保留最后的选区）
    const chain = caretHint.update(wysiwyg && v.hasFocus(), wysiwyg);
    const s = chain ? formatChainHtml(chain) : "";
    if (s === fmtText) return;
    fmtText = s;
    fmtTitle = chain ? t("光标处的格式：{chain}", { chain: [...(chain.blocks.length ? chain.blocks : [t("正文")]), ...chain.marks].join(" › ") }) : "";
    const el = status.querySelector<HTMLElement>(".lm-fmt");
    if (el) {
      el.innerHTML = s;
      el.title = fmtTitle;
    }
  }
  /** 样式链：块由外到内用 › 连接，行内格式并列用 · 连接；普通段落记作「正文」。文案全部来自 t()，不含文档内容 */
  function formatChainHtml(c: FormatChain): string {
    const sep = `<span class="sep" aria-hidden="true">›</span>`;
    const parts = (c.blocks.length ? c.blocks : [t("正文")]).map((b) => `<span>${b}</span>`);
    if (c.marks.length) parts.push(`<span class="marks">${c.marks.join(" · ")}</span>`);
    return parts.join(sep);
  }
  function renderToolbar(): void {
    renderCaretHint();
    const v = rich.editor.view;
    const sel = v.state.selection;
    const show = mode === "wysiwyg" && v.hasFocus() && !sel.empty && !(sel instanceof NodeSelection) && sel.$from.parent.inlineContent && sel.$from.parent.type.name !== "codeBlock";
    if (!show) {
      toolbar?.remove();
      toolbar = null;
      return;
    }
    if (!toolbar) {
      toolbar = document.createElement("div");
      toolbar.className = "lm-fmtbar";
      toolbar.setAttribute("role", "toolbar");
      toolbar.setAttribute("aria-label", t("格式"));
      const items: Array<[string, string, string]> = [
        ["bold", "<b>B</b>", t("加粗")], ["italic", "<i>I</i>", t("斜体")], ["strike", "<s>S</s>", t("删除线")],
        ["highlight", "<mark>H</mark>", t("高亮")],
        ["inline-code", "&lt;/&gt;", t("行内代码")], ["link", "🔗", t("链接")],
        ["heading-1", "H1", t("标题 1")], ["heading-2", "H2", t("标题 2")], ["heading-3", "H3", t("标题 3")], ["paragraph", "¶", t("正文")],
      ];
      toolbar.innerHTML = items.map(([id, label, title]) => `<button data-cmd="${id}" title="${title}" aria-label="${title}">${label}</button>`).join("");
      toolbar.addEventListener("mousedown", (e) => e.preventDefault()); // 保持选区
      toolbar.addEventListener("click", (e) => {
        const id = (e.target as HTMLElement).closest<HTMLElement>("[data-cmd]")?.dataset.cmd;
        if (id) runCommand(id);
      });
      document.body.appendChild(toolbar);
    }
    const a = v.coordsAtPos(sel.from);
    const b = v.coordsAtPos(sel.to);
    const w = toolbar.offsetWidth || 300;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, (a.left + b.right) / 2 - w / 2));
    const top = a.top > 60 ? a.top - 42 : b.bottom + 8;
    toolbar.style.left = `${left}px`;
    toolbar.style.top = `${top}px`;
    toolbar.querySelectorAll<HTMLButtonElement>("[data-cmd]").forEach((btn) => {
      const id = btn.dataset.cmd!;
      const mark = { bold: "bold", italic: "italic", strike: "strike", highlight: "highlight", "inline-code": "code", link: "link" }[id];
      const on = mark ? rich.editor.isActive(mark) : id.startsWith("heading-") ? rich.editor.isActive("heading", { level: Number(id.slice(8)) }) : false;
      btn.setAttribute("aria-pressed", String(on));
    });
  }
  richScroll.addEventListener("scroll", () => {
    imagePopup?.close();
    if (toolbar) renderToolbar();
  }, { passive: true });
  rich.editor.on("blur", () => setTimeout(renderToolbar, 0));
  rich.editor.on("focus", scheduleToolbar);
  caretHint = new CaretHint(richScroll, rich.editor);
  imagePopup = new ImagePopup(rich.editor, () => mode === "wysiwyg" && Date.now() - previewDblEnterAt > 400);
  bindHostPopups({ openMediaPopup: (req) => imagePopup?.open(req) });
  // 图片加载、字号、窗口与大纲开合都会挪动正文：重新定位块标签
  const caretResize = new ResizeObserver(scheduleToolbar);
  caretResize.observe(richScroll);
  caretResize.observe(rich.editor.view.dom);

  // ---- 网络图片（F6.2）：关闭加载时，点击单张图片由 Go 下载后显示 ----
  richScroll.addEventListener("click", async (e) => {
    const img = (e.target as HTMLElement).closest("img");
    if (!img || getSettings().networkImages) return;
    const src = img.getAttribute("src") ?? "";
    if (!/^https?:/i.test(src) || img.dataset.lmLoaded) return;
    e.preventDefault();
    try {
      const blob = await host.fetchImage(src);
      img.dataset.lmLoaded = "1";
      img.src = URL.createObjectURL(blob);
    } catch (err) {
      showBanner({ key: "netimg", kind: "warn", title: t("这张网络图片没有加载"), detail: errorText(err), actions: [], closable: true });
    }
  });

  // ---- 导出与打印（F8） ----
  function exportOptions(kind: "html" | "pdf"): Promise<{ embed: boolean; paper: string } | null> {
    return new Promise((resolve) => {
      const dlg = document.createElement("dialog");
      dlg.className = "lm-dialog";
      dlg.innerHTML = kind === "html"
        ? `<form method="dialog"><h3>${t("导出 HTML")}</h3><fieldset><legend>${t("本地图片")}</legend>
            <label><input type="radio" name="img" value="embed" checked> ${t("内嵌到文件中")}</label>
            <label><input type="radio" name="img" value="rel"> ${t("保留相对路径")}</label></fieldset>
            <div class="acts"><button value="cancel" class="lm-btn">${t("取消")}</button><button value="ok" class="lm-btn primary">${t("导出…")}</button></div></form>`
        : `<form method="dialog"><h3>${t("导出 PDF")}</h3><fieldset><legend>${t("纸张")}</legend>
            <label><input type="radio" name="paper" value="a4" checked> A4</label>
            <label><input type="radio" name="paper" value="letter"> Letter</label></fieldset>
            <div class="acts"><button value="cancel" class="lm-btn">${t("取消")}</button><button value="ok" class="lm-btn primary">${t("导出…")}</button></div></form>`;
      document.body.appendChild(dlg);
      dlg.addEventListener("close", () => {
        const f = new FormData(dlg.querySelector("form")!);
        resolve(dlg.returnValue === "ok" ? { embed: f.get("img") !== "rel", paper: String(f.get("paper") ?? "a4") } : null);
        dlg.remove();
      });
      dlg.showModal();
    });
  }
  async function doExport(kind: "html" | "pdf" | "print"): Promise<void> {
    const opts = kind === "print" ? { embed: true, paper: "a4" } : await exportOptions(kind);
    if (!opts) return;
    await sync.push();
    // 源码 / 分屏中有改动：先让渲染视图跟上
    if (source && source.text !== sourceEntry) {
      rich.load(source.text);
      sourceEntry = source.text;
    }
    const root = app.querySelector<HTMLElement>(".lm-rich .tiptap-editor:not(.lm-split-preview) .ProseMirror")!;
    const base = info.assetBase;
    const title = (state?.name ?? info.name).replace(/\.(md|markdown|mdown|mkd|txt)$/i, "");
    try {
      // 图片、行内公式只在接近视口时才渲染（vmark #1565）：没滚动到的图片 src 为空。导出读的是 DOM，
      // 先把延迟的渲染全部跑完并等图片载入（每张最多等 LOAD_SETTLE_TIMEOUT_MS）
      await flushNearViewport(root);
      const html = await buildExportHtml(root, {
        title,
        embedImages: opts.embed,
        // 关闭「加载网络图片」时，PDF 与打印不加载网络图片（第 3.5、7 节）。导出的 HTML 文件保留原地址：
        // 它之后由用户的浏览器打开，不是本应用的网络请求
        blockRemoteImages: kind !== "html" && !getSettings().networkImages,
        originalSrc: (img) => {
          const s0 = img.getAttribute("src") ?? "";
          return s0.startsWith(base) ? decodeURIComponent(s0.slice(base.length)) : null;
        },
      });
      const out = kind === "html" ? await Export.html(html, title) : kind === "pdf" ? await Export.pdf(html, title, opts.paper) : (await Export.print(html), "");
      if (out) flash(t("已导出"));
    } catch (err) {
      showBanner({ key: "exportfail", kind: "danger", title: t("导出失败"), detail: errorText(err), actions: [], closable: true });
    }
  }

  // 快捷键（捕获阶段先于编辑器键位；组字中不触发，NF9）
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape" && imagePopup?.isOpen) {
        e.preventDefault();
        imagePopup.close();
        rich.editor.commands.focus();
        return;
      }
      if (e.key === "Escape" && findState().isOpen) {
        e.preventDefault();
        closeFind();
        return;
      }
      const id = commandForKey(e, isMac, isWindows);
      if (!id || !commands[id]) return;
      // 输入框里的格式、粘贴为纯文本等按键交给输入框自己处理；原生菜单随后发来的同一命令由 runCommand 忽略。
      // 撤销 / 重做由 runCommand 交给输入框的撤销栈，这里仍拦下，避免原生默认行为再撤销一次
      if (FIELD_COMMANDS.has(id) && id !== "undo" && id !== "redo" && inTextField(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      runCommand(id);
    },
    true,
  );

  // ---- 点击 ----
  app.addEventListener("click", (e) => {
    const el = e.target as HTMLElement;
    const m = el.closest<HTMLElement>("[data-mode]");
    if (m && status.contains(m)) return void setMode(m.dataset.mode as Mode);
    const act = el.closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act) {
      e.preventDefault();
      if (act === "swap") {
        swapped = !swapped;
        main.classList.toggle("lm-swapped", swapped);
      } else if (act === "find-close") closeFind();
      else if (act === "find-next") findStep(1);
      else if (act === "find-prev") findStep(-1);
      else if (act === "find-toggle-replace") {
        findReplace = !findReplace;
        renderFind();
      } else if (act === "replace-one") replaceOne();
      else if (act === "replace-all") replaceAll();
      else if (act === "outline") runCommand("outline");
      else if (act === "mode-wysiwyg") void setMode("wysiwyg");
      return;
    }
    const opt = el.closest<HTMLElement>(".lm-opt")?.dataset.opt as "caseSensitive" | "wholeWord" | "useRegex" | undefined;
    if (opt) setFind({ [opt]: !findState()[opt], currentIndex: -1 });
    // 预览中点击链接：直接打开（所见即所得中由 vmark 的 ⌘ 点击处理，F5.5）
    const a = el.closest<HTMLAnchorElement>(".lm-rich a[href]");
    if (a && (mode === "preview" || mode === "split") && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      const href = a.getAttribute("href")!;
      if (href.startsWith("#")) document.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView({ behavior: "smooth" });
      else void host.openLink(href);
    }
  });
  // F3.8：预览中双击正文进入所见即所得，光标落在双击处。
  // 在第二次按下时切换，而不是等 dblclick：浏览器在这次按下后选中词，ProseMirror 同步选区时插件可能重绘被点中的
  // 文字节点，WebKit 随后就不再派发 click / dblclick（曾经只有双击空白处才进得去）。阻止默认行为也不会留下选中的词。
  richScroll.addEventListener("mousedown", (e) => {
    if (e.detail !== 2 || e.button !== 0 || mode !== "preview" || !allowed("wysiwyg")) return;
    if (e.target === richScroll && e.offsetX >= richScroll.clientWidth) return; // 滚动条
    // 内嵌 HTML 有自己的双击（切到源码，HtmlNodeView）
    if ((e.target as HTMLElement).closest(".html-preview-block, .html-preview-inline")) return;
    e.preventDefault();
    previewDblEnterAt = Date.now();
    const pos = rich.editor.view.posAtCoords({ left: e.clientX, top: e.clientY });
    void setMode("wysiwyg").then(() => {
      if (pos) rich.editor.chain().focus().setTextSelection(pos.pos).run();
    });
  });

  // ---- 图片与文件的粘贴、拖入（F6.3–F6.5） ----
  /** Markdown 链接 / 图片地址：空格写成 %20。 */
  const mdDest = (rel: string) => rel.replace(/ /g, "%20");
  async function insertImage(rel: string): Promise<void> {
    const md = `![](${mdDest(rel)})`;
    if (mode === "wysiwyg") rich.editor.chain().focus().insertContent({ type: "image", attrs: { src: rel, alt: "" } }).run();
    else if (source) source.insert(md);
  }
  function insertLink(name: string, rel: string): void {
    if (mode === "wysiwyg") rich.editor.chain().focus().insertContent({ type: "text", text: name, marks: [{ type: "link", attrs: { href: rel } }] }).run();
    else source?.insert(`[${name.replace(/[[\]\\]/g, "\\$&")}](${mdDest(rel)})`);
  }
  /** 依次插入落盘后的文件：图片插入图片，其他文件插入链接；没有落盘的（ref 为空）汇总提示。 */
  async function insertFiles(items: PastedFile[], skippedDetail: string): Promise<void> {
    const skipped: string[] = [];
    for (const it of items) {
      if (!it.ref) skipped.push(it.name);
      else if (it.image) await insertImage(it.ref);
      else insertLink(it.name, it.ref);
    }
    if (skipped.length) {
      const names = new Intl.ListFormat(isEnglish() ? "en" : "zh-CN").format(skipped.slice(0, 3)) + (skipped.length > 3 ? "…" : "");
      showBanner({ key: "dropskip", kind: "warn", title: t("{n} 个文件没有插入", { n: skipped.length }),
        detail: skippedDetail.replace("{names}", names), actions: [], closable: true });
    } else hideBanner("dropskip");
  }
  function needSave(): void {
    showBanner({ key: "needsave", kind: "info", title: t("请先保存文档，再插入图片"), detail: t("图片会存到文档旁边的文件夹里，未命名文档还没有位置。"),
      actions: [{ label: t("存储…"), primary: true, run: () => Session.saveAs() }], closable: true });
  }
  /** 拖入的图片和文件不能插入时（只读、预览）说明原因；能插入时返回 false。 */
  function cannotInsert(): boolean {
    if (readOnly || huge) {
      showBanner({ key: "drop", kind: "info", title: t("只读文件不能插入图片或链接"), actions: [], closable: true });
      return true;
    }
    if (mode === "preview") {
      showBanner({ key: "drop", kind: "info", title: t("预览模式下不能插入图片或文件"), detail: t("进入编辑后再拖进来。"),
        actions: [{ label: t("进入编辑"), primary: true, run: () => runCommand("toggle-edit") }], closable: true });
      return true;
    }
    return false;
  }

  /**
   * 粘贴文件：访达 / 资源管理器里复制的文件由 Go 侧从系统剪贴板读出全部路径（WebView 只给页面第一个文件，
   * 也不给路径）；剪贴板里没有文件路径时（截图、网页里复制的图片），把 WebView 给的文件内容逐个传过去。
   */
  async function pasteFiles(files: File[]): Promise<void> {
    if (!state?.path) return needSave();
    try {
      let items = await Assets.pasteFiles();
      let lastErr: unknown = null;
      if (!items.length) {
        items = [];
        for (const f of files) {
          try {
            items.push(await Assets.saveFile(f.name, toBase64(new Uint8Array(await f.arrayBuffer()))));
          } catch (err) {
            if (isNeedSave(err)) return needSave();
            lastErr = err;
            items.push({ name: f.name, ref: "", image: false });
          }
        }
      }
      // 只有一个文件且失败：直接说明原因（例如图片格式不支持）
      if (lastErr && items.length === 1) {
        const image = files[0]?.type.startsWith("image/");
        showBanner({ key: "imgfail", kind: "danger", title: image ? t("图片没有保存") : t("文件没有保存"), detail: errorText(lastErr), actions: [], closable: true });
        return;
      }
      hideBanner("imgfail");
      await insertFiles(items, t("{names}：无法读取、是文件夹、超过 50 MB，或图片格式不支持。"));
    } catch (err) {
      if (isNeedSave(err)) needSave();
      else showBanner({ key: "imgfail", kind: "danger", title: t("粘贴的文件没有插入"), detail: errorText(err), actions: [], closable: true });
    }
  }

  /**
   * 粘贴文本：内容里引用的本地图片复制到本文档的图片目录（editor/pasteAssets.ts）。所见即所得由插件在插入后改写；
   * 源码模式在这里改写文本后再插入，没有要导入的引用时照常粘贴。
   */
  function pasteText(e: ClipboardEvent, dt: DataTransfer): void {
    const srcDoc = dt.getData(LITEMD_DOC_TYPE);
    const curDir = dirOf(state?.path);
    const importRefs = (refs: string[]) => Assets.importRefs(srcDoc, refs);
    const onError = (err: unknown) =>
      showBanner({ key: "imgfail", kind: "danger", title: t("粘贴内容里的图片没有复制"), detail: errorText(err), actions: [], closable: true });
    if (mode === "wysiwyg") {
      notePaste({ srcDoc, curDir, importRefs, onError });
      return;
    }
    const editor = source;
    const text = dt.getData("text/plain");
    const spans = findMarkdownImageRefs(text).filter((sp) => needsImport(sp.ref, srcDoc, curDir));
    if (!editor || !spans.length) return;
    e.preventDefault();
    e.stopPropagation();
    void (async () => {
      let out = text;
      try {
        const refs = [...new Set(spans.map((sp) => sp.ref))];
        const res = await importRefs(refs);
        out = rewriteMarkdownRefs(text, spans, new Map(refs.map((r, i) => [r, res[i] ?? ""])));
      } catch (err) {
        onError(err);
      }
      editor.insert(out);
    })();
  }

  app.addEventListener(
    "paste",
    (e) => {
      if (mode === "preview" || readOnly || huge) return;
      const dt = e.clipboardData;
      if (!dt) return;
      if (dt.files.length) {
        e.preventDefault();
        e.stopPropagation();
        void pasteFiles([...dt.files]);
        return;
      }
      pasteText(e, dt);
    },
    true,
  );
  // 复制 / 剪切时附上本文档路径，粘贴到别的文档时据此找到相对路径引用的图片。只能在编辑器自己写剪贴板
  // （ProseMirror、CodeMirror 都会 preventDefault）之后追加，所以挂在冒泡阶段。
  // 从预览 / 所见即所得复制时，另备一份给 Word 等文字处理软件用的 HTML（wordCopy.ts）。
  for (const type of ["copy", "cut"] as const) {
    app.addEventListener(type, (e) => {
      if (!e.defaultPrevented || !e.clipboardData) return;
      if (state?.path) e.clipboardData.setData(LITEMD_DOC_TYPE, state.path);
      const target = e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement;
      if (target?.closest(".ProseMirror") && !target.closest(".cm-editor")) void afterRichCopy(e.clipboardData);
    });
  }
  onFileDrop(async ({ paths }) => {
    // Markdown 与 .txt 由 Go 侧在新窗口打开（F1.4，main.go 的 newDocWindow），不插入
    const files = paths.filter((p) => !DOC_FILE.test(p));
    if (!files.length || cannotInsert()) return;
    hideBanner("drop");
    try {
      const rels = await Assets.importDropped(files);
      const items = rels.map((ref, i) => ({ name: files[i]!.split(/[\\/]/).pop()!, ref, image: IMAGE_FILE.test(files[i]!) }));
      await insertFiles(items, t("{names}：不是图片、无法读取，或超过 50 MB。"));
    } catch (err) {
      if (isNeedSave(err)) needSave();
      else showBanner({ key: "imgfail", kind: "danger", title: t("拖入的文件没有插入"), detail: errorText(err), actions: [], closable: true });
    }
  });

  // ---- 启动 ----
  performance.mark("lm:editor");
  await setMode(mode, true);
  performance.mark("lm:mode");
  renderBanners();
  renderStatus();
  if (mode === "wysiwyg" && info.untitled) rich.editor.commands.focus();

  applySpellcheck();

  window.__litemd = {
    page: "doc", info, sync, rich, readyAt: performance.timeOrigin + performance.now(),
    mode: () => mode, setMode, text: () => currentText(), source: () => source, state: () => state,
    run: (id: string) => runCommand(id), banners: () => banners.map((b) => b.key),
    exportHtml: () => buildExportHtml(app.querySelector<HTMLElement>(".lm-rich .tiptap-editor:not(.lm-split-preview) .ProseMirror")!, { title: "t", embedImages: true }),
  };
}

function initialMode(info: ReadyInfo, s: PageSettings, remembered: Mode | ""): Mode {
  if (info.lossy) return "preview";
  if (info.size > LARGE) return "source";
  if (info.untitled) return "wysiwyg"; // 新建的空文档直接可写
  let m: Mode = s.defaultMode === "remember" ? remembered || "preview" : (s.defaultMode as Mode);
  if (!MODES.includes(m)) m = "preview";
  if (info.readOnly && (m === "wysiwyg" || m === "split")) m = "preview";
  return m;
}

/** F6.2：关闭「加载网络图片」时追加一条不含 http(s) 的 img-src CSP（多条 CSP 取交集，第 7 节）。 */
function applyNetworkImagePolicy(s: PageSettings): void {
  if (s.networkImages) return;
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = "img-src 'self' mygo: lmasset: http://lmasset.localhost http://mygo.localhost data: blob:";
  document.head.appendChild(meta);
}

declare global {
  interface Window {
    __litemd?: Record<string, unknown>;
  }
}

// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { WysiwygEditor } from "../editor/wysiwyg";
import { blockChain, blockLabel, inlineMarks, selectionBlockChain } from "./caretFormat";
import { setSettings } from "../settings/store";

const editors: WysiwygEditor[] = [];
beforeAll(() => setSettings({ language: "zh-Hans" })); // 断言用中文文案
afterEach(() => {
  for (const ed of editors.splice(0)) ed.editor.destroy();
  document.body.innerHTML = "";
});

/** 载入文档，把光标放到第一处 needle 的开头，返回光标处的块标签与行内格式。 */
function at(text: string, needle: string) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const ed = new WysiwygEditor({ element: el, text, editable: true });
  editors.push(ed);
  const { state } = ed.editor.view;
  let pos = -1;
  state.doc.descendants((node, p) => {
    if (pos >= 0 || !node.isText) return pos < 0;
    const i = node.text!.indexOf(needle);
    if (i >= 0) pos = p + i + 1; // 放进文字内部，行内格式按两侧都生效判断
    return false;
  });
  expect(pos).toBeGreaterThan(0);
  ed.editor.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, pos)));
  const $head = ed.editor.state.selection.$head;
  return { block: blockLabel($head)?.label ?? null, chain: blockChain($head).map((b) => b.label), marks: inlineMarks(ed.editor) };
}

describe("光标格式轻提示", () => {
  it("标题显示级别，普通段落不显示", () => {
    expect(at("# 一级\n\n正文", "一级").block).toBe("H1");
    expect(at("### 三级标题", "三级").block).toBe("H3");
    expect(at("###### 六级", "六级").block).toBe("H6");
    expect(at("# 标题\n\n正文段落", "正文").block).toBeNull();
  });

  it("主要块类型取最内层", () => {
    expect(at("> 引用里的话", "引用").block).toBe("引用");
    expect(at("- 无序项", "无序").block).toBe("无序列表");
    expect(at("1. 有序项", "有序").block).toBe("有序列表");
    expect(at("- [ ] 待办项", "待办").block).toBe("任务列表");
    expect(at("> - 引用中的列表", "列表").block).toBe("无序列表");
    expect(at("- > 列表中的引用", "引用").block).toBe("引用");
    expect(at("> ## 引用中的标题", "标题").block).toBe("H2");
    expect(at("```js\nconst abc = 1;\n```", "abc").block).toBe("代码块");
    expect(at("| 表头 | B |\n| --- | --- |\n| 单元 | 2 |", "单元").block).toBe("表格");
  });

  it("样式链由外到内列出全部块层级", () => {
    expect(at("正文", "正文").chain).toEqual([]);
    expect(at("## 标题", "标题").chain).toEqual(["H2"]);
    expect(at("> - 引用中的列表", "列表").chain).toEqual(["引用", "无序列表"]);
    expect(at("- 外层\n  1. 内层项", "内层").chain).toEqual(["无序列表", "有序列表"]);
    expect(at("> ## 引用中的标题", "标题").chain).toEqual(["引用", "H2"]);
    expect(at("- | 表头 | B |\n  | --- | --- |\n  | 单元 | 2 |", "单元").chain).toEqual(["无序列表", "表格"]);
  });

  it("行内格式按固定顺序列出", () => {
    expect(at("普通**加粗文字**普通", "粗文").marks).toEqual(["加粗"]);
    expect(at("一段 ***粗斜体字*** 结束", "斜体").marks).toEqual(["加粗", "斜体"]);
    expect(at("一段 ==**高亮加粗**== 结束", "亮加").marks).toEqual(["加粗", "高亮"]);
    expect(at("见 [链接文字](https://example.com) 结束", "接文").marks).toEqual(["链接"]);
    expect(at("用 `inline` 代码", "nli").marks).toEqual(["行内代码"]);
    expect(at("~~删掉的字~~", "掉的").marks).toEqual(["删除线"]);
    expect(at("纯文本", "文本").marks).toEqual([]);
  });

  it("选中分隔线和图片时，样式链包含节点类型", () => {
    const selectNode = (text: string, typeName: string) => {
      const el = document.createElement("div");
      document.body.appendChild(el);
      const ed = new WysiwygEditor({ element: el, text, editable: true });
      editors.push(ed);
      const { state } = ed.editor.view;
      let pos = -1;
      state.doc.descendants((node, p) => {
        if (pos < 0 && node.type.name === typeName) {
          pos = p;
          return false;
        }
        return pos < 0;
      });
      expect(pos).toBeGreaterThanOrEqual(0);
      ed.editor.view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, pos)));
      return selectionBlockChain(ed.editor.state.selection);
    };

    expect(selectNode("上文\n\n---\n\n下文", "horizontalRule")).toEqual(["分隔线"]);
    expect(selectNode("> ---", "horizontalRule")).toEqual(["引用", "分隔线"]);
    expect(selectNode("![图](a.png)", "block_image")).toEqual(["图片"]);
    expect(selectNode("- ![图](a.png)", "block_image")).toEqual(["无序列表", "图片"]);
    expect(selectNode("文字 ![图](a.png) 文字", "image")).toEqual(["图片"]);
    expect(selectNode("> 文字 ![图](a.png) 文字", "image")).toEqual(["引用", "图片"]);
  });
});

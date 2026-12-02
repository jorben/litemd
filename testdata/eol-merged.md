# Heading level 1

## Heading level 2

### Heading level 3

#### Heading level 4

##### Heading level 5

###### Heading level 6

A paragraph with **bold**, *italic*, ~~strikethrough~~, and `inline code`.

Nested emphasis: **bold with *italic* inside** and *italic with **bold** inside*.

A [regular link](https://example.com) and an autolink <https://example.com>.

A line with a hard break at the end,\
continued on the next line.

---

The end.

- Bullet one
- Bullet two
  - Nested bullet
  - Another nested
    - Deeper still
- Bullet three

1. Ordered one
2. Ordered two
3. Ordered three

7. Ordered with a start offset
8. Second item

- [ ] Unchecked task
- [x] Checked task
- [ ] Task with **bold** and a [link](https://example.com)

- Loose list item one

- Loose list item two

A fenced JavaScript block:

```js
function greet(name) {
  return `Hello, ${name}!`;
}
```

A fenced Rust block:

```rust
fn main() {
    println!("Hello, world!");
}
```

A fence with no language:

```
plain preformatted text
  indented line
```

Inline code with a backtick inside: `` a ` b ``.

| Left | Center | Right |
| :--- | :----: | ----: |
| a | b | c |
| longer cell | mid | 42 |

| Default | Alignment |
| --- | --- |
| one | two |
| three | four |

> A simple blockquote.
>
> With a second paragraph.

> Nested blockquote:
>
> > inner level
> > still inner

> [!NOTE]
> Highlights information that users should take into account.

> [!TIP]
> Optional information to help a user be more successful.

> [!IMPORTANT]
> Crucial information necessary for users to succeed.

> [!WARNING]
> Critical content demanding immediate attention.

> [!CAUTION]
> Negative potential consequences of an action.

An inline [link](https://example.com/path) and an autolink <https://example.com>.

A reference-style [link][ref] pointing to a definition.

An inline image: ![alt text](https://example.com/image.png "a title").

A standalone block image:

![diagram](https://example.com/diagram.svg)

[ref]: https://example.com/reference

Inline math $E = mc^2$ appears mid-sentence.

A display block:

$$
\int_0^\infty e^{-x} \, dx = 1
$$

Another inline example: the sum $\sum_{i=1}^{n} i = \frac{n(n+1)}{2}$.

Here is a statement that needs a citation.[^1]

A second claim references another note.[^longer]

[^1]: The first footnote definition.

[^longer]: A footnote with a longer label and **bold** content.

---
title: Characterization Fixture
tags:
  - markdown
  - roundtrip
draft: false
---

# Body after frontmatter

The frontmatter block above must survive the round-trip unchanged.

<details>
<summary>Click to expand</summary>

Hidden content with **bold** text and a [link](https://example.com).

- a list item
- another item

</details>

# 中文标题

这是一段中文文本，混合了 English words 和数字 123。

CJK 与拉丁文之间的空格 — 破折号两侧留空格，是 VMark 的排版约定。

一个列表：

- 第一项
- 第二项：包含**加粗**与*斜体*
- 第三项：一个[链接](https://example.com)

> 引用块中的中文内容。

Backslash escapes: \*not italic\*, \`not code\`, and \[not a link\].

A wiki link to [[PageName]] and an aliased one [[Target Page|shown text]].

Highlighted ==important== text, subscript H~2~O, and superscript x^2^.

Inline HTML like <kbd>Ctrl</kbd> mid-sentence.

<div class="raw-html-block">
  A raw HTML block.
</div>

A paragraph followed by many blank lines.




The last paragraph after the blank-line run.

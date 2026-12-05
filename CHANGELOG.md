# Changelog
All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.5] - 2026-12-05
### :sparkles: New Features
- [`d09f1b4`](https://github.com/jorben/litemd/commit/d09f1b4e79f3b911dcb2a3f9df5898bca9f967d9) - **outline**: ✨ Add collapsible headings and caret-following outline *(commit by [@jorben](https://github.com/jorben))*

### :bug: Bug Fixes
- [`4ed7acb`](https://github.com/jorben/litemd/commit/4ed7acbf2765c1a8baf6b97283a349a8e96912f4) - **editor**: 🐛 Keep headings when IME input replaces their text *(commit by [@jorben](https://github.com/jorben))*
- [`4f5de8f`](https://github.com/jorben/litemd/commit/4f5de8f5609b7756e136ed4be4d5c84977a7f03b) - **editor**: 🐛 Copy pasted files and images into the assets folder *(commit by [@jorben](https://github.com/jorben))*
- [`d016ec8`](https://github.com/jorben/litemd/commit/d016ec86a62de16a7382255cd44e1d7d1ee441f7) - **export**: 🐛 Embed every image when exporting PDF/HTML *(commit by [@jorben](https://github.com/jorben))*
- [`ac99c3a`](https://github.com/jorben/litemd/commit/ac99c3ac9d8ed1ab6525637899b512b90275fc85) - **editor**: 🐛 Show inline images with relative paths *(commit by [@jorben](https://github.com/jorben))*


## [0.1.4] - 2026-12-02
### :sparkles: New Features
- [`e768a64`](https://github.com/jorben/litemd/commit/e768a64dd518fe032402071cdad2fcad4ff6cc4c) - **shell**: ✨ Show the full format chain in the status bar *(commit by [@jorben](https://github.com/jorben))*
- [`4cacd8a`](https://github.com/jorben/litemd/commit/4cacd8a27e364d78a78ac5f32c8f39d4e1f3f63b) - **editor**: ✨ Support ==highlight== in preview and WYSIWYG *(commit by [@jorben](https://github.com/jorben))*
- [`b50d6b6`](https://github.com/jorben/litemd/commit/b50d6b67e53eff1344aca707d48b096bcb334f3d) - **editor**: ✨ Add row and column grips to tables *(commit by [@jorben](https://github.com/jorben))*
- [`9aef63c`](https://github.com/jorben/litemd/commit/9aef63c8f9c0cdaf023c811e35b74795cebacf68) - **editor**: ✨ Make tables full width by default *(commit by [@jorben](https://github.com/jorben))*
- [`1f5bb36`](https://github.com/jorben/litemd/commit/1f5bb361ff06dac624403b4ea9f8bb2bc8b92bb7) - **editor**: ✨ Support fenced container alert blocks *(commit by [@jorben](https://github.com/jorben))*
- [`3ac6bb9`](https://github.com/jorben/litemd/commit/3ac6bb924068e11a473d5827409dfcea432f227a) - **editor**: ✨ Allow switching alert block types in WYSIWYG *(commit by [@jorben](https://github.com/jorben))*

### :bug: Bug Fixes
- [`838fdd9`](https://github.com/jorben/litemd/commit/838fdd97c0656e59781753076b26c2054a254a03) - **editor**: 🐛 Make images and horizontal rules selectable and editable *(commit by [@jorben](https://github.com/jorben))*
- [`2969096`](https://github.com/jorben/litemd/commit/2969096b9ca04cbf604bcaae481cff47987f7d65) - **editor**: 🐛 Load the menu surface styles for context menus *(commit by [@jorben](https://github.com/jorben))*
- [`8980944`](https://github.com/jorben/litemd/commit/89809448f231ce0a9706c683f994c9be13a6649c) - **editor**: 🐛 Keep table headers from growing on click in preview *(commit by [@jorben](https://github.com/jorben))*
- [`32ac443`](https://github.com/jorben/litemd/commit/32ac4434543b9377975a2f1b037e091d198de737) - **editor**: 🐛 Select math blocks and edit inline math in WYSIWYG *(commit by [@jorben](https://github.com/jorben))*
- [`cdda74d`](https://github.com/jorben/litemd/commit/cdda74d3b18e9fe37ecd6fcc26b3fa4bcf6df98f) - **editor**: 🐛 Stop painting the page when selecting math blocks *(commit by [@jorben](https://github.com/jorben))*

### :wrench: Chores
- [`92c562a`](https://github.com/jorben/litemd/commit/92c562a24589942eacbf60aac48c8a16ae383588) - **testdata**: 🔧 Add the merged EOL corpus fixture *(commit by [@jorben](https://github.com/jorben))*


## [0.1.3] - 2026-12-01
### :sparkles: New Features
- [`35a8ca9`](https://github.com/jorben/litemd/commit/35a8ca9762977800e53a0b1d8635e0e09ba7329e) - **start**: ✨ Offer to make LiteMd the default Markdown app
- [`8479a14`](https://github.com/jorben/litemd/commit/8479a14b9d58b44dae68d14778783fa6e93caee0) - **update**: ✨ Add opt-in beta update channel *(commit by [@jorben](https://github.com/jorben))*

### :bug: Bug Fixes
- [`68a69b1`](https://github.com/jorben/litemd/commit/68a69b1746fd8374283118d53c46eaf6eeb6e14d) - **editor**: 🐛 Align WYSIWYG newline behavior with Markdown semantics *(commit by [@jorben](https://github.com/jorben))*
- [`f09c76c`](https://github.com/jorben/litemd/commit/f09c76c003a56cc0c0e07253ccda1e3615dce0a9) - **keys**: 🐛 Let AltGr type characters on Windows *(commit by [@jorben](https://github.com/jorben))*
- [`2576fd3`](https://github.com/jorben/litemd/commit/2576fd32231de3714ef1273b84a56fb74aaec14b) - **session**: 🐛 Don't show the recovery banner on duplicates *(commit by [@jorben](https://github.com/jorben))*
- [`42b5e7c`](https://github.com/jorben/litemd/commit/42b5e7c1f3235083017e03230d7d942a110d6d65) - **assets**: 🐛 Validate the custom image folder and explain image errors *(commit by [@jorben](https://github.com/jorben))*
- [`a92587c`](https://github.com/jorben/litemd/commit/a92587ca573f498f7efa88827888d4e63280618e) - **shell**: 🐛 Open Markdown files dropped onto a document window *(commit by [@jorben](https://github.com/jorben))*
- [`d028673`](https://github.com/jorben/litemd/commit/d028673efc064cb11de7e73e6cf6bcf9a17a5892) - **find**: 🐛 Say read-only files are find-only in the replace bar *(commit by [@jorben](https://github.com/jorben))*
- [`f9c714b`](https://github.com/jorben/litemd/commit/f9c714b4d5d20ac11c97fb42a663b544c99125ec) - **update**: 🐛 Report failed downloads from manual update checks *(commit by [@jorben](https://github.com/jorben))*
- [`6fddd4b`](https://github.com/jorben/litemd/commit/6fddd4b323d0bd229c9881c9ed6f3ef30599cbb7) - **editor**: 🐛 Clear block formatting before joining on Backspace *(commit by [@jorben](https://github.com/jorben))*
- [`8d77986`](https://github.com/jorben/litemd/commit/8d77986af04b78a3c44177a7d4494c2814116c81) - **shell**: 🐛 Leave space below the last line in rich views *(commit by [@jorben](https://github.com/jorben))*

### :recycle: Refactors
- [`ffc5cac`](https://github.com/jorben/litemd/commit/ffc5cac69cd57b66edc9cad4674678f035a09c69) - **settings**: ♻️ Move update settings to the About tab *(commit by [@jorben](https://github.com/jorben))*

### :white_check_mark: Tests
- [`b57d722`](https://github.com/jorben/litemd/commit/b57d72211e46b47bbf327da7b1a69b385f641e3d) - **fidelity**: ✅ Give the writeback corpus test a 180 s timeout
- [`70ea0d9`](https://github.com/jorben/litemd/commit/70ea0d9deff6e316ca118a9cd8607def387f634a) - **fidelity**: ✅ Run corpus tests under a 180 s timeout *(commit by [@jorben](https://github.com/jorben))*


## [0.1.2] - 2026-11-24
### :sparkles: New Features
- [`35a8ca9`](https://github.com/jorben/litemd/commit/35a8ca9762977800e53a0b1d8635e0e09ba7329e) - **start**: ✨ Offer to make LiteMd the default Markdown app

### :white_check_mark: Tests
- [`b57d722`](https://github.com/jorben/litemd/commit/b57d72211e46b47bbf327da7b1a69b385f641e3d) - **fidelity**: ✅ Give the writeback corpus test a 180 s timeout
- [`4d13840`](https://github.com/jorben/litemd/commit/4d1384038f12ca082d6c3f6b1cad490efdd1e642) - **fidelity**: ✅ Run corpus tests under a 180 s timeout *(commit by [@jorben](https://github.com/jorben))*


## [v0.1.1] - 2026-11-15
### :sparkles: New Features
- [`b0f118e`](https://github.com/jorben/litemd/commit/b0f118e7c421af7e5e42ea3f3158af24365d0ade) - **website**: ✨ Add bilingual landing page and GitHub Pages deployment *(commit by [@jorben](https://github.com/jorben))*

### :bug: Bug Fixes
- [`d958cd4`](https://github.com/jorben/litemd/commit/d958cd49e456ec4760de0804d09254d18903fd7d) - **cli**: 🐛 Quote the app path literally in the litemd script *(commit by [@jorben](https://github.com/jorben))*
- [`07c789f`](https://github.com/jorben/litemd/commit/07c789f2751f6ddef69507b418589932c428bc15) - **settings**: 🐛 Keep the newest snapshot on disk under concurrent saves *(commit by [@jorben](https://github.com/jorben))*
- [`6e41051`](https://github.com/jorben/litemd/commit/6e41051b4597075074acce75ee9c2121ba96f68a) - **assets**: 🐛 Block foreign UNC paths and remote images in offline exports *(commit by [@jorben](https://github.com/jorben))*
- [`0883dc8`](https://github.com/jorben/litemd/commit/0883dc84345256b8ecd638aad57b29d04dc41237) - **editor**: 🐛 Fix plain-text paste, field shortcuts and details toggles *(commit by [@jorben](https://github.com/jorben))*
- [`a402494`](https://github.com/jorben/litemd/commit/a4024947078e25f6639f688d8c7b530c1b836c2e) - **sync**: 🐛 Hold race conflicts until the user picks a version *(commit by [@jorben](https://github.com/jorben))*
- [`64a6b59`](https://github.com/jorben/litemd/commit/64a6b594d1f24c60dfa69a5e547291a04da58ac2) - **editor**: 🐛 Enter editing on double click over text in preview *(commit by [@jorben](https://github.com/jorben))*


## [v0.1.0] - 2026-11-14
### :sparkles: New Features
- [`88557e0`](https://github.com/jorben/litemd/commit/88557e050e9cc4fda8eeec0bced026411014d0d0) - **fidelity**: ✨ migrate vmark pipeline and add fidelity write-back prototype *(commit by [@jorben](https://github.com/jorben))*
- [`2a63739`](https://github.com/jorben/litemd/commit/2a63739b90ed48203b2a52cb22e56aae69c82aad) - **shell**: ✨ add document windows, sync protocol, start window and M0 report *(commit by [@jorben](https://github.com/jorben))*
- [`67b31ca`](https://github.com/jorben/litemd/commit/67b31ca5dd4bdf450bac5d075fce77803fd911d7) - **shell**: ✨ add custom menus, lmasset protocol, links and page hardening *(commit by [@jorben](https://github.com/jorben))*
- [`f6c23f0`](https://github.com/jorben/litemd/commit/f6c23f09b019be815fb0ad7f047af323c6143390) - **shell**: ✨ add settings, per-file state and drop registry tests *(commit by [@jorben](https://github.com/jorben))*
- [`38343a7`](https://github.com/jorben/litemd/commit/38343a7d4cc84d589fafd66ef69a8f46213502d5) - **editor**: ✨ migrate vmark editor extensions with host adapter layer *(commit by [@jorben](https://github.com/jorben))*
- [`9bb1434`](https://github.com/jorben/litemd/commit/9bb1434a2ce3fd58aea7d2c87420af26fae4397a) - **editor**: ✨ assemble LiteMd editor extensions and derive production schema from them *(commit by [@jorben](https://github.com/jorben))*
- [`948ea90`](https://github.com/jorben/litemd/commit/948ea9072db507733cde3c521d6a168a3ce778c4) - **editor**: ✨ wire Tiptap editor to fidelity write-back and verify load/edit/undo on corpus *(commit by [@jorben](https://github.com/jorben))*
- [`6202e9f`](https://github.com/jorben/litemd/commit/6202e9f0d2eaed920d1a934fe8dcd5810526df18) - **shell**: ✨ add document window shell with modes, sync, find, outline and banners *(commit by [@jorben](https://github.com/jorben))*
- [`c21e870`](https://github.com/jorben/litemd/commit/c21e870eec0d6470b8deee5f7a829493ebb63b84) - **security**: 🔒 add production CSP, HTML sanitize tests, lint and CI/release workflows *(commit by [@jorben](https://github.com/jorben))*
- [`b158c30`](https://github.com/jorben/litemd/commit/b158c306a092dabb7ba5f9667a6caf2ab276a1b3) - ✨ add export HTML/PDF/print, settings window, auto-update and CLI tool install *(commit by [@jorben](https://github.com/jorben))*
- [`c4bf2d3`](https://github.com/jorben/litemd/commit/c4bf2d3c3b6c1f1bbdd66629fe6e144999529ff5) - **shell**: ✨ add floating format toolbar and click-to-load network images *(commit by [@jorben](https://github.com/jorben))*
- [`31fa218`](https://github.com/jorben/litemd/commit/31fa21885d82a12690f96e8392a84f8d0d370d17) - **i18n**: ✨ add english ui for pages, menus and dialogs *(commit by [@jorben](https://github.com/jorben))*
- [`21d1d78`](https://github.com/jorben/litemd/commit/21d1d78fd896a81f3d7acb51dd8aae448aa47cc6) - **icon**: ✨ use feather artwork as app icon with dev badge variant *(commit by [@jorben](https://github.com/jorben))*
- [`c6fa77a`](https://github.com/jorben/litemd/commit/c6fa77afa011e08ddf49ec04a5c16d16b70780d3) - **settings**: ✨ sync native appearance with app theme *(commit by [@jorben](https://github.com/jorben))*
- [`1514532`](https://github.com/jorben/litemd/commit/1514532b651be99986cd9f7825297dbda6fbd2e5) - **settings**: ✨ redesign settings window with grouped cards *(commit by [@jorben](https://github.com/jorben))*
- [`b0c2002`](https://github.com/jorben/litemd/commit/b0c200217709353e635dd34d664856a6e41080da) - **start**: ✨ Show recent files on start window *(commit by [@jorben](https://github.com/jorben))*
- [`1922421`](https://github.com/jorben/litemd/commit/1922421ba27058e8b58d56fcb7c8e8bc9330fa0b) - **ui**: ✨ Use icon-only status bar with outline toggle *(commit by [@jorben](https://github.com/jorben))*

### :bug: Bug Fixes
- [`fd937f8`](https://github.com/jorben/litemd/commit/fd937f8d75fd1d9ea5b1aca5a1ce4b59c9b711eb) - **shell**: 🐛 declare shell state before editor callbacks and skip menu refresh without focus *(commit by [@jorben](https://github.com/jorben))*
- [`de33091`](https://github.com/jorben/litemd/commit/de33091ca6e2fd80ac8ad1807e40f66cd0d92cc6) - **fidelity**: 🐛 serialize new empty documents without trailing blank lines *(commit by [@jorben](https://github.com/jorben))*
- [`893ecdb`](https://github.com/jorben/litemd/commit/893ecdba1bbd80070de22dcf09eaab33e45185d8) - **doc**: 🐛 keep per-line eol of mixed line-ending files; add source-mode fidelity tests, keybindings doc and readme *(commit by [@jorben](https://github.com/jorben))*
- [`39e0450`](https://github.com/jorben/litemd/commit/39e0450039b887f89ba682b119add6f4c0766bf6) - **shell**: 🐛 apply spell check setting to both editors; perf script needs debug build *(commit by [@jorben](https://github.com/jorben))*
- [`3b2d373`](https://github.com/jorben/litemd/commit/3b2d373eca8ae3c591698d4a9abe70f87feaf89a) - **i18n**: 🐛 load mygo's own zh-Hans strings *(commit by [@jorben](https://github.com/jorben))*
- [`f5e15d6`](https://github.com/jorben/litemd/commit/f5e15d62a84469e8a160dafa1b89a6687e32e997) - **shell**: 🐛 fit tables to text width, show path of missing images, add open timing marks *(commit by [@jorben](https://github.com/jorben))*
- [`44df5c5`](https://github.com/jorben/litemd/commit/44df5c55110d3d023744983650c3f3195caa5beb) - **start**: 🐛 Apply settings changes to start window live *(commit by [@jorben](https://github.com/jorben))*
- [`e8da7d6`](https://github.com/jorben/litemd/commit/e8da7d620592f8267af6e64a598c67c1437c0b97) - **paths**: 🐛 Resolve Windows drive and root paths *(commit by [@jorben](https://github.com/jorben))*
- [`465109d`](https://github.com/jorben/litemd/commit/465109deb77e8b17c4619edda4a1fa014b07d0b6) - **start**: 🐛 Defer closing start window until drop finishes *(commit by [@jorben](https://github.com/jorben))*
- [`c536b54`](https://github.com/jorben/litemd/commit/c536b5466b86150e6476d3e324db647e8240741f) - **ui**: 🐛 Remove placeholder flash on window load *(commit by [@jorben](https://github.com/jorben))*
- [`8c293bf`](https://github.com/jorben/litemd/commit/8c293bfbfe72a95788d4e5e322154e95f752bc11) - **fidelity**: 🐛 Keep details toggles in preview out of saves *(commit by [@jorben](https://github.com/jorben))*
- [`a5c666a`](https://github.com/jorben/litemd/commit/a5c666ac67ea35ea4bd0afbc87ec4042681a83ac) - **ui**: 🐛 Disable overscroll bounce at scroll edges *(commit by [@jorben](https://github.com/jorben))*

### :zap: Performance Improvements
- [`dd6da47`](https://github.com/jorben/litemd/commit/dd6da47120188cd434d80c39a3dd0d6f7303180f) - **fidelity**: ⚡ shift baseline units on push instead of reparsing; size-only debounce on keystroke *(commit by [@jorben](https://github.com/jorben))*

### :white_check_mark: Tests
- [`44051e0`](https://github.com/jorben/litemd/commit/44051e06dc744f3524090dde5d9a50b8ac45ad5e) - ✅ run timing-sensitive pipeline tests serially with retries *(commit by [@jorben](https://github.com/jorben))*
- [`f3fa33c`](https://github.com/jorben/litemd/commit/f3fa33c5af9f775d3d070f339bfde7048f472edc) - 🐛 stub jsdom layout apis so async prosemirror scroll does not fail the run *(commit by [@jorben](https://github.com/jorben))*
- [`7cd9793`](https://github.com/jorben/litemd/commit/7cd97935198c1ff58236a7f1b6d33ade92bf4459) - **doc**: ✅ Compare file mode portably on Windows *(commit by [@jorben](https://github.com/jorben))*
- [`9f5e1b8`](https://github.com/jorben/litemd/commit/9f5e1b89c1fb4590c3fce45f5f0c9beefefbbbbf) - **fidelity**: 🐛 Use POSIX corpus names for cross-platform seeds *(commit by [@jorben](https://github.com/jorben))*
- [`83baa01`](https://github.com/jorben/litemd/commit/83baa01528c344470f102e2e48f47dacfacb296e) - **fidelity**: ✅ Ignore derived attrs in writeback semantic check *(commit by [@jorben](https://github.com/jorben))*

### :wrench: Chores
- [`e546ca3`](https://github.com/jorben/litemd/commit/e546ca30aa87278d85a706da0bd87d7a0543b061) - 🔧 add gitignore for Go, mygo and pnpm toolchain
- [`7f42923`](https://github.com/jorben/litemd/commit/7f4292391d5de16b0e31ceec53facd2bad7077ce) - 🔧 scaffold mygo app with pnpm frontend *(commit by [@jorben](https://github.com/jorben))*
- [`3a5e28c`](https://github.com/jorben/litemd/commit/3a5e28cbdeef67e30a8f2464af101ed08fcad5b8) - **git**: 🔧 Check out text files with LF everywhere *(commit by [@jorben](https://github.com/jorben))*

[v0.1.0]: https://github.com/jorben/litemd/compare/0.0.1...v0.1.0
[v0.1.1]: https://github.com/jorben/litemd/compare/v0.1.0...v0.1.1
[0.1.2]: https://github.com/jorben/litemd/compare/v0.1.1...0.1.2
[0.1.3]: https://github.com/jorben/litemd/compare/v0.1.1...0.1.3
[0.1.4]: https://github.com/jorben/litemd/compare/0.1.3...0.1.4
[0.1.5]: https://github.com/jorben/litemd/compare/0.1.4...0.1.5

# Changelog

## 1.0.0 (2026-12-29)


### Features

* add inline Q&A, unified cursor, live sync, /interactive-review command, and UI refactor ([fb806be](https://github.com/medness-io/code-review-viewer/commit/fb806bea57744d0264ff3d3141abd7027f721ff7))
* add per-file background refresh, Q&A toast shortcuts, and cross-chat guard ([616ff95](https://github.com/medness-io/code-review-viewer/commit/616ff95d99d8f00950c501d2a77ba7b25b8e2364))
* add versioned Quick Guides, layout icons, progress-bar chevron, and real conversation/project names ([c00d90c](https://github.com/medness-io/code-review-viewer/commit/c00d90c73568f57ab2cf9c5ba3bb8b665ce7f98a))
* initial release of Code Review Viewer plugin for Antigravity ([62c2378](https://github.com/medness-io/code-review-viewer/commit/62c2378dfec98eaf5e2b56ba10085adcdb0a6254))
* refine diff gutters, lazy off-screen cursor snap, Q&A/composer shortcuts, scoped reviews, and uv lockfile ([8627eb0](https://github.com/medness-io/code-review-viewer/commit/8627eb0adf04f1ade2714d99e61ace0c40d407a1))
* **server,skill:** support incremental review patching and replace_existing on open_review_guide ([0b2c8ec](https://github.com/medness-io/code-review-viewer/commit/0b2c8eca41dcbf573e6ae2b6cd470963846c16aa))
* **skill:** delegate diff analysis to subagent to keep main context clean ([a8af3b5](https://github.com/medness-io/code-review-viewer/commit/a8af3b57ce804e7e606978dec0d435594b0bc14d))
* **ui,server,skill:** add inline review hints (focus/skip) with h/Shift+H/i navigation and hunk sync ([7cfaf6e](https://github.com/medness-io/code-review-viewer/commit/7cfaf6e0c3d5a064a743907d49957925ea115753))
* **ui,server,skill:** add larger 3-state short/detailed file review notes (r / Shift+R / mobile toggle) ([b05332a](https://github.com/medness-io/code-review-viewer/commit/b05332acc214e443c9d3f3e4a58be2215d74be27))
* **ui,server:** add comment shortcut badges and OS clipboard fallback ([88838d0](https://github.com/medness-io/code-review-viewer/commit/88838d006a8972f4f6e3c29240995ce0fe830f98))
* **ui,server:** add quiet Settings sponsor link and milestone-gated footer note ([83eb920](https://github.com/medness-io/code-review-viewer/commit/83eb9202af751cbafc97391687a9bb25b94474b4))
* **ui,server:** enlarge mobile dock, fit mobile comment box, auto-sync comments across views ([9d21ad3](https://github.com/medness-io/code-review-viewer/commit/9d21ad3b49b87d5eef8ba0cb0ab1544222a33cb5))
* **ui,server:** redesign ergonomic two-row one-handed mobile dock with Left/Right switch ([40fa7fd](https://github.com/medness-io/code-review-viewer/commit/40fa7fd64ec8901bf055cf90930d45da1cac9c54))
* **ui:** add Cmd/Ctrl+F in-diff search with match highlighting ([73a15e0](https://github.com/medness-io/code-review-viewer/commit/73a15e0c607346905d36c65931269fa856a81310))
* **ui:** add descriptive tooltips and shortcut hints to all buttons ([31cdef6](https://github.com/medness-io/code-review-viewer/commit/31cdef68b171e42177f92562733a7db33c281ee5))
* **ui:** add Expand all / Collapse all button to sidebar stage bar ([9584375](https://github.com/medness-io/code-review-viewer/commit/9584375eb78186fadc859ce1b8c79059a81da6dd))
* **ui:** add floating toast pill and relevant hunk classification & navigation ([644a42d](https://github.com/medness-io/code-review-viewer/commit/644a42da6bd326480b7ff28bcc01c0b2213d7c9f))
* **ui:** add incremental 10-line gap unfolding and Shift/Cmd+Shift+Up/Down shortcuts ([d616ecd](https://github.com/medness-io/code-review-viewer/commit/d616ecda6363289623adaff30dbcabe0bfd36b76))
* **ui:** add mobile bottom thumb action dock and compact narrow-screen defaults ([3cc1722](https://github.com/medness-io/code-review-viewer/commit/3cc1722f1d7ecb5599cffea638d92a8b612c9042))
* **ui:** add Refresh button to Review Launcher page ([5fcb2ff](https://github.com/medness-io/code-review-viewer/commit/5fcb2ff24d2bfed864313854ae9e418468615d74))
* **ui:** add Review button to narrow/mobile sidebar header ([97aeb68](https://github.com/medness-io/code-review-viewer/commit/97aeb68789a511d16324ec25215372848961644c))
* **ui:** add ReviewIntro overview listing all chapters and goals ([9543103](https://github.com/medness-io/code-review-viewer/commit/9543103ca6b3f356a06939a98ab2f2b3d314df4c))
* **ui:** allow b shortcut to toggle sidebar and review pane in narrow view ([41d9bc1](https://github.com/medness-io/code-review-viewer/commit/41d9bc17acf924d19222eea9f32dde2a7bab0e45))
* **ui:** fix ReviewIntro landing, pin bottom footer bar, and add editor path fallback ([1799095](https://github.com/medness-io/code-review-viewer/commit/1799095787e4a22ff0db1d06174dc5c989040c78))
* **ui:** show mobile bottom bar on Intro and Chapter Overview with soft bottom fade ([fab2a7c](https://github.com/medness-io/code-review-viewer/commit/fab2a7c2dae4b6664ef42f980e3e1c3e9ee5cc45))


### Bug Fixes

* harden git/state security, fix UI races, and add Q&A mobile UX & quick-reply actions ([1732679](https://github.com/medness-io/code-review-viewer/commit/173267931998171932303cd2fcce5c45b53fbff7))
* **server,skill:** preserve distinct explicit-subset reviews in the same conversation ([e840a91](https://github.com/medness-io/code-review-viewer/commit/e840a914058c7cdf00b5f7c11e36595a3884c753))
* **server:** deduplicate files listed across multiple chapters and merge notes ([18585ad](https://github.com/medness-io/code-review-viewer/commit/18585add41c2938457f248586ad09a0cc29d1860))
* **server:** keep reviewKey stable across commits and deduplicate saved reviews ([f4a0f36](https://github.com/medness-io/code-review-viewer/commit/f4a0f3600a82bc24a2e0dcb1baba0ae932b1da84))
* **skill,ui:** scope generated review guides strictly to conversation repos and changes ([0b5ffa8](https://github.com/medness-io/code-review-viewer/commit/0b5ffa889a904831fc70239c3b14d4d5da893392))
* stack Q&A callout actions, fix intro done counter, and close launcher on active review click ([32f721f](https://github.com/medness-io/code-review-viewer/commit/32f721f7e52e7a94233298fb11523c385920ec27))
* **ui:** keep settings sponsor footer on a single crisp line ([b6dcdca](https://github.com/medness-io/code-review-viewer/commit/b6dcdca711917a17734921079f369c238c4e4b86))
* **ui:** update Open-in-Editor tooltip for global view copy-path fallback ([fc6bc83](https://github.com/medness-io/code-review-viewer/commit/fc6bc8385716e4841f149871dd2a782b7652368c))

# WireTemplate — 針金細工の型紙づくり

針金細工（ワイヤーアート）の **原寸の型紙** を、ブラウザだけで作るアプリです。
ベジェ曲線を描く・直す、SVG を読み込んで並べる、各パス（針金1本）の横に
**記号（A, B, C…）・必要な針金の長さ・太さ（番手）** を自動で添える、
タイトル・作者名・URL・説明を入れて **印刷 / PDF 保存** する、までを1画面でできます。

- Vanilla JS + ES modules。**依存ライブラリなし・ビルドなし・npm なし**（index.html + css + js だけ）
- Mac / Windows / Linux / iPhone / Android のブラウザで動作（Pointer Events、ピンチ・2本指パン対応）
- 日本語 / 英語の切り替え（ヘッダーのボタン。初期値はブラウザの言語）
- 画面・印刷・SVG書き出しは同じ座標（1ユニット = 1mm）なので、印刷はそのまま原寸

> 現在は Phase 1（描く・読む・注記・印刷）。写真からの変換（Phase 2）、PWA 化・公開（Phase 3）はこれから。

## 起動

```bash
cd Projects/WireTemplate
python3 serve.py          # → http://localhost:8933/   （別ポート: python3 serve.py 9000）
```

`serve.py` は Cache-Control: no-store 付きの開発用サーバーです。
ES modules を使うので `file://` 直開きでは動きません（何らかの静的サーバーが必要）。

### 動作確認用 URL

| URL | 内容 |
|---|---|
| `/?demo` | サンプル型紙（針金の魚: 4本・太さ違い・タイトル付き）を読み込む。自動保存は使わない |
| `/?demo=print` | サンプルを読み込み、そのまま印刷プレビューを開く（スクリーンショット確認用） |
| `/test/test.html` | ブラウザ内テスト（弧長・SVG読込・単位・規格・整列・印刷ページ。PASS/FAIL 一覧） |

node でテストする場合（DOM 非依存部分 + 簡易 DOMParser で SVG 読込も検証）:

```bash
node test/run.mjs
```

## 使い方

### ツール（左のバー / キー）

| ツール | キー | 操作 |
|---|---|---|
| 選択 | V | クリック/タップで選択（Shift で追加）、空きでドラッグ＝矩形選択、ドラッグ＝移動、ハンドル＝拡大縮小（Shift＝縦横比維持、Alt＝中心基準）、上の丸＝回転（Shift＝15°刻み）。矢印キー＝0.5mm 移動（Shift で 5mm）。注記・タイトル・一覧表はドラッグでその位置だけ動く |
| 点編集（ダイレクト選択） | A | アンカー/ハンドルのドラッグ。**線の上をダブルクリック（タップ）＝アンカー追加**（形は変わらない）、点をダブルクリック＝角⇔なめらか。Alt+ドラッグ（タッチは「ハンドル独立」ボタン）で左右ハンドルを独立に。Delete＝点を削除。「開閉」「角⇔なめらか」ボタン |
| ペン | P | クリック＝角の点、押したままドラッグ＝なめらかな点（対称ハンドル）。最初の点をクリックで閉じる。Enter / Esc / ダブルクリック / 「描き終える」で開いたパスを確定。開いたパスの端点をクリックすると続きを描ける。Backspace で直前の点を取り消し、Shift で 45° 拘束 |
| 文字 | T | クリックで自由テキストを置き、右パネルで内容・大きさ(mm)・色を編集 |

- 移動: マウスホイール＝ズーム、スペース+ドラッグ / 中ボタンドラッグ＝パン、タッチは2本指でピンチ＋パン
- Ctrl/Cmd+Z＝元に戻す、Shift+Ctrl/Cmd+Z（または Ctrl+Y）＝やり直す、Ctrl/Cmd+A＝全選択、Ctrl/Cmd+D＝複製、F＝用紙全体を表示

### 注記（記号・長さ・太さ）

- 1パス = 針金1本。記号は A, B, … Z, AA… を作成順に自動で付与（欠番は再利用）。「記号を振り直す」で上→下・左→右の順に付け直し
- 長さ = ベジェの**厳密な弧長**（16点ガウス-ルジャンドル + 適応分割。閉じたパスは閉じ辺を含む）＋ 設定の「端の余長」。1mm に丸めて表示
- 太さ = 線幅（針金の直径 mm）に最も近い規格。日本の番手（#8〜#30）/ AWG / mm のみ
- 表示例: `A  L=235mm  φ1.2mm (#18)` / `A  L=235 mm  ⌀1.2 mm (#18)`
- 注記はドラッグで動かせる（パスとの相対位置を保持）。パスから約15mm以上離すと細い破線の引出線が出る
- 「一覧表を用紙に載せる」で、記号・長さ・太さの表と規格別の合計を用紙上に印刷

### SVG 読み込み

- ファイルを選ぶ（複数可）か、キャンバスにドラッグ&ドロップ
- 対応: `path`（M L H V C S Q T A Z、相対・絶対）、`rect`（角丸含む）、`circle`、`ellipse`、`line`、`polyline`、`polygon`、`<use>`（単純な図形の参照）、入れ子の `<g>` と `transform`（matrix/translate/scale/rotate/skewX/skewY は座標に焼き込み）。`defs`/`clipPath`/`mask`/`symbol` の中身は無視
- 複合パスはサブパスごとに別のパス（針金1本ずつ）に分割。線幅（属性・style 属性・`<style>` のクラス・継承・transform の拡大率）は「線の太さ」になり、線が無い図形は 1.2mm
- 単位: ルートの `width/height` が mm/cm/in/pt/pc ならその寸法から、px・単位なしなら **Illustrator 製（コメントや名前空間で判定）は 72dpi、それ以外は 96dpi** と推定。読込ダイアログで 72/96dpi・倍率(%)・「用紙に収める」を選べる。Illustrator からは「SVG書き出し」で渡してください（.ai 直読みは未対応）

### 印刷 / PDF

「印刷 / PDF」→ プレビュー → 「印刷する」。

- 内容（パス+注記+タイトル）が用紙に収まれば**見たままの1ページ**、はみ出せば用紙サイズに**分割**（四隅のトンボ、のりしろ線、ページ番号「行-列」）
- 全ページの隅に **100mm 確認バー**。**印刷ダイアログで倍率「100%（実際のサイズ）」、「用紙に合わせる」はオフ**にして、バーを定規で測ってください（iPhone などは自動で縮小されることがあります）
- PDF にするには、送信先で「PDFとして保存」を選びます（日本語フォントの埋め込みはブラウザ任せ）

### 保存

- 作業中は localStorage に自動保存し、次回起動時に復元
- 「保存」＝プロジェクト JSON をダウンロード、「開く」＝読み込み。「SVG書出」＝mm 単位の SVG（注記・タイトル込み）
- 作者名と URL は次回の新規ドキュメントのために記憶

## ファイル構成

```
index.html  serve.py  README.md  LICENSE  .gitignore
css/app.css
js/main.js                  起動・?demo の処理
js/i18n.js                  t('key')・言語切替  / js/locales/ja.js en.js（画面の文言はすべてここ）
js/util.js                  エスケープ・localStorage ラッパー・テキスト幅の概算 ほか
js/demo.js                  サンプル型紙（魚）
js/geom/   bezier.js（点・分割・弧長・tight bbox・最近点）  affine.js（行列・transform 解析）
           gauge.js（番手 / AWG）  pack.js（棚詰め・整列・等間隔）
js/model/  path.js（アンカー構造・長さ・bbox・分割・変換）  doc.js（状態・用紙・Undo/Redo）
js/annot/  labels.js（記号・長さ・太さ・引出線）  titleblock.js  summary.js
js/render/ render.js        内容の SVG 文字列（画面・印刷・書出で共通）
js/io/     pathd.js（path d・図形の解析）  svgimport.js  svgexport.js  project.js
js/editor/ view.js（パン/ズーム/ポインター）  editor.js（選択・描画・当たり判定）  ops.js  overlay.js
           tools/select.js direct.js pen.js text.js
js/print/  print.js         印刷ページ（1枚 / 分割・トンボ・100mmバー）とプレビュー
js/ui/     chrome.js panel.js importdialog.js files.js icons.js toast.js
test/      test.html  run.mjs  cases.js  xmlshim.mjs  fixtures/*.svg
```

## 既知の制限

- テキストは回転できない（移動と拡大縮小のみ）。注記・タイトルブロックの文字サイズは拡大縮小の対象外
- ダイレクト選択で「線をドラッグして形を変える」操作は未対応（線の上のドラッグはパス全体の移動）
- 端の余長は全パス共通の値
- 印刷の原寸精度はブラウザ・OS・プリンターの設定に依存（100mm バーで確認してください）
- .ai / PDF の直接読み込み、写真からのパス変換、PWA 化・公開は今後のフェーズ

---

# English

**WireTemplate** makes full-size printable templates for wire art, entirely in the browser.
Draw and edit Bezier paths, import SVG files and arrange them, and get a label (A, B, C…),
the **wire length** and **wire gauge** placed next to every path automatically. Add a title,
author, homepage URL and description, then print or save as PDF through the browser.

- Vanilla JS + ES modules. No dependencies, no build step, no npm.
- Works on Mac / Windows / Linux / iPhone / Android (Pointer Events, pinch zoom, two-finger pan).
- Japanese / English UI toggle in the header (default follows the browser language).
- One SVG unit = 1 mm, shared by the editor, print pages and SVG export, so print is exact size.

## Run

```bash
cd Projects/WireTemplate
python3 serve.py        # → http://localhost:8933/   (other port: python3 serve.py 9000)
```

An ES-module-capable static server is required (opening `index.html` via `file://` will not work).

Test / demo URLs: `/?demo` (sample fish template), `/?demo=print` (open the print preview of the sample),
`/test/test.html` (in-browser tests). `node test/run.mjs` runs the same tests in node.

## Usage

- **Select (V)**: click / shift-click / marquee, drag to move, handles to scale (Shift keeps ratio, Alt from center), round handle to rotate, arrow keys nudge (0.5 mm, Shift 5 mm), flip, duplicate, delete, align, distribute, auto arrange.
- **Points (A)**: drag anchors/handles; double-click a line to insert an anchor (shape unchanged); double-click an anchor to toggle corner/smooth; Alt+drag (or the "Break handles" toggle on touch) to move handles independently; Delete removes an anchor; Open/Close and Corner/Smooth buttons.
- **Pen (P)**: click = corner, drag = smooth anchor, click the first anchor to close, Enter / Esc / double-click / "Finish path" to end an open path, click the end of an open path to continue it.
- **Text (T)**: click to place free text; edit it in the side panel.
- Pan/zoom: wheel zoom, Space-drag or middle-drag pan, pinch and two-finger pan on touch. Ctrl/Cmd+Z undo, Shift+Ctrl/Cmd+Z redo.
- **Labels**: length is the exact Bezier arc length (+ optional end allowance), gauge is the nearest of Japanese #, AWG or mm only. The summary table can be printed on the sheet.
- **SVG import**: path / rect / circle / ellipse / line / polyline / polygon / simple `<use>`, nested groups and transforms baked in, compound paths split into one wire each, stroke width read as wire diameter. Units come from mm/in/pt sizes if present, otherwise 72 dpi for Illustrator files and 96 dpi for others (changeable in the import dialog).
- **Print**: one page if everything fits on the paper, otherwise tiles with crop marks, overlap lines and "row-col" page numbers. Every page has a 100 mm bar: print at **100% / Actual size** (turn off "Fit to page") and measure the bar with a ruler.

## Known limitations

Text cannot be rotated; dragging a line in Points mode moves the whole path rather than reshaping the curve; the end allowance is global; `.ai` / PDF import, photo-to-path conversion and PWA/publishing are planned for later phases.

## License

MIT © WIRE WORK YAOUO

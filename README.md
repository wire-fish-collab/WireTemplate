# WireTemplate — 針金細工の型紙づくり

針金細工（ワイヤーアート）の **原寸の型紙** を、ブラウザだけで作るアプリです。
ベジェ曲線を描く・直す、SVG を読み込んで並べる、各パス（針金1本）の横に
**記号（A, B, C…）・必要な針金の長さ・太さ（番手）** を自動で添える、
タイトル・作者名・URL・説明を入れて **印刷 / PDF 保存** する、までを1画面でできます。

- Vanilla JS + ES modules。**依存ライブラリなし・ビルドなし・npm なし**（index.html + css + js だけ）
- Mac / Windows / Linux / iPhone / Android のブラウザで動作（Pointer Events、ピンチ・2本指パン対応）
- 日本語 / 英語の切り替え（ヘッダーのボタン。初期値はブラウザの言語）
- 画面・印刷・SVG書き出しは同じ座標（1ユニット = 1mm）なので、印刷はそのまま原寸

> 現在は Phase 3（仕上げ）まで実装済み: PWA（インストール・オフライン）、スマホ向け画面、アプリ内ヘルプ、初回ガイド。公開（GitHub Pages）はこれから。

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
| `/?demo=photo` | 生成したテスト画像（魚のシルエット・目・渦巻き）で写真変換ダイアログを開く。`&mode=centerline`（中心線）、`&thr=100`（しきい値）、`&invert=1`（反転）も指定可 |
| `/?sw` | localhost で Service Worker を登録する（開発中は古いキャッシュを見ないよう、localhost では既定で登録しない）。`?nosw` は登録せず、登録済みの SW とキャッシュを外す |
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
| アンカー追加 | + | 有効な間、**全パスのアンカーを小さな四角で表示**（白塗り・パスの色の枠。タッチは少し大きく。ポインターを合わせた線のアンカーは青で強調）。線に近づけると最寄りの点に「+」（選択していないパスでも可）。**クリック/タップでその点にアンカーを挿入**（ド・カステリョ分割で形は変わらない）。挿入した点は青で目立つ。押したままドラッグで、挿入した点をそのまま動かせる（挿入から離すまでが Undo 1回）。挿入した点は選択状態になるので、点編集（A）に切り替えてすぐ直せる。アンカー削除（-）も同じ表示 |
| アンカー削除 | - | ポインターを合わせた点が赤く強調され、クリック/タップで削除。開いたパスは2点、閉じたパスは3点より減らせない（トーストで知らせて何もしない）。隣のアンカーの外側のハンドルは残る |
| 端 | E | 開いたパスの両端を円で表示し、タップで選択（最大2つ。3つ目は古い方が外れる。空きタップ / Esc で解除）。**1つ選ぶ**と「1回/2回 巻き分のばす」: 端の接線方向にまっすぐ、巻き付け長 `wrapTurnLength`（= √((π·(芯径+d))²+d²)、芯径=d）× 回数だけ延長し、のばした端は選択のまま。**2つ選ぶ**と「つなぐ」: 同じパスの両端なら閉じる、別パスなら1本に結合（端が 0.3 mm 以内なら1点に統合、離れていれば直線）。太さが違うときは先に選んだ方に合わせてトースト。Undo は1回分 |
| 角の丸め | R | 角（両側にセグメントがある点）に合わせると、内側に接する円・丸めた円弧・接点2つをプレビュー。半径は上のバーの入力欄（mm、最後の値を記憶、既定 5）。**角をクリック/タップすると「固定された角」**になり、入力欄の半径でプレビューが残る（別の角をタップで固定し直し、何もない所をタップで解除）。固定された角には**ハンドル**（接点2つ・円の中心・角）が付き、どれをドラッグしても半径が変わる（入力欄も更新。曲げられる最大値で頭打ち。接点をつかんでも固定は外れない）。**離しただけでは適用されません**。適用は「適用」ボタン / Enter / 固定した角の**ダブルクリック（ダブルタップ）**のみ。Esc /「取り消し」＝中止。Undo は1回分。なめらかな点・端点・ほぼ一直線（>179°）の角は丸められない（トースト） |
| 文字 | T | クリックで自由テキストを置き、右パネルで内容・大きさ(mm)・色を編集 |

- 移動: マウスホイール＝ズーム、スペース+ドラッグ / 中ボタンドラッグ＝パン、タッチは2本指でピンチ＋パン
- Ctrl/Cmd+Z＝元に戻す、Shift+Ctrl/Cmd+Z（または Ctrl+Y）＝やり直す、Ctrl/Cmd+A＝全選択、Ctrl/Cmd+D＝複製、F＝用紙全体を表示

#### 角の丸めの仕組み

- 直線どうしの角は閉じた式（角から接点までの距離 = r / tan(α/2)、α は内角）。曲線を含む角は、各セグメントを標本化して内側へ r だけオフセットした折れ線の交点を中心の初期値にし、「中心から両セグメントまでの最短距離がともに r」になるようニュートン法で詰めます。接点は中心からの最近点
- 円弧は 90° 以下ずつの3次ベジェ（ハンドル長 k = 4/3·tan(θ/4)·r）。隣のセグメントの残りはド・カステリョ分割で形を保ちます（`js/geom/fillet.js`、DOM 非依存）
- 接点ハンドルのドラッグは `radiusFromTangentPoint`: 直線どうしは角から接点までの距離 d から r = d·tan(α/2)。曲線を含む角は、ポインターをセグメントへ射影した位置に接点が来る半径を二分法で探します。円の中心・角のドラッグは r = (ポインターと角の距離)·sin(α/2)
- 半径が大きすぎて接点が隣のセグメントの外に出る場合は、その角で可能な最大半径に丸めて案内欄に表示します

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
- **文字**: `<text>`（入れ子の `<tspan>` 含む）は **自由テキスト** として読み込みます（読込ダイアログの「文字も読み込む」で切り替え、件数も表示）。位置は `x/y` と transform（平行移動＋等方拡大。回転・傾きは無視して位置だけ）、大きさは `font-size`（属性・style・`<style>` のクラス。Illustrator の `.st1{font-size:12px;}` 形式に対応。em/% は親基準）に拡大率を掛けて、パスと同じ換算で mm にします。tspan が別の `y`（または 0 でない `dy`、Inkscape の `sodipodi:role="line"`）を持つと次の行になり、`x` が揃った連続する行は改行つきの 1 つのテキストにまとめます。`text-anchor` が middle/end のときは文字幅の概算ぶん左へずらして左揃えの位置に直します（その行は単独のテキスト）
- 単位: ルートの `width/height` が mm/cm/in/pt/pc ならその寸法から、px・単位なしなら **Illustrator 製（コメントや名前空間で判定）は 72dpi、それ以外は 96dpi** と推定。読込ダイアログで 72/96dpi・倍率(%)・「用紙に収める」を選べる。Illustrator からは「SVG書き出し」で渡してください（.ai 直読みは未対応）

### 写真からパスへ（Phase 2）

ヘッダーの「写真」ボタン、またはキャンバスへの写真（JPEG / PNG / WebP。HEIC はブラウザが開ける場合のみ）のドラッグ&ドロップで変換ダイアログが開きます。
読み込んだ写真は長辺 800px に縮小して処理し（元の写真は端末の外に出ません）、設定を動かすと約 150ms 後にプレビューが更新されます（処理は Web Worker で行い、重いときは小さなスピナーが出ます）。

- **輪郭**: しきい値で白黒にし、領域の境界を閉じた線に（クラック追跡 + Visvalingam–Whyatt 単純化）。「似顔絵」モードは顔の特徴（眉・目・唇）を残す二値化
- **中心線**: 白黒にしてから Zhang–Suen 細線化 → 分岐点・端点で切った折れ線に。短いヒゲは除去、十字・T字では線が通り抜けるよう連結、近い端点どうしは連結。手描きの線画向け
- どちらも最後に **Schneider 法のベジェ当てはめ**（`js/geom/fit.js`）でなめらかな曲線にします。鋭い角は角のまま残り、閉じた形は継ぎ目が折れません
- スライダー: しきい値 / 明暗反転 / なめらかさ（大きいほど少ないアンカー）/ 小さな欠片を除く（mm）。出力の横幅（mm・縦横比維持。既定は余白内の幅の 80%）と針金の太さ（既定 1.2mm）
- 「白黒化した結果を重ねる」で二値化の様子を確認できます。パスが約 300 本を超えると警告が出ます（「小さな欠片を除く」を上げてください。そのまま追加もできます）
- 「パスにする」で用紙の中央に追加します（1回の操作として元に戻せます。記号は続きの A, B, C… ）。長いパスから順に記号が付きます
- **下絵**: 「下絵として残す」にチェックするか、「下絵としてのみ使う」で、写真を薄く敷いてペンでなぞれます。下絵は **画面だけ** に出て、印刷・SVG書き出しには含まれません。右パネルの「下絵」で濃さ・表示・横幅（mm）・「移動・サイズ変更を許可」（許可中は選択ツールでドラッグして動かせる）・取り除くを操作します。下絵はプロジェクト JSON に保存されます（自動保存では、約 3MB を超える場合や容量が足りない場合は下絵だけ外して一度お知らせします）

### 印刷 / PDF

「印刷 / PDF」→ プレビュー → 「印刷する」。

- **印刷は用紙の「安全域」の中だけ**に出します（用紙から、この端末の印刷余白だけ内側。既定は左右 15mm・上下 20mm、iPhone/iPad は上下 25mm。`js/print/safe.js` の `getSafe`）。用紙いっぱいに出すと、プリンターの印字不可領域や iPhone(Safari) が自動で付けるヘッダー/フッター（URL・日付）のぶん、ブラウザが「用紙に合わせて」縮小してしまい、100mm のバーが 87mm などになるためです。`@page` の余白も同じ値にしてあります
- 内容（パス+注記+タイトル）が安全域に収まれば、用紙上の本来の位置のまま**1ページ**。はみ出せば安全域のサイズに**分割**（四隅のトンボ、のりしろ線、ページ番号「行-列」）
- **この端末の印刷余白**: Web アプリからプリンターの印刷可能領域は分からないので、印刷プレビューの「この端末の印刷余白」（左右・上下、3〜40mm、「標準に戻す」あり）で端末ごとに調整します。iPhone で下がはみ出して2枚になるときは上下を大きく、プリンターがもっと広く印刷できるときは小さくします。値は印刷補正と同じく**端末ごとに localStorage に記憶**し、プロジェクトには保存しません。変えるとプレビューと編集画面の点線がすぐ変わります。iOS/iPadOS は UA（iPadOS は Macintosh+タッチ）で判定して上下の既定を 25mm にします
- **下端の予備**（印刷プレビューの「下端の予備」、0〜30mm。既定は iOS/iPadOS 12mm・それ以外 2mm。端末ごとに記憶し「標準に戻す」で戻る）: iPhone は `@page` の余白は守る一方でページ箱を 1% ほど拡大して印刷するらしく、安全域ぴったりの高さだと下端が溢れて、一番下の物（自動配置の 100mm バーなど）が2枚目に出ます。そこでページ箱の高さを「安全域 − 下端の予備」にし、設計範囲・1ページに収まるかの判定・確認バーの置き場所・編集画面の余白の点線（実効余白の下 = max(余白, 安全余白 + 予備)）も予備ぶん内側にします
- 編集画面の余白の点線は、この端末の印刷余白（と下端の予備）と、ユーザーが指定した余白（3mm 以上、既定 20mm）の辺ごとの大きいほう。注記・タイトル・一覧表の既定位置・自動整列・SVG取り込みの「用紙に収める」・写真変換のサイズも、この実効余白の内側に収めます。ページ枠は `overflow: hidden`・`break-inside: avoid` で空白の2枚目が出にくくしています。印刷時は `html, body, #printOverlay, #printScroll, #printRoot` の margin/padding を 0 にし、`#printRoot` のページ以外（バーなど）は出しません
- 全ページに **100mm 確認バー**（安全域の内側）。**印刷ダイアログで倍率「100%（実際のサイズ）」、「用紙に合わせる」はオフ**にして、バーを定規で測ってください
- **印刷補正**: それでも端末ごとに縮む場合は、印刷した 100mm バーを定規で測り、印刷プレビューの「100mm バーの実測」(mm、80〜120) に入力します。出力の SVG を 100/実測 倍に拡大し（例: 87mm なら +14.9%）、1ページに載る範囲は安全域/倍率に縮むので、ページ割りも自動で計算し直します。値は**端末ごとに localStorage に記憶**し、プロジェクトには保存しません。プレビューの見出しに現在の補正（「補正 +14.9%」）を出します
- **「印刷する」の前に入力を確定**: iOS は印刷ボタンを押しても入力欄がブラーされず `change` が来ないため、実測値・余白・下端の予備は `input` のたびに（範囲内なら）反映し、「印刷する」では全入力を読んで適用・再描画してから `window.print()` を呼びます（入力したのに次の印刷が補正されない、を防ぎます）
- **テストページ**（印刷プレビューの「テストページ」。もう一度押すと型紙に戻る）: 型紙と同じ `@page`・余白・補正の道筋で、診断用の1ページを印刷します。ページ箱の枠、**横の 100mm バー**と**縦の 100mm バー**（縦横で倍率が違わないか）、右端に**ページ箱の下端/上端からの距離の目盛り**（0 が端、1mm ごとの目盛り、5mm ごとに数字、40mm まで）、手順の説明。手順: ① 横と縦のバーを測って「100mm バーの実測」へ（補正を入れてからもう一度印刷して 100mm になったか確かめる）② 下の目盛りの一部が2枚目に出たら、**2枚目に出た一番大きい数字 +2** を「下端の予備」へ。テストページは**下端の予備 0 として測る**ので（現在の予備の位置は赤い点線）、溢れ量がそのまま読めます。`buildTestPage`（`js/print/print.js`）は DOM 非依存の純粋関数でテストあり
- PDF にするには、送信先で「PDFとして保存」を選びます（日本語フォントの埋め込みはブラウザ任せ）。PDF ではバーはそのまま 100mm（補正を入れると 100/実測 倍）で出ます

#### SVG 書き出し → 読み込みの往復

- 「SVG書出」のファイルは、用紙の枠 `wt_frame`、針金 `wt_paths`（各 `<path>` に `id="wt_p_<記号>"` `data-wt-label` `data-wt-stroke`）、自由テキスト `wt_texts`、注記と引出線 `wt_annotations`、タイトル `wt_title`、一覧表 `wt_summary` のグループに分かれ、プロジェクト JSON 全体（下絵は除く）を `<metadata id="wiretemplate">` に CDATA で埋め込みます（`format: wiretemplate-svg`・`version: 1`）
- **メタデータがあるとき**（書き出したままのファイル）: 読込ダイアログは出さず、針金・文字の件数だけ確認して、**書き出し時の位置のまま**復元します。記号・線幅・色・注記の位置・自由テキストが元のまま戻り、注記・引出線・枠・一覧表はパスにしません。記号が文書内の既存のパスと重なるときだけ次の空き記号に付け直してお知らせします。タイトルは文書側の欄が空のときだけ埋めます。文書が空なら用紙・設定も書き出し時のものにします。復元は埋め込んだ JSON から行うので、メタデータを残したまま別のソフトで針金の形を編集しても反映されません（反映したいときは `<metadata>` を消して読み込むと、下の方法で図形から読みます）
- **メタデータが無いとき**（Illustrator などで保存し直した場合）: id が `wt_annotations` `wt_title` `wt_summary` `wt_frame` `wt_calib` で始まる要素（Illustrator は `_` を `_x5F_` にするので `wt_x5F_annotations` や `wt_annotations_1_` も）は読み込まず、id が `wt_p_<英大文字>`（`wt_x5F_p_x5F_A` も）のパスは記号を戻し、`wt_texts` の文字は自由テキストとして読み込みます。通常の読込ダイアログ（単位・倍率）を通ります
- 「開く」は `.json`（プロジェクト）に加えて `.svg` も受け付けます（SVG は読み込みへ）

### 初回とヘルプ

- 自動保存が無い初回は空の A4 で始まり、「サンプルを開く / 使い方」のお知らせが出ます（×で閉じると以後出ません）。ヘッダーの「サンプル」でいつでも開けます
- ヘッダーの「使い方」: 4ステップ、ツール、ショートカット、原寸印刷と 100mm バー、Illustrator からの SVG 書き出し、インストール方法

### 保存

- 作業中は localStorage に自動保存し（下絵の写真は大きいと自動保存から外れます）、次回起動時に復元
- 「保存」＝プロジェクト JSON、「開く」＝読み込み（.json / .svg）。「SVG書出」＝mm 単位の SVG（注記・タイトル込み。上の往復の構造つき）
- **保存先を選べます**（`js/io/savefile.js`、保存・SVG書出で共通）: Chrome / Edge（デスクトップ）は `showSaveFilePicker` の保存ダイアログ。iPhone / iPad / Android など**タッチ端末**で `navigator.canShare({files})` が使えるときは `navigator.share({files})` で**共有シート**を開く（iPhone では「"ファイル"に保存」で保存先のフォルダを選べる。JSON が共有できない端末では text/plain として同じファイル名で共有）。それ以外は従来の `<a download>`。キャンセル（AbortError）は何も言わず、他のエラーならダウンロードに切り替えます。`share` / `showSaveFilePicker` はユーザー操作の直後でないと呼べないので、Blob は同期で作ってから呼びます
- 作者名と URL は次回の新規ドキュメントのために記憶

## アプリとして使う（インストール）

公開後の URL（https://wire-fish-collab.github.io/WireTemplate/）から、ホーム画面やアプリ一覧に追加できます（アプリ内の「使い方」にも同じ案内があります）。

- iPhone / iPad（Safari）: 共有ボタン → ホーム画面に追加
- Android（Chrome）: メニュー → アプリをインストール
- パソコン（Chrome / Edge）: アドレスバー右端のインストールアイコン

## オフラインで使う

一度開くと Service Worker（`sw.js`）がアプリ本体をキャッシュし、ネットが無くても開けます（cache-first）。作品はブラウザの localStorage に自動保存されます。
新しい版を公開したあとは、次に開いたときに画面下へ「新しいバージョンがあります — 再読み込み」が出ます。

## リリース手順

```bash
python3 tools/build-sw-list.py --bump   # sw.js の precache 一覧を作り直し、CACHE を wt-vN → wt-v(N+1) に
node test/run.mjs                       # precache の漏れも検査される
git add -A && git commit -m "Release: ..."
git push                                # GitHub Pages が配信
```

- ファイルを追加・削除したら `python3 tools/build-sw-list.py`（`--check` は更新が必要なら終了コード 1）。一覧は sw.js の `BEGIN/END PRECACHE` の間だけ書き換わります
- CACHE の番号を上げ忘れると、利用者の端末が古いファイルを使い続けます
- Pages の設定: Settings → Pages → Branch: main / root。パスはすべて相対なので `/WireTemplate/` 配下でも動きます
- 動作確認: `python3 serve.py` → `http://localhost:8933/?sw` を開き、DevTools の Application で SW とキャッシュを確認（オフラインにして再読み込み）。`?nosw` で外せます

## ファイル構成

```
index.html  serve.py  README.md  LICENSE  .gitignore
manifest.webmanifest  sw.js   PWA（インストール情報・オフライン用キャッシュ）
icons/                      icon.svg, icon-192/512.png, icon-maskable-512.png, apple-touch-icon.png, favicon-32.png, og.png
tools/build-sw-list.py      sw.js の precache 一覧の再生成・CACHE 番号の更新
css/app.css
js/main.js                  起動・?demo の処理  / js/pwa.js  Service Worker の登録と更新通知
js/i18n.js                  t('key')・言語切替  / js/locales/ja.js en.js（画面の文言はすべてここ）
js/util.js                  エスケープ・localStorage ラッパー・テキスト幅の概算 ほか
js/demo.js                  サンプル型紙（魚）
js/geom/   bezier.js（点・分割・弧長・tight bbox・最近点）  affine.js（行列・transform 解析）
           gauge.js（番手 / AWG）  pack.js（棚詰め・整列・等間隔）  fit.js（点列 → ベジェ当てはめ, Schneider 法）
           fillet.js（角の丸め: 内接円・接点・円弧のベジェ化）  ends.js（端の接線・のばす・つなぐ）
js/trace/  threshold.js（二値化）  contour.js（輪郭ループ）  centerline.js（細線化・骨格）
           pipeline.js（写真 → パス）  worker.js / runner.js（Web Worker 実行・同期フォールバック）
js/model/  path.js（アンカー構造・長さ・bbox・分割・変換）  doc.js（状態・用紙・Undo/Redo）
js/annot/  labels.js（記号・長さ・太さ・引出線）  titleblock.js  summary.js
js/render/ render.js        内容の SVG 文字列（画面・印刷・書出で共通）
js/io/     pathd.js（path d・図形の解析）  svgimport.js（文字・往復の復元）  svgexport.js（グループ・メタデータ）  project.js  savefile.js（保存先の選択）
js/editor/ view.js（パン/ズーム/ポインター）  editor.js（選択・描画・当たり判定）  ops.js  overlay.js
           tools/select.js direct.js pen.js text.js anchors.js（アンカー追加/削除）ends.js（端: のばす/つなぐ）fillet.js（角の丸め）
js/print/  print.js         印刷ページ（1枚 / 分割・トンボ・100mmバー）・テストページ・プレビュー・印刷補正・この端末の印刷余白と下端の予備の入力
           safe.js          端末ごとの安全余白 getSafe・実効余白・補正倍率・ページ計画（DOM 非依存）
js/ui/     chrome.js panel.js importdialog.js photodialog.js files.js help.js icons.js toast.js
test/      test.html  run.mjs  cases.js  xmlshim.mjs  fixtures/*.svg
```

## 既知の制限

- テキストは回転できない（移動と拡大縮小のみ）。注記・タイトルブロックの文字サイズは拡大縮小の対象外
- ダイレクト選択で「線をドラッグして形を変える」操作は未対応（線の上のドラッグはパス全体の移動）
- 端の余長は全パス共通の値
- 印刷の原寸精度はブラウザ・OS・プリンターの設定に依存（100mm バーで確認し、必要なら「100mm バーの実測」で補正、下が2枚目に出るなら「下端の予備」を。印刷プレビューの「テストページ」が目安になります）
- SVG の文字は回転・傾きを無視して位置だけ読み込み（フォントは読まず、アプリの文字になります）。横書きの `tspan` の個別の位置ずらし（`dx` の列など）は行頭以外は無視します
- 角の丸めは、隣のセグメントが極端にうねる曲線だと最大半径の探索が不安定なことがあります（その場合は半径を小さくするか、点を足してから丸めてください）
- 写真変換は作業画像が 800px のため、細かい模様は粗くなります。写真の種類によってはしきい値・反転・なめらかさの調整が必要です（中心線は線画向けで、太い面は骨格に細られます）
- 下絵の画像は長辺 1600px の JPEG に縮小して保存します。元の画像データは保持しません
- .ai / PDF の直接読み込みは今後のフェーズ
- 狭い画面ではヘッダーのファイル操作が「メニュー」に入り、ツールのバー（整列など）は横にスクロールします。ページ全体のピンチ拡大は止めています（編集画面は2本指で拡大）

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

Keys: `V` select, `A` points, `P` pen, `+` add anchor, `-` delete anchor, `E` ends (extend / join), `R` round corners, `T` text.

Test / demo URLs: `/?demo` (sample fish template), `/?demo=print` (open the print preview of the sample), `/?demo=photo` (photo dialog with a generated test image; add `&mode=centerline`),
`/test/test.html` (in-browser tests). `node test/run.mjs` runs the same tests in node.

## Usage

- **Select (V)**: click / shift-click / marquee, drag to move, handles to scale (Shift keeps ratio, Alt from center), round handle to rotate, arrow keys nudge (0.5 mm, Shift 5 mm), flip, duplicate, delete, align, distribute, auto arrange.
- **Points (A)**: drag anchors/handles; double-click a line to insert an anchor (shape unchanged); double-click an anchor to toggle corner/smooth; Alt+drag (or the "Break handles" toggle on touch) to move handles independently; Delete removes an anchor; Open/Close and Corner/Smooth buttons.
- **Pen (P)**: click = corner, drag = smooth anchor, click the first anchor to close, Enter / Esc / double-click / "Finish path" to end an open path, click the end of an open path to continue it.
- **Add anchor (+)**: hover any path (selected or not) to see a "+" on the nearest point; click / tap inserts an anchor there by exact de Casteljau splitting (shape unchanged). Press-and-drag moves the new anchor immediately (insert + drag is one undo step). The new anchor is selected, so switch to Points (A) to keep editing.
- **Delete anchor (-)**: the anchor under the pointer is highlighted; click / tap removes it. Open paths keep at least 2 anchors and closed paths at least 3 (a toast explains and nothing happens). The neighbours' outer handles are kept.
- **Ends (E)**: shows both ends of every open path as circles; tap to select (max 2, a third replaces the older one; tap empty space / Esc clears). One end: "Extend 1/2 wraps" extends it straight along its tangent by n × `wrapTurnLength(d)` = sqrt((π·(core+d))² + d²) (core = d), keeping the new end selected. Two ends: "Join" closes a loop (same path) or merges two paths (ends within 0.3 mm become one point, else a straight segment; the first-selected path's thickness wins, with a toast). One undo step each. The selection panel also shows the wrap length for 1 and 2 turns. Geometry lives in `js/geom/ends.js`.
- **Round corners (R)**: hover a corner (an anchor with a segment on both sides) to preview the inscribed circle, the resulting arc and the two tangent points. The radius (mm; remembered, default 5) is in the bar above the canvas. Mouse: click applies; press and drag away from the corner changes the radius (the circle's center follows the pointer, clamped to the maximum), release applies. Touch: tap a corner, enter the radius, press "Apply" (tapping the same corner again also applies). Enter applies, Esc / "Cancel" aborts; one undo step. Straight-straight corners use the closed form (tangent distance = r / tan(α/2)); curved neighbours use offset polylines + Newton refinement; the arc is split into ≤ 90° cubic Beziers (k = 4/3·tan(θ/4)). Too-large radii are clamped to the corner's maximum and the clamped value is shown. Smooth anchors, end points and nearly straight corners (> 179°) are refused.
- **Text (T)**: click to place free text; edit it in the side panel.
- **SVG text import**: `<text>` (with nested `<tspan>`s) is imported as free text — position from `x/y` and the accumulated transform (translate + uniform scale; rotation/skew ignored), size from `font-size` (attribute, style or `<style>` class such as Illustrator's `.st1{font-size:12px;}`), converted to mm like the paths. A tspan with another `y` (or non-zero `dy`, or Inkscape's `sodipodi:role="line"`) starts a new line; consecutive lines with the same `x` are merged into one multi-line text. `text-anchor` middle/end is turned into a left-aligned position using an estimated text width. The import dialog shows the count and has an "Import text too" checkbox (on by default).
- **SVG round trip**: an exported SVG groups its content (`wt_frame`, `wt_paths` with `id="wt_p_<label>"` / `data-wt-label` / `data-wt-stroke` on each path, `wt_texts`, `wt_annotations`, `wt_title`, `wt_summary`) and embeds the whole project JSON (without the underlay) in `<metadata id="wiretemplate">` (CDATA, `format: wiretemplate-svg`, `version: 1`). Importing it restores wires (labels, stroke widths, colors, annotation offsets) and free text at their exported positions after a small confirm with counts — no unit/scale dialog; annotations, leader lines, frame and summary are not turned into paths. A label is re-assigned (next free one, with a toast) only if it collides with an existing path; title fields are filled only where the current document's are empty; an empty document also takes the exported page and settings. Without the metadata (e.g. re-saved in Illustrator, which escapes `_` as `_x5F_`), elements whose id starts with `wt_annotations|title|summary|frame|calib` are skipped, `wt_p_<LETTERS>` ids restore the labels and `wt_texts` text is imported as text. Note: with the metadata present the wire geometry comes from the JSON, so shape edits made in another tool are not picked up (delete the `<metadata>` block to import from the drawn shapes). "Open" also accepts `.svg`.
- **Where files are saved** (`js/io/savefile.js`, used by Save, Export SVG and any other download): `showSaveFilePicker` (Chrome / Edge desktop) lets you choose the location; on touch devices (iPhone / iPad / Android) with `navigator.canShare({files})`, `navigator.share({files})` opens the share sheet (on iPhone choose "Save to Files" to pick the folder; a JSON file that cannot be shared is shared as `text/plain` under the same name); otherwise the usual `<a download>`. Cancelling is silent; other errors fall back to a download. Blobs are built synchronously because both APIs need the user gesture.
- Pan/zoom: wheel zoom, Space-drag or middle-drag pan, pinch and two-finger pan on touch. Ctrl/Cmd+Z undo, Shift+Ctrl/Cmd+Z redo.
- **Labels**: length is the exact Bezier arc length (+ optional end allowance), gauge is the nearest of Japanese #, AWG or mm only. The summary table can be printed on the sheet.
- **SVG import**: path / rect / circle / ellipse / line / polyline / polygon / simple `<use>`, nested groups and transforms baked in, compound paths split into one wire each, stroke width read as wire diameter. Units come from mm/in/pt sizes if present, otherwise 72 dpi for Illustrator files and 96 dpi for others (changeable in the import dialog).
- **Photo to paths**: the header "Photo" button (or dropping a JPEG / PNG / WebP — HEIC only where the browser can open it) opens a conversion dialog. The photo is downscaled to 800 px on the long edge and processed locally in a Web Worker with a live, debounced preview.
  - *Outline*: threshold to black/white (standard or portrait mode), crack-following closed loops, Visvalingam–Whyatt simplification. *Centerline*: Zhang–Suen thinning, skeleton traced into polylines split at junctions/endpoints, short spurs removed, collinear pieces joined through crossings, nearby endpoints joined — for hand-drawn line art.
  - Both end with Schneider's Bezier curve fitting (`js/geom/fit.js`): sharp corners stay corners and closed loops have no seam kink.
  - Controls: threshold, invert, smoothness, remove small pieces (mm), output width (mm, aspect kept; default 80 % of the printable width), wire diameter (default 1.2 mm). A warning appears above ~300 paths. "Create paths" adds them centered on the paper as one undoable step.
  - **Underlay**: "Keep the photo as an underlay" or "Use as underlay only" places the photo faintly behind the paths for tracing with the pen. It is shown on screen only (never printed or exported to SVG) and saved in the project JSON; the side panel has opacity, show/hide, width (mm), "Allow move / resize" (then drag it with the Select tool) and remove. Autosave leaves a large underlay (> ~3 MB) out and tells you once.
- **Print**: pages cover only a **safe area** of the paper (15 mm from the left/right edges, 20 mm from the top/bottom; `SAFE` in `js/print/safe.js`) with a matching `@page` margin. Full-bleed pages get shrunk to fit by the printer's unprintable margins and by the header/footer iPhone Safari adds (a 100 mm bar came out as 87 mm). The editor's dashed margin rectangle is that safe area (effective margin = max(your margin, safe margin); the margin input has a 15 mm minimum, default 20 mm). One page, with the content at its true position on the paper, if everything fits in the safe area; otherwise tiles sized to the safe area with crop marks, overlap lines and "row-col" page numbers. Every page has a 100 mm bar inside the safe area: print at **100% / Actual size** (turn off "Fit to page") and measure it with a ruler.
- **Bottom reserve** ("Bottom reserve" in the preview, 0–30 mm; default 12 mm on iOS/iPadOS, 2 mm elsewhere; stored per device, reset by "Reset to default"): iPhone honors the `@page` margins but seems to print the page box about 1 % enlarged, so a box exactly as tall as the safe area overflows and the bottom-most items (e.g. the auto-placed 100 mm bar) land on a 2nd sheet. The page box is therefore the safe area minus the reserve, and the design area, the one-page decision, the calibration-bar placement and the editor's dashed margin (effective bottom margin = max(margin, safe margin + reserve)) are all inset by it. In print, `html, body, #printOverlay, #printScroll, #printRoot` have zero margin/padding and only the `#printRoot` pages are rendered.
- **Print button**: iOS does not blur the focused number input when you tap Print, so no `change` event fires. The measured value, margins and reserve are applied on every valid `input`, and the Print button reads and applies all inputs and re-renders synchronously before calling `window.print()`.
- **Test page** (button in the preview; press again to go back to the template): prints one diagnostic page through the same `@page` / margins / correction pipeline: the page-box outline, a **horizontal** and a **vertical 100 mm bar** (to catch a different vertical scale), and rulers on the right edge showing the distance in mm from the bottom and the top of the page box (0 at the edge, a tick every 1 mm, numbers every 5 mm, up to 40 mm), plus instructions. Measure the bars and enter the length in "Measured 100 mm bar"; if part of the bottom ruler lands on a 2nd sheet, enter **the largest number that appears there + 2** as "Bottom reserve". The test page is measured with the reserve set to 0 (the red dashed line marks the current reserve), so the number is the real overflow. `buildTestPage` is a pure function with tests.
- **Print correction**: if a device still shrinks the print, enter the measured length of the printed bar in the preview ("Measured 100 mm bar", 80–120 mm). The output SVG is scaled by 100/measured (87 mm gives +14.9 %) and the pages are re-tiled so the enlarged pages still fit the safe area (design area per page = safe area / factor). It is stored per device in localStorage, not in the project, and the current correction is shown in the preview header.

## Known limitations

Text cannot be rotated; dragging a line in Points mode moves the whole path rather than reshaping the curve; the end allowance is global; photo conversion works on an 800 px working image, and Centerline is meant for line art (thick areas are reduced to skeletons); the underlay is stored as a ≤1600 px JPEG; `.ai` / PDF import is planned for a later phase.

## Install as an app / Offline / Release

- **Install**: iPhone / iPad (Safari): Share > Add to Home Screen. Android (Chrome): Menu > Install app. Desktop Chrome / Edge: install icon in the address bar. The in-app "Help" dialog has the same notes.
- **Offline**: after the first visit a Service Worker (`sw.js`, cache-first, versioned cache `wt-vN`) keeps the app available without a network; work is autosaved in localStorage. When a new version is deployed, a "A new version is available — Reload" bar appears. On localhost the SW is registered only with `?sw` (so development never sees stale files); `?nosw` skips registration and removes an existing SW and its caches.
- **Release**: `python3 tools/build-sw-list.py --bump` (rebuilds the precache list and bumps `CACHE`), `node test/run.mjs`, commit, push (GitHub Pages serves the repo root). All paths are relative, so the app works under `/WireTemplate/`.
- **Mobile**: below 900 px the file buttons collapse into a "Menu" dropdown; touch hit radius is 22 px for anchors and handles; page-level pinch / double-tap zoom is disabled (the canvas handles pinch itself) and inputs are 16 px to avoid iOS auto-zoom.

## License

MIT © WIRE WORK YAOUO

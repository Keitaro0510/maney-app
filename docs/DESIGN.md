# 見た目の決まり（案 A「文房具ノート」。D45）

アプリの見た目は、**方眼のノートにペンで書きこみ、付箋とマステで整理する**ノート。画面を作り直すときは、この文書だけを読めば作れるようにしてある。決めた理由は [DECISIONS.md の D45](DECISIONS.md)。見本は [`docs/design/stationery-mock.html`](design/stationery-mock.html)（ブラウザで開いて見る。書体は Google Fonts から読む）。

## いちばん大事な決まり

1. **押せるものだけが、厚みのあるラベルシール**（下に 4px の厚み。押すと沈んで紙に貼りつく）。ボタン・選ぶもの・チェックの箱・ナビのタブ
2. **押せない情報は、紙に直接書くか、付箋に書く**。白いカードを積まない・枠線だけの箱を作らない・丸いチップを並べない
3. **金額・日付・名前は手書き（Klee One）、ラベル・見出し・ボタンは印刷の字（Zen Kaku Gothic New）**
4. **色はトークン（`var(--ink)` など）で書く**。`#185FA5` などの色を直接書かない。夜のノート（暗い表示）で自動で色が変わる
5. **いちばん大事なものだけを思い切る**（ホームの「使えるお金」を青インクで大きく書き、簿記の締めの赤い二重線）。ほかは静かに

## CSS のファイル

`css/` は Vite を通さず、そのまま公開する（`vite-ignore`。D4）。`index.html` は次の順に読む。あとのファイルが前のファイルを上書きできる。

| ファイル | 中身 | 触る人 |
|---|---|---|
| `css/base.css` | トークン（色・書体・大きさ・形）・夜のノート・地（方眼紙）・リセット・画面の枠（`.app`・`.sec`）・`.sr-only` | 土台（#222）だけ |
| `css/parts.css` | 共通の部品（下に一覧） | 土台（#222）だけ |
| `css/screens/home.css` | ホーム・くわしく見る・棒人間とそのシート・今日のお知らせ（`.acct-box` `.home-*` `.up-*` `.abar` `.mascot*` `.graph-legend`） | ホーム（#223） |
| `css/screens/calendar.css` | カレンダー・日の詳細・予定のシート・準備のタスク・共有の相手（`.cal-*` `.cday` `.pill` `.task-mark` `.plan-*` `.task-ri*`） | カレンダー（#224） |
| `css/screens/ledger.css` | 家計簿・分析・毎月のお金・記録のシート・ATM（`.tab2` `.tb2` `.ldg-*` `.monthly-*` `.cat-chips` `.heat-*` `.wh-*` `.numpad` `.numkey` `.amount-display` `.wd-hist-item`） | 家計簿（#225） |
| `css/screens/shift.css` | シフト・今年の収入・シフトのシート・バイト先（`#sec-shift` `.salary-*` `.chk-day` `.year-*` `.month-bar*` `.color-swatch*` `.job-add-toggle`） | シフト（#226） |
| `css/screens/task.css` | タスク・起動時のお知らせ・編集のシート（`.task-*` `dialog.sheet.task-startup-dialog`） | タスクと設定（#227） |
| `css/screens/settings.css` | 設定（`.account-email` `.backup-*` `.import-*` `.share-*` `.info-box` `.cycle-box` `.cat-tag*` `.bill-*`） | タスクと設定（#227） |

- 画面のファイルには、D45 より前のルールをそのまま移してある。古い色（`#185FA5` など）や白い箱は、作り直すときに部品とトークンに置き換える
- **自分の画面のファイルだけを触る**。共通の部品・トークンが足りないときは、自分のファイルで作りこまずに、土台に足すよう親（コーディネーター）に知らせる
- 画面のファイルのセレクタは、その画面のクラス名（上の表）か、`#sec-<画面>` の下に書く。共通の部品のクラス（`.btn` `.fg` など）をそのまま書き換えない（ほかの画面も変わる）。画面だけで変えたいときは `#sec-task .check-row {…}` のように絞る
- CSS のファイルを足したら、`index.html` の `<link>`（`vite-ignore` 付き）と `sw.js` の `ASSETS` にも足す（`scripts/build-pages.sh` と `tests/sw.test.mjs` が確かめる）

## トークン（`css/base.css`）

### 色

| 名前 | 明るい表示 | 夜のノート | 使うところ |
|---|---|---|---|
| `--paper` | `#FFFFFF` | `#17223B` | 方眼紙の地。シールの白い面 |
| `--paper-2` | `#F2F6FA` | `#1F2C4A` | 紙の上の、少し色の付いた所（表の見出しの行など。なるべく使わない） |
| `--grid` | `#EEF3F8` | `#1D2A47` | 方眼の罫線。字の後ろで目立たないよう、紙に近い色にする（濃くしない） |
| `--grid-strong` | `#B4CCE0` | `#34496F` | グラフの目盛りの線（2マスごと） |
| `--ink` | `#2045A8` | `#A9C2FF` | 青インク: 金額・いちばん押すボタン・選んだもの・見出しの下線 |
| `--ink-edge` | `#14307A` | `#6E8BD6` | 青インクのシールの厚み・ふち |
| `--on-ink` | `#FFFFFF` | `#17223B` | 青インクで塗った所の上の字 |
| `--ink-tint` | 青インク 10% | 青インク 14% | うすく塗った所（入力中の欄・押したナビ） |
| `--red` | `#E0283B` | `#FF7A85` | 赤ペン: 期限切れ・足りない・いちばん低い・消す・まちがい |
| `--on-red` | `#FFFFFF` | `#17223B` | 赤ペンで塗った所の上の字 |
| `--sumi` | `#2A2E36` | `#E8ECF4` | 墨: ふつうの字・線・墨のシール |
| `--sumi-soft` | `#6A707C` | `#A4AFC5` | うすい墨: 補足の字（日付の曜日・説明） |
| `--rule` | 墨 30% | 墨 28% | 行の点線・区切り |
| `--fusen` | `#FFE45C` | `#E6CF55` | 付箋 |
| `--on-fusen` | `#2A2E36` | `#2A2E36` | 付箋の上の字（夜も黒い字） |
| `--tape` | `#8FD3C9` | `#7CC4B9` | マステ |
| `--on-tape` | `#2A2E36` | `#13203A` | マステの上の字 |
| `--scrim` | | | シートの後ろを暗くする幕 |

古い名前（`--color-background-primary` `--color-text-secondary` `--color-brand` `--color-danger` など）は、新しい名前の別名として残してある（TS の中の文字列や、作り直す前の画面のため）。新しく書くときは使わない。

### 書体と大きさ

| 名前 | 中身 | 使うところ |
|---|---|---|
| `--hand` | Klee One（600 だけ） | 手で書いた字: 金額・日付・名前・吹き出し・タスクの名前・まちがいの知らせ。クラスなら `.hand` |
| `--print` | Zen Kaku Gothic New（500・700・900） | 印刷したラベルの字: ふつうの字（500）・ラベルとボタン（700）・画面の見出し（900）。`body` の字 |

- 大きさ: `--fs-xs` 11px・`--fs-sm` 12.5px・`--fs-md` 14px・`--fs-lg` 16px・`--fs-xl` 18px・`--fs-2xl` 22px・`--fs-title` 26px。手書きは同じ大きさでも小さく見えるので、印刷の字より1段大きくする
- 入力欄の字は 16px 以上（小さいと iPhone が画面を拡大する）
- 書体は `src/fonts.ts` で入れる（@fontsource）。字の範囲ごとの小分けで、画面に出た字の分だけ読む。Service Worker は先読みせず、読んだときに貯める（`sw.js` の `FONT_CACHE`）。まだ貯まっていない字をオフラインで出すと、ふつうの書体で出る。太さを足すときは `src/fonts.ts` に足す（足すほど読む量が増えるので、要るときだけ）

### 形

| 名前 | 値 | 意味 |
|---|---|---|
| `--cell` | 18px | 方眼の1マス。余白はなるべくマスの倍数（9・18・36px） |
| `--lift` / `--lift-sm` | 4px / 3px | ラベルシールの厚み（小さいシールは 3px） |
| `--r-sticker` | 7px | ラベルシールの角 |
| `--r-sheet` | 14px | シートの上の角 |
| `--tap` | 44px | 押せる所の最小 |
| `--page-pad` | 18px（380px 以下は 12px） | 画面の左右の余白 |
| `--grid-bg` | | 方眼の罫線の絵。`background-image:var(--grid-bg);background-size:var(--cell) var(--cell)` |

## 部品（`css/parts.css`）

### ラベルシールのボタン

```html
<button class="btn primary"><span aria-hidden="true">＋</span> 支出を記録</button>  <!-- 青インク: その画面でいちばん押すもの（1画面に1つ） -->
<button class="btn">予定を追加</button>                                          <!-- 白いシール: ふつうのボタン -->
<button class="btn sumi">ATM</button>                                            <!-- 墨のシール: 目立たせたくない操作 -->
<button class="btn danger">削除</button>                                          <!-- 赤ペンのシール: 消す（.del も同じ） -->
```

- `.btn`・`.ui-btn`・`.sticker` は同じ見た目（前からの名前を残してある）。新しく書くときは `.btn`
- 大きさ: ふつうは高さ 48px。`.sm` は 44px（月送りの矢印・行の中の小さな操作）。`.full` は横いっぱい（52px）
- **押した**: `:active` で厚みの分だけ沈む（説明用に `.is-pressed`）。**押せない**: `disabled` で厚みがなくなり、ふちが点線
- **シールにしない、押せるもの**（D45 の追記。2026-12-03）: シールが並びすぎると、どれが大事な操作か分からなくなる。次の3つはシールにしない
  - 押すと開く行（家計簿の日付の行・毎月のお金の1行）: 行全体が押せる。右に青インクの矢印（`.ldg-day-arrow`・`.row-go`）だけを書き、押している間は行を `--ink-tint` で塗る
  - 行の中の「消す」（シフトの一覧）: うすい墨のゴミ箱（`.row-del`。枠も厚みもない。押せる大きさは 44px）。消したあと、`toast` で「元に戻す」を数秒出す
  - 画面の中の表示の切り替え（家計簿の「記録一覧・分析・毎月のお金」）: ノートの見出しのタブ。下に墨の線、選んでいるタブは青インクの字と太い下線
- 中に絵を入れるときは `<svg>`（`stroke="currentColor"`）。「→」を文字の後ろに足さない
- `.icon-btn`: 絵だけの丸いシール（44px。閉じる・設定・編集）。`aria-label` を必ず付ける。今いる画面のもの（設定を開いている歯車）は `.active` で押しこまれた形

### 選ぶもの（選んだ状態）

```html
<div class="pay-chips" role="group" aria-label="種類">
  <button type="button" class="chip" aria-pressed="true">支出</button>
  <button type="button" class="chip" aria-pressed="false">収入</button>
</div>
```

- `.chip`（`.pay-chip` も同じ）は小さいシール（厚み 3px）。**選んだもの**（`aria-pressed="true"` か `.sel`）は、押しこまれて青インクが付いた形になる
- 選んだ状態は色だけでなく、沈んだ形でも分かる。読み上げのために `aria-pressed` を付ける

### 画面の上の見出し・下のナビ

- `.page-title`: ノートの上の行。印刷の字の 900・26px、下に青インクの線。右の歯車（`.top-actions`）の場所を空けてある。画面ごとに1つ、`.sec` のいちばん上
- `.bottom-nav` > `.nav-item`: インデックスシール。今の画面（`.active`）だけが青インクで塗られ、上に飛び出す。絵は線の SVG（`stroke-width="2"`、22px）

### マステの見出し

```html
<span class="tape-label bleed">今日</span>  <span class="tape-label late">期限切れ</span>
```

- まとまりの名前（「期限切れ」「今日」「11月」「残高の推移」）。押せない
- `.bleed`: 画面の左端からはみ出して貼る（左の余白の分）。`.late`: 赤ペンのしま（期限切れ・足りない）
- まとまりの中の説明の見出しは `.st`（印刷の字の 700・13px。マステなし）

### 付箋

```html
<aside class="fusen">
  <p class="fusen-title">今日のお知らせ</p>
  <p class="hand">19:00〜 飲み会</p>
</aside>
```

- 押せない、今日だけ・今だけのお知らせ。少し傾けて、上をマステで留める。1画面に1〜2枚まで（たくさん貼ると目立たなくなる）
- `.flat`: 傾けない（長い文）。`.no-tape`: マステなし
- 付箋の上の字は夜も黒い（`--on-fusen`）

### 手書きの文字・赤ペン

- `.hand`: 手で書いた字（Klee One 600）。色はそのまま。青インクで書くときは `.ink-text` を足す
- `.redpen`: 赤ペンの書きこみ（期限切れ・足りない・いちばん低い）
- `.circled`: 赤ペンの丸で囲む（いちばん低い日など、1画面に1つ）

### 紙に直接書いたまとまり

- `.card`: 箱にしない。紙の上のまとまりとして、下を 26px 空けるだけ（白い面・枠・影はない）
- `.ri`: 1行。下を点線（`--rule`）で区切る。`.ri-note` は右の補足
- `.metrics` > `.met`（`.met-l` ラベル・`.met-v` 手書きの数字）: 横に3つ並べる数字
- `.month-nav`: 月送り（`.btn.sm` の矢印 2つと、真ん中の `.month-nav-label`）
- `.badge`（`.bs0`〜`.bs4` `.bexp` `.binc` など）: 種類の印。小さなマステの切れはし。`.empty`: 空のときの手書きの一言（何をすればよいかを書く）
- `.chart-wrap`: グラフの置き場所（高さ 200px）

### 下線の入力欄

```html
<div class="fg">
  <label for="x-name">名前</label>
  <input id="x-name" placeholder="ランチ、交通費など">
  <div class="hint">補足</div>
</div>
<input class="write" aria-label="やること" placeholder="やることを書く">  <!-- .fg の外で使うとき -->
```

- 紙に下線を引き、その上に手書きで書く（Klee One 18px）。箱にしない。書いている欄は、下線が青インクになり、うすく塗られる
- `select` には右に「∨」が出る。`textarea` は罫線のノート（28px ごと）
- 横に並べる: `.fgr`（2つ）・`.fgr3`（3つ）
- まちがいの知らせ: `.form-err`（赤ペンで書きこむ。`role="alert"`・`hidden` で出し入れ）
- チェックボックス・ラジオは、ブラウザの部品に青インクの色を付けるだけ（`accent-color`）

### チェックの箱

```html
<div class="check-row">            <!-- src/react/parts.tsx の CheckRow が作る -->
  <label class="check"><input type="checkbox"><span class="check-box" aria-hidden="true"></span></label>
  <div class="check-body"><div class="check-title">レポートを出す</div><div class="check-sub">11/10（火）まで</div></div>
</div>
```

- 押すと沈む小さなシール（26px）。済んだら、赤ペンでチェックを書く（箱からはみ出す）。済んだ行（`.check-row.done`）は名前に線を引いて薄くする
- 入力欄なしで印だけ出すときは `<span class="check-box is-done">`

### シート・ダイアログ

- 下からせり上がる、方眼紙の1枚。上の角は丸く、上に墨の線
- `<dialog class="sheet">`（新しく作るときはこちら。後ろを触れない・Esc で閉じる。`src/react/parts.tsx` の `Sheet`）。中の上に `.sheet-head`（`h2` と閉じる `.icon-btn`。下に青インクの線）
- `.mbg` > `.modal`（前からの作り。`src/react/parts.tsx` の `Modal`）。上の真ん中の `.modal-handle` はマステの切れはし。見出しは `h3`
- 後ろの幕は `--scrim`
- 下の並び（キャンセル・保存）は、右に `.btn` と `.btn.primary`。消すは左に `.btn.danger`

### 短い知らせ・同期の知らせ

- `.toast`: 画面の下に数秒だけ出す、小さな付箋（出すのは `src/ui.ts` の toast、描くのは `src/react/parts.tsx` の `ToastView`）。中のボタンは `.ui-btn`
- `.sync-banner`: 保存の失敗・競合。赤ペンのふちの紙。`.sync-pill`: 送信待ちの件数（左上の付箋の切れはし）

## グラフ

canvas（Chart.js）で描く。

- 目盛りの線は `--grid-strong`（よこの線だけ）。軸は墨
- **ホームの「くわしく見る」の残高の推移**（D45 の追記。2026-12-03。前の階段の線から、見やすかった前の折れ線に戻した）: 青インク（`--ink`）の折れ線と、線の下のうすい塗り。0 を下回る所は線も塗りも赤ペン。¥0 は赤ペンの点線。点はお金が動いた日、白い点は今日、いちばん低い日は赤ペンの大きい点
- **線を押すと、その日の数字が付箋の吹き出しに出る**（日付・残高・その日のお金の動き）
- 目盛りの字は手書き（`--hand` 600・11.5px・`--sumi-soft`）
- canvas に色を渡すときは `src/theme.ts` の `token('--ink')` で読み、`onThemeChange(描き直す関数)` で夜のノートに切り替わったときに描き直す
- 予定・バイト先の色（`src/palette.ts` の `PLAN_COLORS`）は、まだ D45 より前の色。作り直すときに、夜のノートでも読めるかを確かめる

## 夜のノート（暗い表示）の決まり

端末が暗い表示のときは、**紺色の方眼紙に、白っぽいインクで書いたノート**になる（`@media (prefers-color-scheme: dark)` でトークンが入れ替わる）。

- トークンで書けば、自動で夜のノートになる。色を直接書くと、夜に読めなくなる
- 青インクは、夜は明るい青（`#A9C2FF`）。青インクで塗ったシールの上の字は、紺（`--on-ink`）になる。`color:#fff` と直接書かない
- 赤ペンは、夜は明るい赤（`#FF7A85`）。赤で塗った所の上の字は `--on-red`
- 付箋とマステは、夜も紙の文房具のまま（少しだけ暗くした黄色と青緑）。上の字は黒いまま（`--on-fusen` `--on-tape`）
- 影は夜はほとんど見えないので、厚み（`--lift`）とふちの線で押せることを伝える
- 色を足すときは、明るい表示と夜のノートの両方に書き、どちらでも字が読めるか（コントラスト 4.5 以上）を確かめる
- 確かめ方: Chrome の開発者ツールの Rendering → 「Emulate CSS media feature prefers-color-scheme: dark」。画面比較（`npm run test:screens`）は明るい表示だけを撮る

## 動き

- 押したときに沈む（0.05 秒）ことと、シートが出入りすることのほかは、動きを足さない。1画面に1つまで（ホームの棒人間など）
- `prefers-reduced-motion: reduce` の人には止める（部品は止めてある）

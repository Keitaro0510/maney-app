# 見た目の決まり（D51「景色」）

maney の見た目は「iPhone のアプリの作法」に、maney だけの景色（棒人間が立つ丘）を足したもの。D45 の「文房具ノート」（方眼・手書きの書体・マステ・付箋）は、D51 で置き換えた。決まった経緯は [DECISIONS.md の D51](DECISIONS.md)、動く見本は [design/ios-mock.html](design/ios-mock.html)。

画面や部品を作る・直すときは、スキル `maney-design`（[.claude/skills/maney-design/SKILL.md](../.claude/skills/maney-design/SKILL.md)）を読む。部品ごとの細かい値（大きさ・色・動き）はスキルにまとめてあり、この文書は「どこに何があるか」を書く。

## いちばん大事な決まり

- **新しい画面や部品の形は、先に見本に足して、ユーザーが iPhone で触って決める**（D51）。決まったら D51 に「決定」を書き、スキルを直す
- 背景はいつも「景色」。ホームは上が空・下が丘（手前の丘の形は、これから90日の口座の残高）。ほかの画面は丘の地面の色（濃い緑）を地にして、字は白
- 部品は1つの役目に1つ。同じ見た目のものは `src/react/parts.tsx` の部品を使い、画面ごとに作らない
- 動き・手ざわりは Emil Kowalski の skills（emil プラグイン）で決め、点検する（下の「点検」）
- 棒人間は必ず残す

## ファイル

| ファイル | 中身 |
|---|---|
| `src/styles/app.css` | Tailwind（v4）の読み込み、トークン（`:root` の変数）、どの画面でも使う部品の CSS（ナビ・一覧・ボタン・ガラスの四角・タブバー・シート・押した先のページ・ログイン） |
| `src/styles/screens/<画面>.css` | その画面だけで使う CSS（ホーム・カレンダー・家計簿・シフト・タスク・設定）。`app.css` が `@import` する |
| `src/react/parts.tsx` | 共通の部品（React）。下の「部品」 |
| `src/react/icons.tsx` | 線の絵（`Icon`） |
| `src/app.tsx` | アプリの枠（タブのページ・浮かぶタブバー・右上の設定のボタン・押した先の設定） |
| `src/screens/home-land.tsx`・`src/mascot-wander.ts` | ホームの丘と、ぶらぶらする棒人間 |

CSS は Vite が読み（`src/main.ts` が `import './styles/app.css'`）、ビルドで指紋付きの `assets/*.css` になって、`sw.js` の先読みに入る。書体はファイルを持たず、端末の字（iPhone ではヒラギノと SF Pro）を使う。

## トークン（`src/styles/app.css` の `:root`）

明るい表示・暗い表示は `light-dark()` で1か所に書く。Tailwind の色（`bg-ground`・`text-label-2` など）も同じ変数を指し、決まりにない色は Tailwind からも使えない（`@theme inline` で `--color-*` を消している）。

| まとまり | 変数 |
|---|---|
| 字 | `--label`（白）・`--label-2`（85%）・`--label-3`（55%）・`--sep`（線） |
| 景色 | `--sky1`・`--sky2`（空）・`--hill1`・`--hill2`（奥と中の丘）・`--ground`・`--ground2`（地面）・`--flag`（いちばん低い日の旗）・`--star` |
| 空の上の字 | `--hero`（明るい表示は墨 `#21302B`、暗い表示は白）・`--hero-2` |
| ガラス | `--card`（四角の地）・`--pnl-edge`（縁）・`--pnl-on`（押している間）・`--pill`（ガラスのボタン）・`--glass`（タブバー）・`--sheet-bg`（シート） |
| いちばん大事なボタン | `--pri-bg`（白）・`--pri-fg`（濃い緑） |
| 意味の色 | `--green`（入る・よい）・`--red`（足りない・期限切れ）・`--low`（いちばん低い）・`--c-in`・`--c-card`・`--c-bill`（お金の動きの種類）・`--c-plan`・`--c-shift`・`--c-money`（カレンダーの点） |
| 動き | `--ease`（シート・押した先 `cubic-bezier(.32,.72,0,1)`）・`--out`（押したとき・出るとき `cubic-bezier(.23,1,.32,1)`） |
| 端末 | `--sat`・`--sab`（上下の安全な余白） |

## 部品（`src/react/parts.tsx`）

| 部品 | 使う所 |
|---|---|
| `Page`・`LargeTitle` | タブのページ。大きな題が、送ると上のバーに小さく入る |
| `SubPage` | 押した先のページ（右から入る。左上の戻るボタン） |
| `Panel`・`PanelHeading` | ガラスの四角（ホームの「これからのお金」など） |
| `Group`・`RowLink`・`RowField`・`RowLine`・`Ico` | 設定などの一覧（まとまりごとの角丸の箱） |
| `ActionButton`・`GlassButton`・`GlassPill` | 主な操作（白か、ガラス）・丸いガラスのボタン |
| `Seg`・`SmallSeg`・`Chip`・`Switch` | 選ぶもの（区切りの切り替え・チップ・スイッチ） |
| `Money`・`Yen` | 金額（`Money` は NumberFlow で数えながら変わる） |
| `BottomSheet` | 下から出るシート（Base UI の Drawer。引き下げて閉じる・Esc で閉じる・開いたボタンにフォーカスが戻る） |
| `Keypad`・`AmountDisplay`・`padNext` | 数字キーで金額を入れる（キーボードを出さない） |
| `DatePicker` | 日付をいくつでも選ぶ小さなカレンダー（シフトと予定） |
| `ToastView` | 短い知らせ（Sonner） |
| `Fig` | 棒人間のいつもの立ち姿 |

ライブラリは役目ごとに1つ: Tailwind・Base UI（Drawer・Switch）・Sonner・NumberFlow（D51）。

## グラフ

自作の SVG（ホームの残高の見通し・シフトの年の収入・家計簿の分析）。描き方はスキル `dataviz` に合わせる（線 2px・点 8px 以上・目盛りは控えめ・指でなぞると値が出る・色だけに頼らない）。

## 暗い表示

同じ景色の夜（空は星空・丘と地面は暗い緑）。ガラスと字の決まりは同じで、トークンが `light-dark()` で切り替わる。`prefers-reduced-transparency` では、ガラスをやめて塗りにする。

## 動き

- 押したら `scale(.96)` 前後で 0.14s（`--out`）。押した瞬間に反応する（`:active`）。ホバーの見た目は `(hover: hover) and (pointer: fine)` のときだけ
- シート・押した先のページは `--ease` で 0.5s。シートは指に 1:1 でついてきて、速く払っても閉じる
- 横に払う所（給料のカード・カレンダーの月）は、離した速さから止まる所を決めて寄せる
- `prefers-reduced-motion` では、動きを止めて薄く切り替えるだけにする（棒人間も動かさない）
- 棒人間の動きの決まりは、スキルの「棒人間（ホームの丘）」

## 点検

作った画面は、emil プラグインの skills で点検する: スマホでの手ざわり（`emil:mobile-native`）・壊れやすい中身（`emil:break-ui`）・動き（`emil:review-animations`）。最後は iPhone の実機で確かめる（ブラウザの端末の表示では、押したときの色・高さの 100vh・ノッチなどは確かめられない）。

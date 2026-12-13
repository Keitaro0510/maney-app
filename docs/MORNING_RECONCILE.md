# 毎朝の明細の照合（D52）

claude.ai のスケジュールタスクで、毎朝1回、Claude に銀行・カードの明細を読ませて、家計簿と照合した提案を残してもらう。承認はアプリの「Claude の提案」で行う。

## タスクを作る前に

- claude.ai のコネクタに **maney**・**Moneytree**・**Gmail** をつないでおく
- maney のコネクタは、**一度つなぎ直す**（`reconcile_statement`・`list_categories` は 2026-12-12 に足したので、つなぎ直すまで claude.ai に出てこない。D37）
- maney のツールのうち、`reconcile_statement`・`propose_card_bill`・`propose_salary` を「常に許可」にする（「毎回確認する」だと、だれも見ていない朝に止まる）
- 時刻は朝（例: 7:13）。ちょうどの時刻（7:00 など）は、ほかのタスクと重なって遅れやすい

## タスクの文

```text
maney の家計簿を、銀行・カードの明細と照合して、提案を残してください（D52）。
ユーザーは見ていないので、質問はせず、下の決まりどおりに進めてください。
maney のツールがエラーになったら、それ以上は書き込まず、何が起きたかを短くまとめて終わってください。

1. maney を読む
   - list_cards・list_categories・list_fixed_costs・list_jobs・list_card_bills・list_salaries
   - list_proposals（status: pending）。承認待ちに同じものがあれば、もう出さない

2. Moneytree を読む
   - list-accounts で口座を確かめ、list-transactions で「10日前〜今日」の明細を全口座ぶん読む

3. Gmail を読む（PayPayカード。アプリから申し込んだので Moneytree にはつなげない）
   - 検索: from:paypaycard-info@mail.paypay-card.co.jp newer_than:10d
   - 件名「PayPayカード（Visa）利用速報」: 本文の「店名・利用日時・金額」を、手順5の明細の行にする
   - 件名「〇月の請求金額のお知らせ」で「確定 ○○ 円」とあるもの: 手順4の引き落とし額にする（card: paypayカード、month: 支払い日の月）
   - 「請求予定金額のお知らせ（仮確定）」・お知らせ・広告は使わない

4. 引き落とし額と給料（reconcile_statement には渡さない）
   - 銀行の明細のカード会社への引き落とし（例: 「自払 ミツビシUFJニコス」→ MUFG、楽天カード → 楽天カード、PayPayカード → paypayカード）と、手順3の「請求金額のお知らせ（確定）」は、propose_card_bill（card・引き落とされる月・額）
   - 給料の振り込みは propose_salary（job・振り込まれる月・額・振り込まれた日）
   - list_card_bills・list_salaries の実額がすでに同じ額なら出さない。承認待ちに同じカード・同じ月があれば出さない

5. 明細の行を照合する（reconcile_statement）
   - 渡すもの:
     - カードの明細（Moneytree の楽天カード）の支出の行
     - 手順3の PayPayカードの利用速報
     - 銀行の明細のうち、手順4に入らず、毎月のお金（list_fixed_costs）にもなく、ATM の出し入れでも自分の口座どうしの移動でもない振込・口座振替（card は省く。入金は direction: income）
   - 行の書き方:
     - source: Moneytree は「institution_entity_key/institution_account_name」（例: rakuten_card/楽天カード(Visa)）。PayPayカードのメールは「paypay_card_mail/PayPayカード」。毎回同じ形にする（同じ行を二度提案しないための印になる）
     - date: 使った日（メールは届いた日ではなく、本文の利用日時の日付）
     - amount: 金額の絶対値（円）。direction: 支出は expense、入金は income
     - description: Moneytree は transaction_description をそのまま。PayPayカードのメールは「店名 HH:MM」（例: 蛙之介 溝の口店 20:39）
     - name: 読みやすい店名に直す（例: スキヤ → すき家、UBER *EATS → Uber Eats。分からない店名はそのまま）
     - category: list_categories の名前から選ぶ（Moneytree のカテゴリも参考に）。Suica・モバイルSuica へのチャージは交通費（チャージ＝支出）
     - card: maney のカード名（楽天カード・paypayカード）
   - カードの返金・取り消し（入金の向きの行）は渡さない
   - 照合済み・提案済みの行は、ツールが自動で除くので、前の日と重なってよい
   - 40行を超えるときは分けて呼ぶ。note には「明細の照合（〇/〇〜〇/〇。Moneytree・PayPayカードのメール）」と書く

6. 最後に、短くまとめる
   - 提案した件数（記録の追加・明細で置き換え・引き落とし額・給料）
   - 提案できなかった行と、その理由（カードやカテゴリが見つからない など）
```

## 拾えないもの

- **PayPayアプリの QR 払い（PayPayクレジット）**: 利用速報のメールは来ず、ウォレットにも出ない。今のまま手で入れる。合計は、毎月の「請求金額のお知らせ（確定）」とゆうちょの引き落としで合わせる
- **Apple Pay（QUICPay）・300円未満・毎月の継続払い**: 利用速報のメールは来ない。今のまま手で入れる（タッチ決済を iPhone のショートカット〈C〉で拾う案は、2026-12-13 に保留にした。D52 の追記）
- 三菱UFJカード（ニコス）: Moneytree の連携が終わっていて、1件ずつの明細は取れない（引き落とし額だけ）

# 論点の記録: 大関さんのデザインを全画面に入れる

- 機能名: studio-design
- 確認のページ: https://claude.ai/artifact/G81RaULczTwKQ1Lzza1XGY
- 進み具合: docs/discussions/studio-design.progress.json

## 背景

大関さんが、MVP1の26画面のデザインを自分で描き直した（PDF、2026-12-18）。画面の並びと中身はMVP1のワイヤーフレームとほぼ同じで、違いは見た目の決まりにある。暗い表示だけ、公演の絵、色の札、明るい黄色の差し色である。このデザインを全画面に入れる前に、今の決まり（`docs/ui-guidelines.md`）と食い違う8点を決めた。

## 前提

- PDFの各画面は`docs/design-assets/screens/studio/`に画像で置いた。ファイル名は画面の番号と名前である。
- 色の値は、PDFの画像から測った。
- まだ作っていない6画面（S-04、S-20、S-14〜S-17）の見本の合意も、この記録に残す。参戦記録のS-19は参戦記録の論点の記録に残す。
- 参戦記録の画面（S-11、S-18、S-19）の合意は、参戦記録の論点の記録（PR #401）に残す。

## 論点

### 明るい表示を残すか

<!-- id: studio-theme -->

- 工程: 設計
- 種類: 画面
- 優先度: 高
- 状態: 決定
- 領域: 画面の体験
- なぜ今: PDFは暗い表示だけで、今のアプリは明るい表示が既定である。色の決まりを書き直す前に決める。
- 根拠: ボード https://claude.ai/artifact/G81RaULczTwKQ1Lzza1XGY、PDFの全画面（docs/design-assets/screens/studio/）、apps/web/src/styles/app.css
- 選択肢:
  - A) 暗い表示だけにする
    - 利点: PDFの色をそのまま使える。色の組が1つで済む
    - 欠点: 端末を明るい設定にしていても暗い画面になる
  - B) 明るい表示も残す
    - 利点: 端末の設定に合う
    - 欠点: PDFに見本が無く、明るい色の組を別に作って確かめる必要がある。直す量が約2倍
- 推奨: A（PDFに明るい表示が無く、見本と合っているかを確かめる材料が無い。あとで足せる）
- 決定: A
- 推奨と同じか: 同じ
- 理由: ボードの答え「1A 2C 3A 4A 5A 6A 7A 8A」（2026-12-18 11:11、大関さん）
- 選ばなかった理由: Bは見本の無い色の組を作ることになり、直す量が約2倍になる
- 反映先: docs/ui-guidelines.md、docs/agents/screen-design.md
- 決めた日: 2026-12-18


### 公演の絵をどう用意するか

<!-- id: studio-artwork -->

- 工程: 設計
- 種類: アプリの決まり
- 優先度: 高
- 状態: 決定
- 領域: 画面の体験
- なぜ今: PDFの公演のカードとサムネイルは絵で、今のデータに絵は無い。
- 根拠: ボード https://claude.ai/artifact/G81RaULczTwKQ1Lzza1XGY、docs/design-assets/screens/studio/s06-concert-list.jpg、docs/design-assets/screens/studio/s18-my-attendances.jpg
- 選択肢:
  - A) 絵を数枚アプリに入れ、アーティストの色で選ぶ
    - 利点: データもAPIも変えない
    - 欠点: 同じアーティストの公演は同じ絵になる
  - B) 今の色のグラデーションに模様を重ねる
    - 利点: 絵を作らない
    - 欠点: PDFより平らな見た目になる
  - C) 公演ごとに絵を選べるようにする
    - 利点: 公演ごとに見た目を変えられる
    - 欠点: 公演に絵の欄が増え、要件・API・DBの変更が要る
- 推奨: A（DBとAPIを変えずにPDFの見た目に近づく）
- 決定: C
- 推奨と同じか: 違う
- 理由: ボードの答え「1A 2C 3A 4A 5A 6A 7A 8A」（2026-12-18 11:11、大関さん）
- 選ばなかった理由: Aは同じアーティストの公演が同じ絵になる。Bは絵が無くPDFから離れる
- 反映先: docs/ui-guidelines.md。公演に絵の欄を足す要件・API・DBの変更は、別の回で問う
- 決めた日: 2026-12-18


### 半券の形（ミシン目・くぼみ・はんこ）を残すか

<!-- id: studio-ticket-shape -->

- 工程: 設計
- 種類: 画面
- 優先度: 高
- 状態: 決定
- 領域: 画面の体験
- なぜ今: 今の決まりは公演と申込のカードを紙のチケットの形にしている。PDFは絵のカードと色の札である。
- 根拠: ボード https://claude.ai/artifact/G81RaULczTwKQ1Lzza1XGY、docs/design-assets/screens/studio/s13-ticket-application.jpg、docs/design-assets/screens/studio/s07-concert.jpg
- 選択肢:
  - A) PDFどおり絵のカードと色の札にする
    - 利点: PDFと同じになる。部品が減る
    - 欠点: 紙のチケットらしさが薄れる
  - B) 次の公演のカードだけ半券の形を残す
    - 利点: yoinらしさを残せる
    - 欠点: PDFに無い形を描き足すことになる
- 推奨: A（段階表示と期限の面で状態が読め、はんこが無くても困らない）
- 決定: A
- 推奨と同じか: 同じ
- 理由: ボードの答え「1A 2C 3A 4A 5A 6A 7A 8A」（2026-12-18 11:11、大関さん）
- 選ばなかった理由: BはPDFに無い形で、もう一度見本が要る
- 反映先: docs/ui-guidelines.md
- 決めた日: 2026-12-18


### 公演の残り7日のカウントダウンを残すか

<!-- id: studio-countdown -->

- 工程: 設計
- 種類: 画面
- 優先度: 高
- 状態: 決定
- 領域: 画面の体験
- なぜ今: 今の決まりは残り7日を切ると日・時・分・秒を出す。PDFは「あと○日」の札だけである。
- 根拠: ボード https://claude.ai/artifact/G81RaULczTwKQ1Lzza1XGY、docs/design-assets/screens/studio/s07-concert-today.jpg
- 選択肢:
  - A) 札だけにする
    - 利点: PDFと同じ。当日は座席と入場の案内を優先できる
    - 欠点: 秒まで動く表示が無くなる
  - B) 7日を切ったら日・時・分・秒も出す
    - 利点: 直前の高まりを出せる
    - 欠点: PDFに置き場所が無く、見本を描き足す必要がある
- 推奨: A（PDFの当日の画面に置き場所が無い）
- 決定: A
- 推奨と同じか: 同じ
- 理由: ボードの答え「1A 2C 3A 4A 5A 6A 7A 8A」（2026-12-18 11:11、大関さん）
- 選ばなかった理由: BはPDFに無い部品で、見本を描き足す必要がある
- 反映先: docs/ui-guidelines.md
- 決めた日: 2026-12-18


### 下のタブの上の「次の期限の帯」を残すか

<!-- id: studio-deadline-ribbon -->

- 工程: 設計
- 種類: 画面
- 優先度: 高
- 状態: 決定
- 領域: 画面の体験
- なぜ今: 今は要件F-17で下のタブの上に一番近い期限の帯を出している。PDFには帯が無い。
- 根拠: ボード https://claude.ai/artifact/G81RaULczTwKQ1Lzza1XGY、docs/design-assets/screens/studio/s05-home.jpg、docs/requirements/first-slice.md のF-17
- 選択肢:
  - A) 帯をやめる
    - 利点: PDFと同じ。下のタブだけになる
    - 欠点: ホーム以外の画面では期限が見えない。要件F-17と試験の観点を直す
  - B) 帯を残す
    - 利点: どの画面でも期限が見える
    - 欠点: PDFに無い部品を重ねる
- 推奨: A（期限はホームの「次にすること」で見え、PDFに帯を置く余白が無い）
- 決定: A
- 推奨と同じか: 同じ
- 理由: ボードの答え「1A 2C 3A 4A 5A 6A 7A 8A」（2026-12-18 11:11、大関さん）
- 選ばなかった理由: BはPDFに無い部品を全画面に重ねる
- 反映先: docs/ui-guidelines.md。要件F-17と試験の観点の直しは、帯を外す画面のPRと同じ回で行う
- 決めた日: 2026-12-18


### 波形のロゴをどこまで使うか

<!-- id: studio-logo -->

- 工程: 設計
- 種類: 画面
- 優先度: 高
- 状態: 決定
- 領域: 画面の体験
- なぜ今: PDFには音の波形の印と「yoin」の文字のロゴがある。ホーム画面のアイコンは半券の形である。
- 根拠: ボード https://claude.ai/artifact/G81RaULczTwKQ1Lzza1XGY、docs/design-assets/screens/studio/s01-login.jpg、docs/design-assets/icon/
- 選択肢:
  - A) ロゴは画面の中だけにする
    - 利点: アイコンを描き直さずに済む
    - 欠点: アイコンと画面の中のロゴの形が違う
  - B) アイコンも波形のロゴに替える
    - 利点: 形がそろう
    - 欠点: アイコンの見本がPDFに無く、別に描いて確かめる
- 推奨: A（アイコンはPDFに無く、替えるなら別に見本が要る）
- 決定: A
- 推奨と同じか: 同じ
- 理由: ボードの答え「1A 2C 3A 4A 5A 6A 7A 8A」（2026-12-18 11:11、大関さん）
- 選ばなかった理由: Bは見本の無いアイコンを描くことになる
- 反映先: docs/ui-guidelines.md
- 決めた日: 2026-12-18


### 参戦記録の3画面は、どちらの見本で作るか

<!-- id: studio-attendance-source -->

- 工程: 設計
- 種類: 画面
- 優先度: 高
- 状態: 決定
- 領域: 画面の体験
- なぜ今: PR #401が前のキャンバスの見本で参戦記録の画面の合意を残そうとしている。PDFの形はそれと違う。
- 根拠: ボード https://claude.ai/artifact/G81RaULczTwKQ1Lzza1XGY、docs/design-assets/screens/studio/s11-attendance-record.jpg、docs/design-assets/screens/studio/s18-my-attendances.jpg、docs/design-assets/screens/studio/s19-artist-summary.jpg、PR #401
- 選択肢:
  - A) PDFを見本にする
    - 利点: 画面のコードを書く前なので作り直しが無い
    - 欠点: #401の見本の画像を差し替える
  - B) 前のキャンバスのまま作る
    - 利点: #401をそのままマージできる
    - 欠点: あとでPDFの形に作り直す回が1つ増える
- 推奨: A（まだ画面のコードは書かれていない）
- 決定: A
- 推奨と同じか: 同じ
- 理由: ボードの答え「1A 2C 3A 4A 5A 6A 7A 8A」（2026-12-18 11:11、大関さん）
- 選ばなかった理由: Bは作り直しが1回増える
- 反映先: docs/discussions/attendance.md（PR #401）
- 決めた日: 2026-12-18


### PDFにあって要件に無い欄をどうするか

<!-- id: studio-scope -->

- 工程: 設計
- 種類: 設計
- 優先度: 高
- 状態: 決定
- 領域: 画面の体験
- なぜ今: PDFのメンバーと招待（S-21）に、招待リンクの「参加人数の上限」とメンバーごとの「管理」の選択がある。どちらも今の要件に無い。
- 根拠: ボード https://claude.ai/artifact/G81RaULczTwKQ1Lzza1XGY、docs/design-assets/screens/studio/s21-members.jpg
- 選択肢:
  - A) 見た目だけ取り込み、その欄は出さない
    - 利点: 画面の直しがDBの変更を待たない
    - 欠点: PDFと少し違う画面になる
  - B) 今回の直しに含める
    - 利点: PDFと同じになる
    - 欠点: 要件・API・DBの変更が先に要る
- 推奨: A（今回は見た目を入れる作業である）
- 決定: A
- 推奨と同じか: 同じ
- 理由: ボードの答え「1A 2C 3A 4A 5A 6A 7A 8A」（2026-12-18 11:11、大関さん）
- 選ばなかった理由: Bは画面の直しがDBの変更を待つことになる
- 反映先: docs/ui-guidelines.md。2つの欄はグループの管理の回の要件で問う
- 決めた日: 2026-12-18

### グループの切り替え（S-04）の見本をPDFの画面にするか

<!-- id: screen-group-switch -->

- 工程: 設計
- 種類: 画面
- 優先度: 高
- 状態: 決定
- 領域: 画面の体験
- なぜ今: まだ作っていない画面で、大関さんのPDFに見本がある。新しい画面は合意してから実装に渡す（docs/agents/screen-design.md）。
- 根拠: ボード https://claude.ai/artifact/G81RaULczTwKQ1Lzza1XGY、docs/design-assets/screens/studio/s04-group-switch.jpg
- 選択肢:
  - A) PDFの画面をそのまま合意の見本にする
    - 利点: 大関さんが描いた見本をそのまま使え、同じものを2回見ずに済む
    - 欠点: PDFには読み込みに失敗したときの表示が無い
  - B) 機能の回で、要件に合わせた見本を改めて出す
    - 利点: 要件に合わせて描ける
    - 欠点: 同じ見本を描き直して見ることになる
- 推奨: A（大関さん自身が描いた見本で、要件と食い違う所だけその回で聞けばよい）
- 決定: A
- 推奨と同じか: 同じ
- 理由: 決定のカード「まだ作っていない6画面は、PDFの画面をそのまま合意の見本にしてよいか」で「PDFをそのまま合意にする」を選んだ（2026-12-18 11:25、大関さん）
- 選ばなかった理由: Bは同じ見本の描き直しになる
- 反映先: docs/design-assets/screens/studio/s04-group-switch.jpg。要件と食い違ったら要件に従い、そこだけ大関さんに聞く
- 決めた日: 2026-12-18


### グループの設定（S-20）の見本をPDFの画面にするか

<!-- id: screen-group-settings -->

- 工程: 設計
- 種類: 画面
- 優先度: 高
- 状態: 決定
- 領域: 画面の体験
- なぜ今: まだ作っていない画面で、大関さんのPDFに見本がある。新しい画面は合意してから実装に渡す（docs/agents/screen-design.md）。
- 根拠: ボード https://claude.ai/artifact/G81RaULczTwKQ1Lzza1XGY、docs/design-assets/screens/studio/s20-group-settings.jpg
- 選択肢:
  - A) PDFの画面をそのまま合意の見本にする
    - 利点: 大関さんが描いた見本をそのまま使え、同じものを2回見ずに済む
    - 欠点: PDFには読み込みに失敗したときの表示が無い
  - B) 機能の回で、要件に合わせた見本を改めて出す
    - 利点: 要件に合わせて描ける
    - 欠点: 同じ見本を描き直して見ることになる
- 推奨: A（大関さん自身が描いた見本で、要件と食い違う所だけその回で聞けばよい）
- 決定: A
- 推奨と同じか: 同じ
- 理由: 決定のカード「まだ作っていない6画面は、PDFの画面をそのまま合意の見本にしてよいか」で「PDFをそのまま合意にする」を選んだ（2026-12-18 11:25、大関さん）
- 選ばなかった理由: Bは同じ見本の描き直しになる
- 反映先: docs/design-assets/screens/studio/s20-group-settings.jpg。要件と食い違ったら要件に従い、そこだけ大関さんに聞く
- 決めた日: 2026-12-18


### 品目の下書き（S-14）の見本をPDFの画面にするか

<!-- id: screen-merch-draft -->

- 工程: 設計
- 種類: 画面
- 優先度: 高
- 状態: 決定
- 領域: 画面の体験
- なぜ今: まだ作っていない画面で、大関さんのPDFに見本がある。新しい画面は合意してから実装に渡す（docs/agents/screen-design.md）。
- 根拠: ボード https://claude.ai/artifact/G81RaULczTwKQ1Lzza1XGY、docs/design-assets/screens/studio/s14-merch-draft.jpg、docs/design-assets/screens/studio/s14-merch-draft-error.jpg
- 選択肢:
  - A) PDFの画面をそのまま合意の見本にする
    - 利点: 大関さんが描いた見本をそのまま使え、同じものを2回見ずに済む
    - 欠点: PDFには読み込みに失敗したときの表示が無い
  - B) 機能の回で、要件に合わせた見本を改めて出す
    - 利点: 要件に合わせて描ける
    - 欠点: 同じ見本を描き直して見ることになる
- 推奨: A（大関さん自身が描いた見本で、要件と食い違う所だけその回で聞けばよい）
- 決定: A
- 推奨と同じか: 同じ
- 理由: 決定のカード「まだ作っていない6画面は、PDFの画面をそのまま合意の見本にしてよいか」で「PDFをそのまま合意にする」を選んだ（2026-12-18 11:25、大関さん）
- 選ばなかった理由: Bは同じ見本の描き直しになる
- 反映先: docs/design-assets/screens/studio/s14-merch-draft.jpg、docs/design-assets/screens/studio/s14-merch-draft-error.jpg。要件と食い違ったら要件に従い、そこだけ大関さんに聞く
- 決めた日: 2026-12-18


### グッズリスト（S-15）の見本をPDFの画面にするか

<!-- id: screen-merch-list -->

- 工程: 設計
- 種類: 画面
- 優先度: 高
- 状態: 決定
- 領域: 画面の体験
- なぜ今: まだ作っていない画面で、大関さんのPDFに見本がある。新しい画面は合意してから実装に渡す（docs/agents/screen-design.md）。
- 根拠: ボード https://claude.ai/artifact/G81RaULczTwKQ1Lzza1XGY、docs/design-assets/screens/studio/s15-merch-list.jpg
- 選択肢:
  - A) PDFの画面をそのまま合意の見本にする
    - 利点: 大関さんが描いた見本をそのまま使え、同じものを2回見ずに済む
    - 欠点: PDFには読み込みに失敗したときの表示が無い
  - B) 機能の回で、要件に合わせた見本を改めて出す
    - 利点: 要件に合わせて描ける
    - 欠点: 同じ見本を描き直して見ることになる
- 推奨: A（大関さん自身が描いた見本で、要件と食い違う所だけその回で聞けばよい）
- 決定: A
- 推奨と同じか: 同じ
- 理由: 決定のカード「まだ作っていない6画面は、PDFの画面をそのまま合意の見本にしてよいか」で「PDFをそのまま合意にする」を選んだ（2026-12-18 11:25、大関さん）
- 選ばなかった理由: Bは同じ見本の描き直しになる
- 反映先: docs/design-assets/screens/studio/s15-merch-list.jpg。要件と食い違ったら要件に従い、そこだけ大関さんに聞く
- 決めた日: 2026-12-18


### 買う物（S-16）の見本をPDFの画面にするか

<!-- id: screen-buy-list -->

- 工程: 設計
- 種類: 画面
- 優先度: 高
- 状態: 決定
- 領域: 画面の体験
- なぜ今: まだ作っていない画面で、大関さんのPDFに見本がある。新しい画面は合意してから実装に渡す（docs/agents/screen-design.md）。
- 根拠: ボード https://claude.ai/artifact/G81RaULczTwKQ1Lzza1XGY、docs/design-assets/screens/studio/s16-buy-list.jpg、docs/design-assets/screens/studio/s16-buy-list-empty.jpg
- 選択肢:
  - A) PDFの画面をそのまま合意の見本にする
    - 利点: 大関さんが描いた見本をそのまま使え、同じものを2回見ずに済む
    - 欠点: PDFには読み込みに失敗したときの表示が無い
  - B) 機能の回で、要件に合わせた見本を改めて出す
    - 利点: 要件に合わせて描ける
    - 欠点: 同じ見本を描き直して見ることになる
- 推奨: A（大関さん自身が描いた見本で、要件と食い違う所だけその回で聞けばよい）
- 決定: A
- 推奨と同じか: 同じ
- 理由: 決定のカード「まだ作っていない6画面は、PDFの画面をそのまま合意の見本にしてよいか」で「PDFをそのまま合意にする」を選んだ（2026-12-18 11:25、大関さん）
- 選ばなかった理由: Bは同じ見本の描き直しになる
- 反映先: docs/design-assets/screens/studio/s16-buy-list.jpg、docs/design-assets/screens/studio/s16-buy-list-empty.jpg。要件と食い違ったら要件に従い、そこだけ大関さんに聞く
- 決めた日: 2026-12-18


### 頼んだ物（S-17）の見本をPDFの画面にするか

<!-- id: screen-requested-merch -->

- 工程: 設計
- 種類: 画面
- 優先度: 高
- 状態: 決定
- 領域: 画面の体験
- なぜ今: まだ作っていない画面で、大関さんのPDFに見本がある。新しい画面は合意してから実装に渡す（docs/agents/screen-design.md）。
- 根拠: ボード https://claude.ai/artifact/G81RaULczTwKQ1Lzza1XGY、docs/design-assets/screens/studio/s17-requested.jpg
- 選択肢:
  - A) PDFの画面をそのまま合意の見本にする
    - 利点: 大関さんが描いた見本をそのまま使え、同じものを2回見ずに済む
    - 欠点: PDFには読み込みに失敗したときの表示が無い
  - B) 機能の回で、要件に合わせた見本を改めて出す
    - 利点: 要件に合わせて描ける
    - 欠点: 同じ見本を描き直して見ることになる
- 推奨: A（大関さん自身が描いた見本で、要件と食い違う所だけその回で聞けばよい）
- 決定: A
- 推奨と同じか: 同じ
- 理由: 決定のカード「まだ作っていない6画面は、PDFの画面をそのまま合意の見本にしてよいか」で「PDFをそのまま合意にする」を選んだ（2026-12-18 11:25、大関さん）
- 選ばなかった理由: Bは同じ見本の描き直しになる
- 反映先: docs/design-assets/screens/studio/s17-requested.jpg。要件と食い違ったら要件に従い、そこだけ大関さんに聞く
- 決めた日: 2026-12-18

### 「あと○日」をどう数えるか

<!-- id: studio-days-left -->

- 工程: 設計
- 種類: 設計
- 優先度: 中
- 状態: 仮決定
- 領域: アプリの決まり
- なぜ今: カウントダウンをやめて「あと○日」の札だけにした（論点「公演の残り7日のカウントダウンを残すか」）。最初の1本の要件の7日ちょうどの境（B-07）と、開演・開場・0時の順で数える決まり（F-25）が使えなくなった。
- 根拠: docs/design-assets/screens/studio/s05-home.jpg、docs/design-assets/screens/studio/s07-concert.jpg、docs/design-assets/screens/studio/s07-concert-today.jpg
- 選択肢:
  - A) 日本時間の今日の日付から公演日までの日数で数え、当日は「本日」にする
    - 利点: 時刻が空の公演でも同じに数えられる。日付が変わるときだけ表示が変わる
    - 欠点: 前日の夜でも「あと1日」と出る
  - B) 開演の時刻までの時間を24時間で割って数える
    - 利点: 前の決まり（F-25）の数え方に近い
    - 欠点: 開演が空の公演で、開場と0時の順の決まりが残る。同じ日の朝と夜で日数が変わる
- 推奨: A（札は日付の目安で、時刻の精度は要らない）
- 決定: A
- 推奨と同じか: 同じ
- 理由: Claudeが推奨で仮に決めた（2026-12-19）。最初の1本の要件と設計を新しいデザインに合わせるPRで、大関さんがマージして決定に移す
- 選ばなかった理由: Bは開演が空の公演の扱いが残り、札の日数が1日の中で変わる
- 反映先: docs/designs/first-slice.md、docs/tests/first-slice.md
- 決めた日: 2026-12-19

---
name: yoin
description: 公演の準備と記憶を、仲間で分け合うPWA
colors:
  bg: "#1A1C26"
  surface: "#272A37"
  raised: "#333747"
  line: "#3D4151"
  field-line: "#888DA3"
  field-focus: "#3D4256"
  text: "#F7F7FA"
  text-sub: "#C0C3D1"
  accent: "#FFCB5A"
  on-accent: "#121212"
  accent-soft: "#3A3120"
  danger: "#FF9BAD"
  danger-soft: "#472531"
  status-success: "#92DBBD"
  status-info: "#A7BAE5"
  fade-target: "#1c1c1c"
  white: "#FFFFFF"
  art-overlay: "rgb(0 0 0 / 88%)"
  guide-inner-line: "rgb(255 255 255 / 10%)"
typography:
  display:
    fontFamily: "Figtree Variable, -apple-system, BlinkMacSystemFont, Hiragino Kaku Gothic ProN, Yu Gothic, sans-serif"
    fontSize: "28px"
    fontWeight: 800
    lineHeight: 1
  numeral:
    fontSize: "32px"
    fontWeight: 800
  hero:
    fontSize: "26px"
    fontWeight: 800
  headline:
    fontSize: "24px"
    fontWeight: 700
  display-long:
    fontSize: "21px"
    fontWeight: 800
  title-large:
    fontSize: "20px"
    fontWeight: 700
  title:
    fontSize: "18px"
    fontWeight: 700
  section:
    fontSize: "15px"
    fontWeight: 700
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, Hiragino Kaku Gothic ProN, Yu Gothic, sans-serif"
    fontSize: "15px"
    fontWeight: 400
  caption:
    fontSize: "13px"
    fontWeight: 400
  label:
    fontSize: "11.5px"
    fontWeight: 700
rounded:
  thumbnail: "10px"
  button: "12px"
  card: "16px"
  xl: "20px"
  sheet: "28px"
  full: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.button}"
    height: "48px"
    padding: "0 20px"
  button-secondary:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.button}"
    height: "48px"
    padding: "0 20px"
  button-small:
    rounded: "{rounded.full}"
    padding: "0 16px"
  button-danger:
    textColor: "{colors.danger}"
    padding: "0 8px"
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.card}"
  input:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.card}"
    height: "48px"
    padding: "0 16px"
  status-badge:
    rounded: "{rounded.full}"
    padding: "4px 10px"
---

# Design System: yoin

## Overview

**Creative North Star: 「静かな手帳と、薄れていく半券」**（推測。大関さんに確かめていない）

準備の画面は、暗い地と面の重なりで組んだ静かな道具である。黄色の差し色で、押せる所と期限を示す。色の多い所は、公演の絵と使い方の案内である。行った公演の絵は、日がたつと`#1c1c1c`へ近づく。

この文書は2026-12-30の`apps/web/src/`の値を書き、2027-01-02の直し（文字の大きさと読みにくい字）を反映したもので、理想ではない。決まりは`docs/ui-guidelines.md`にあり、食い違うときはそちらに従う。

**Key Characteristics:**

- 暗い表示だけ（`color-scheme: dark`）
- 面の色の段（地、面、上の面）と細い線で分ける
- 日付と数字と英字はFigtree、和文は端末の書体
- 太さはほぼ700

## Colors

青みのある暗い灰色に、黄色を1色足す。

### Primary

- **差し色**（`accent`）: 主なボタン、選んでいる下のタブ、一番近い期限の日時と「あと○日」、ホームの公演の札、棚の「記録を書く」、案内の帯の「読む」、入力中の欄、ロゴの印。
- **差し色の面**（`accent-soft`）: `accent-soft`と差し色18%を混ぜた135度の勾配に、差し色40%の1pxの内枠を足す。

### Neutral

- **地**（`bg`）、**面**（`surface`）、**上の面**（`raised`）の3段。
- **線**（`line`）は区切りと内枠、**欄の枠**（`field-line`）は入力欄の枠。
- **文字**（`text`）と**弱い文字**（`text-sub`）。

### Status

- 緑（`status-success`）、青（`status-info`）、灰、注意（`danger`）、差し色の5つ。札の地は各色20%を地に混ぜる。灰だけは上の面を使う。

### そのほかの色

- 白（`white`）: 絵の上の文字。アーティストの色が面の上で見にくいときは、白を35%混ぜる。
- 絵の上の文字の下の重ね（`art-overlay`）と、案内の小さい絵の内枠（`guide-inner-line`）。
- メンバーとアーティストの12色（`member-color.ts`）: `#C2185B` `#1565C0` `#2E7D32` `#6A1B9A` `#E65100` `#00838F` `#AD1457` `#283593` `#558B2F` `#4527A0` `#BF360C` `#00695C`。メンバーの人数の輪は`conic-gradient`。
- 公演の絵は4枚（夕焼け、球、花、翡翠）。アーティストの色の色相が近い絵を選ぶ。
- 使い方の案内（`.guide-screen`）だけの色: 印`#FF5C8A`、帯の勾配`#55266D`、`#B9387F`、`#F06B63`、小さい券`#17666B`、`#26324B`。

## Typography

和文は端末の書体（`--font-sans`）、日付・数字・英字は`Figtree Variable`（`--font-latin`、ラテン文字だけを読み込む）。

### Hierarchy

- **Numeral**（800、32px）: 大きく見せる数と日付（グッズの合計、チケットの次の期限の日付）。絵の上と読み込み中のロゴも32px。
- **Display**（800、28px、行の高さ1）: ホームの絵の上の公演の題。題が14文字を超えると21px。ロゴは800。
- **Hero**（800、26px）: 公演の詳しい画面の絵の上の題。戻るボタンと移動の印「‹」も26px。
- **Display long**（21px）: 14文字を超えるホームの公演の題（800）、使い方の案内の帯の言葉（700）。
- **Headline**（700、24px）: 画面の題。
- **Title**（700、18px）: 戻るボタンつきの画面の題、ホームの「行った公演」。招待の画面とホームのグループ名は20px（**Title large**）。期限の日付に添える曜日も20px（800）。
- **Section**（700、15px）: ホームの「次の公演」「次にすること」、空の状態の見出し、主なボタン。
- **Body**（400、15px）: 本文。入力欄は16px。iPhoneが拡大しないように、16pxより小さくしない。
- **Caption**（400、13px）: 説明、添え書き。一覧の小さい行は12pxと11px。
- **Label**（700、11.5px）: 状態の札。

## Layout

- 1列。画面の縦の間は24px（`gap-6`）、ホームは16px。
- よく使う間は12px、8px、16px。面の内側は16pxか12px。
- 下の引き出し（シート）は幅の上限が`max-w-lg`（512px）、高さの上限が88dvh。
- 下のタブは画面の下に固定し、高さ64px、幅の上限512px。中身の下に144px（`pb-36`）を空ける。
- 画面の上端には、地の色の帯（`.status-bar-cover`、12px以上）を固定する。

## Elevation & Depth

面の色の段が基本で、影は浮いた物だけに付ける。面（`.bg-card`、`.bg-secondary`）には`line`の1pxの内枠が付く。

### Shadow Vocabulary

- **下の引き出し**: `0 -8px 32px rgb(0 0 0 / 0.5)`、後ろは黒60%。
- **浮いた面**: `0 8px 24px rgb(0 0 0 / 0.5)`。
- **入力中の欄**: `0 0 0 3px rgb(255 203 90 / 14%)`。
- **案内の帯**（`.guide-hero`）: `0 12px 28px`の`#B9387F`18%。色つきの影はここで使う。
- 下のタブは地の95%と背景のぼかし。

## Shapes

- 面とカードは16px。Tailwindの`rounded-md`、`rounded-lg`、`rounded-2xl`はどれも16px、`rounded-xl`は20px。
- ボタンと切り替えは12px（切り替えの中は10px）。サムネイルは10px、ホームの棚のカードは14px。
- 札、小さいボタン、頭文字の丸は丸い。引き出しの上の角は28px。
- ホームの次の公演のカードは、絵と本文の境を点線にし、左右に地の色の半円を置いて半券の形にする。
- 空の状態は点線の枠。

## Components

### Buttons

押した物の形に合わせて縮む（60msで反応し、220msで戻る）。

- 高さは44px以上。`RegistrationScreen`の中では48px。太さは700。
- 主なボタンは差し色の地。ほかは上の面の地。削除などは注意の色の文字だけ。
- `sm`は丸く、13px。
- フォーカスは`ring`色の2pxの輪郭。無効は不透明度50%。

### 状態の札（StatusBadge）

丸く、11.5pxの700。内側は縦4px、横10px。色は状態の5色。

### Cards

面の色に16pxの角と1pxの内枠。一覧は行を`line`の線で区切る。

### Inputs

2つの形がある。

- `fieldClass`: 高さ48px、角16px、上の面の地、内側の影。
- 参戦記録の欄（`inputClass`）: 高さ48px、角12px、面の地。

例の字（placeholder）は`text-sub`で、薄くしない。入力中は地が`field-focus`、枠が差し色、外側に3pxの光。項目名も差し色になる。誤りがあると枠が注意の色。

### Navigation

下のタブは「ホーム」「公演」「自分」。24pxの印と12pxの700。選んでいるタブは差し色、ほかは弱い文字。

### 切り替え（SegmentedControl）

2つから選ぶ。上の面の地に、選んだ側を`line`の色で示す。

### 公演の絵（ConcertArt）

帯は高さ140px、はじめの画面の帯は128px、サムネイルは56px角。文字を置くときは左下を暗くする重ね（黒88%から0%）を敷く。

### 次の公演のカード（ホーム）

絵の帯に`NEXT LIVE`か`TODAY`、題、「あと○日」か「本日」の札。下の行に日付、曜日、会場、開場と開演。

### 次にすること（ホーム）

自分が申込者の申込だけを、期限の近い順に並べる。一番近い行は、印の丸と日時が差し色で、「あと○日」が付く。

### 行った公演の棚

幅45%のカードを横に送る。絵の高さは64px。絵は`min(経過日数 / 365, 0.7)`の濃さで`#1c1c1c`を重ねる。題と日付は薄くしない。

## Do's and Don'ts

### Do:

- **Do** 色はCSSの変数を使う。
- **Do** 押せる所は44px以上にする。
- **Do** 絵を薄くしても、題と日付は薄くしない。
- **Do** 動きを減らす設定では、縮みと光る動きを止める。

### Don't:

- **Don't** 明るい表示を足さない。
- **Don't** 差し色を飾りに使わない（`docs/ui-guidelines.md`）。
- **Don't** 下のタブの上に、次の期限の帯を重ねない。
- **Don't** 日・時・分・秒のカウントダウンを出さない。

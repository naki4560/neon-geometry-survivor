# NEON GEOMETRY SURVIVOR

Vite + TypeScript + Three.js 製の 3D サバイバーローグライト。画像・3D モデル・音声ファイルは使わず、すべてコードで生成しています。

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # 型チェック + 本番ビルド (dist/)
npm run preview  # ビルド結果の確認
```

`dist/` は相対パスでビルドされるため、任意の静的ホスティングにそのまま置けます（`file://` では動きません）。

## 操作

| 操作 | PC | モバイル |
| --- | --- | --- |
| 移動 | WASD / 矢印キー | 画面をドラッグ |
| ポーズ | Space / Esc | 右上のボタン |
| 強化を選ぶ | 1 / 2 / 3、クリック | タップ |
| ミュート | M | 右上のボタン |

## 武器進化（武器 Lv5 ＋ パッシブ Lv1 以上）

- パルスボルト ＋ オーバークロック → ハイパーストリーム
- オービタルブレード ＋ スラスター → デスサイクロン
- ホーミングミサイル ＋ パワーコア → ノヴァバラージ

## 調整ポイント

- 武器・進化・パッシブの数値: `src/data/weapons.ts`
- 敵の能力、出現テーブル、イベント、ボス: `src/data/waves.ts`
- 必要 XP: `src/game/Player.ts` の `xpForLevel`
- ブルームの強度・閾値: `src/core/Engine.ts` の `UnrealBloomPass`

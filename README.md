# クレイアニメ・スタジオ (Clay Anime Studio)

動画をアップロードすると **クレイアニメ（ストップモーション粘土アニメ）調** に変換し、標準的な **MP4形式** でダウンロードできるWebツールです。

- **ライブデモ（GitHub Pages）**: https://junyatokunaga-lab.github.io/clay-anime-studio/

## 主な特徴

- **5段階のクレイアニメ調レベル選択 + 詳細エフェクト調整**
  - `Lv.1 ほんのりクレイ (15 fps)` 〜 `Lv.5 極みストップモーション (6 fps)` のプリセット
  - コマ撮りFPS・粘土造形（Smooth Radial Kuwahara）・コマごとに変化する指紋テクスチャ（クレイボイル）・3D立体感＆ワックス光沢・クレイ彩色・コマ間ブレ・ミニチュア被写界深度を個別に調整可能
  - **グレースケール変換オプション**（モノクロ度合い `0〜100%` をレベル調整可能）
  - **線画変換オプション**（輪郭強調・淡彩スケッチ・本格線画まで `0〜100%` をレベル調整可能、グレースケールと併用可）
  - Before/After 比較スライダーによるリアルタイムプレビュー、4秒のデモ映像内蔵
- **MP4形式での書き出し（音声対応）**
  - WebGL2 + WebCodecs（H.264 / AAC・Opus）+ Pure-JS Fast-Start ISO BMFFマルチプレクサにより、外部サーバー不要で標準MP4を生成
- **処理終了後の元動画データ自動削除**
  - 動画処理はすべてブラウザ内で完結し、外部サーバーへの送信・保存は一切行いません
  - 変換終了と同時に元動画の `File` 参照・`ObjectURL`・`<input type="file">`・`<video>` バッファ・GPU VRAMテクスチャ・一時音声バッファを自動破棄し、ログに記録します

## 構成ファイル

- `index.html` — UI構造
- `styles.css` — スタジオテーマCSS
- `clay-engine.js` — WebGL2マルチパス・クレイアニメ変換シェーダー＆デモ映像生成
- `mp4-muxer.js` — ISO BMFF Fast-Start MP4マルチプレクサ＆WebCodecsエンコーダ
- `app.js` — UI制御・リアルタイムプレビュー・MP4書き出し・自動削除管理

## 推奨環境

- WebGL2 および WebCodecs に対応したモダンブラウザ（Chrome / Edge / Safari 最新版）
- HTTPS（GitHub Pages等）または `localhost` 上で動作します

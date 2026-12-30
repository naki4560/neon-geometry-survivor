import { defineConfig } from 'vite';

export default defineConfig({
  // 相対パスにしておくと、サブディレクトリや静的ホスティングにそのまま置ける
  base: './',
  build: {
    target: 'es2022',
    // three.js 本体を分離し、ゲーム側の更新でキャッシュが無効にならないようにする
    chunkSizeWarningLimit: 800,
    rolldownOptions: {
      output: {
        codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three/ }] },
      },
    },
  },
});

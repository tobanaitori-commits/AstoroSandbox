/**
 * 撮影モード（1C）の GPU 負荷分割用ユーティリティ（ADR 0005：Windows TDR 対策）。
 *
 * Windows の GPU タイムアウト検出（TDR）は、1 つの GPU 処理が既定 2 秒を超えるとドライバをリセットし、
 * ブラウザでは WebGL コンテキスト喪失になる。撮影時の高品質レイトレースを横帯（ストリップ）に分けても、
 * コマンドを一気に積むと GPU 側で連続実行されるだけなので、帯ごとに
 *   1) WebGL2 フェンス（fenceSync）で「ここまでのコマンドが GPU で完了した」ことを確認し、
 *   2) マクロタスクへ処理を返す（ブラウザの描画・入力・コンポジタに GPU を譲る）
 * ことで 1 回の GPU 処理を帯 1 本分に抑える。
 * ここでの時計（performance.now）はフェンス待ちのタイムアウト判定にのみ使い、描画内容には一切影響しない。
 */

/** WebGL2 フェンスで GPU の完了を待つ（ポーリング、ブロックしない）。フェンスが作れなければ即座に解決。 */
export function waitForGpu(gl: WebGL2RenderingContext, timeoutMs = 10_000): Promise<void> {
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!sync) return Promise.resolve();
  gl.flush();
  const start = performance.now();
  return new Promise<void>((resolve) => {
    const poll = () => {
      const r = gl.clientWaitSync(sync, 0, 0);
      const done = r === gl.ALREADY_SIGNALED || r === gl.CONDITION_SATISFIED || r === gl.WAIT_FAILED;
      if (done || gl.isContextLost() || performance.now() - start > timeoutMs) {
        gl.deleteSync(sync);
        resolve();
        return;
      }
      setTimeout(poll, 1);
    };
    poll();
  });
}

/** 次のマクロタスクまで待つ（MessageChannel はバックグラウンドタブでも setTimeout ほど間引かれない） */
export function nextMacrotask(): Promise<void> {
  if (typeof MessageChannel === 'undefined') return new Promise((r) => setTimeout(r, 0));
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      resolve();
    };
    ch.port2.postMessage(null);
  });
}

/**
 * 均一グリッドの空間ハッシュ。毎フレーム全再構築（計数ソート）するので
 * ガベージを一切出さず、数百体なら 0.1ms 未満で済む。
 */
export class SpatialHash {
  /** query() の結果。先頭から戻り値の件数だけ有効 */
  readonly result: Int32Array;
  private readonly inv: number;
  private readonly heads: Int32Array;
  private readonly next: Int32Array;
  private readonly cx: Int32Array;
  private readonly cz: Int32Array;
  private readonly mask: number;

  constructor(cellSize: number, maxItems: number, buckets = 2048) {
    this.inv = 1 / cellSize;
    this.heads = new Int32Array(buckets).fill(-1);
    this.mask = buckets - 1;
    this.next = new Int32Array(maxItems);
    this.cx = new Int32Array(maxItems);
    this.cz = new Int32Array(maxItems);
    this.result = new Int32Array(maxItems);
  }

  clear(): void {
    this.heads.fill(-1);
  }

  insert(id: number, x: number, z: number): void {
    const ix = Math.floor(x * this.inv);
    const iz = Math.floor(z * this.inv);
    const b = this.bucket(ix, iz);
    this.cx[id] = ix;
    this.cz[id] = iz;
    this.next[id] = this.heads[b]!;
    this.heads[b] = id;
  }

  /** 中心がセル範囲に入る候補を result に集めて件数を返す（厳密な距離判定は呼び出し側） */
  query(x: number, z: number, radius: number, limit = this.result.length): number {
    const x0 = Math.floor((x - radius) * this.inv);
    const x1 = Math.floor((x + radius) * this.inv);
    const z0 = Math.floor((z - radius) * this.inv);
    const z1 = Math.floor((z + radius) * this.inv);
    let n = 0;
    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        let i = this.heads[this.bucket(ix, iz)]!;
        while (i !== -1) {
          // 別セルが同じバケットに衝突した分はここで弾く（重複防止）
          if (this.cx[i] === ix && this.cz[i] === iz) {
            this.result[n++] = i;
            if (n >= limit) return n;
          }
          i = this.next[i]!;
        }
      }
    }
    return n;
  }

  private bucket(ix: number, iz: number): number {
    return (Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663)) & this.mask;
  }
}

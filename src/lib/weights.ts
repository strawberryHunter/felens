import { zeros } from "./numeric";

/** Samples per block: the weights are kept in pieces, so that no single array has to hold them all. */
const BLOCK = 4096;

/**
 * Farthest the free energies of the states with samples may move from the reference, in kT,
 * before the weights are worked out anew. Within it no weight that matters can have been lost to
 * underflow: a double reaches down to exp(-708), and the ratio of two weights of a sample
 * changes by at most exp(200).
 */
const REACH = 100;

/** A state whose largest weight is outside these limits gets a scale of its own. */
const SMALLEST = 1e-100;
const LARGEST = 1e100;

/**
 * The MBAR weights of all samples, W_nk(f) = exp(f_k - u_kn) / Σ_l N_l exp(f_l - u_ln), for any
 * free energies f (kT) of the states.
 *
 * The solver asks for sums of these weights at one f after the other. Their exponentials are
 * computed once, at a reference; at another f the weights follow by multiplications,
 *
 *   W_nk(f) = c_k w_nk / Σ_l N_l c_l w_nl   with   c_k = exp(f_k - scale_k),
 *
 * where w are the stored weights and scale_k is the free energy they were computed with. No digits
 * are lost on the way, because every term is positive.
 *
 * The sums take four samples at a time: a processor adds up four sums side by side in about the
 * time of one, and these loops are where a long run spends most of its time.
 */
export class Weights {
  private readonly K: number;
  private readonly columns: Float64Array[];
  /** Samples drawn from every state; a state without samples has weights but no part in the denominators. */
  private readonly nK: number[];
  /** Blocks of samples in rows: block[n * K + k] is the stored weight of sample n of the block in state k. */
  private readonly blocks: Float64Array[];
  /** The free energies the denominators were computed with. */
  private reference: number[] = [];
  /** The free energies the numerators were computed with: the reference, but for states far off their free energy. */
  private scale: number[] = [];

  /** `u[state][sample]` in kT and `nK` list all states; `states` are the ones to use, `f` their free energies (kT) at the start. */
  constructor(u: Float64Array[], nK: number[], states: number[], f: number[]) {
    this.K = states.length;
    this.columns = states.map((k) => u[k]);
    this.nK = states.map((k) => nK[k]);
    const N = this.columns[0].length;
    this.blocks = Array.from({ length: Math.ceil(N / BLOCK) }, (_, b) => new Float64Array(Math.min(BLOCK, N - b * BLOCK) * this.K));
    this.setReference(f);
  }

  private setReference(f: number[]): void {
    const { K, columns, nK } = this;
    const largest = new Float64Array(K);
    for (const [b, w] of this.blocks.entries()) {
      const first = b * BLOCK;
      const rows = w.length / K;
      for (let k = 0; k < K; k++) {
        const column = columns[k];
        for (let n = 0; n < rows; n++) w[n * K + k] = column[first + n];
      }
      for (let at = 0; at < w.length; at += K) {
        // The lowest energy of the sample is taken off first: it cancels, and the energies of a whole box would cost digits.
        let min = Infinity;
        for (let k = 0; k < K; k++) if (w[at + k] < min) min = w[at + k];
        let max = -Infinity;
        for (let k = 0; k < K; k++) {
          const a = f[k] - (w[at + k] - min);
          w[at + k] = a;
          if (nK[k] > 0 && a > max) max = a;
        }
        let denominator = 0;
        for (let k = 0; k < K; k++) {
          const e = Math.exp(w[at + k] - max);
          w[at + k] = e;
          if (nK[k] > 0) denominator += nK[k] * e;
        }
        for (let k = 0; k < K; k++) {
          const x = w[at + k] / denominator;
          w[at + k] = x;
          if (x > largest[k]) largest[k] = x;
        }
      }
    }
    this.reference = f.slice();
    this.scale = f.slice();
    const off = f.map((_, k) => !(largest[k] > SMALLEST && largest[k] < LARGEST));
    for (let k = 0; k < K; k++) if (off[k]) this.rescale(k, off);
  }

  /** Stores the weights of state k relative to the largest of them, computed in logarithms. `off` marks the states whose stored weights cannot be used. */
  private rescale(k: number, off: boolean[]): void {
    const { K, columns, nK, reference: f } = this;
    const others = nK.map((_, j) => j).filter((j) => nK[j] > 0 && !off[j]);
    const logs = new Float64Array(columns[k].length);
    let max = -Infinity;
    for (const [b, w] of this.blocks.entries()) {
      for (let at = 0, n = b * BLOCK; at < w.length; at += K, n++) {
        // From the state j the sample has its largest weight in: ln W_nk = ln W_nj + (f_k - u_kn) - (f_j - u_jn).
        let j = others[0];
        for (const other of others) if (w[at + other] > w[at + j]) j = other;
        logs[n] = Math.log(w[at + j]) + (f[k] - f[j]) - (columns[k][n] - columns[j][n]);
        if (logs[n] > max) max = logs[n];
      }
    }
    if (max === -Infinity) return; // no sample can occur in this state: its weights are 0
    for (const [b, w] of this.blocks.entries()) for (let at = k, n = b * BLOCK; at < w.length; at += K, n++) w[at] = Math.exp(logs[n] - max);
    this.scale[k] = f[k] - max;
  }

  /** c_k = exp(f_k - scale_k). Moves the reference to f first when f is out of its reach. */
  private factors(f: number[]): number[] {
    if (f.some((x, k) => this.nK[k] > 0 && !(Math.abs(x - this.reference[k]) <= REACH))) this.setReference(f);
    return f.map((x, k) => Math.exp(x - this.scale[k]));
  }

  /** N_k c_k: what the stored weights of a sample are multiplied with in its denominator. */
  private shares(c: number[]): Float64Array {
    return Float64Array.from(c, (x, k) => (this.nK[k] > 0 ? this.nK[k] * x : 0));
  }

  /**
   * Σ_n W_nk(f) for every state, which is 1 for every state with samples when f solves the MBAR
   * equations, and the free energies one self-consistent step further, f_k - ln Σ_n W_nk(f), in kT.
   */
  evaluate(f: number[]): { columnSums: number[]; update: number[] } {
    const { K } = this;
    const c = this.factors(f);
    const share = this.shares(c);
    const sums = new Float64Array(K);
    for (const w of this.blocks) {
      let at = 0;
      for (; at + 4 * K <= w.length; at += 4 * K) {
        const at1 = at + K;
        const at2 = at1 + K;
        const at3 = at2 + K;
        let r0 = 0;
        let r1 = 0;
        let r2 = 0;
        let r3 = 0;
        for (let k = 0; k < K; k++) {
          const s = share[k];
          r0 += s * w[at + k];
          r1 += s * w[at1 + k];
          r2 += s * w[at2 + k];
          r3 += s * w[at3 + k];
        }
        r0 = 1 / r0;
        r1 = 1 / r1;
        r2 = 1 / r2;
        r3 = 1 / r3;
        for (let k = 0; k < K; k++) sums[k] += w[at + k] * r0 + w[at1 + k] * r1 + (w[at2 + k] * r2 + w[at3 + k] * r3);
      }
      for (; at < w.length; at += K) {
        const r = 1 / this.denominator(w, at, share);
        for (let k = 0; k < K; k++) sums[k] += w[at + k] * r;
      }
    }
    return { columnSums: Array.from(sums, (s, k) => s * c[k]), update: Array.from(sums, (s, k) => this.scale[k] - Math.log(s)) };
  }

  /** Σ_l N_l c_l w_nl of the sample whose weights start at `at`. */
  private denominator(w: Float64Array, at: number, share: Float64Array): number {
    let sum = 0;
    for (let k = 0; k < share.length; k++) sum += share[k] * w[at + k];
    return sum;
  }

  /** WᵀW at f, a K x K matrix, and the column sums. */
  gram(f: number[]): { wtw: number[][]; columnSums: number[] } {
    const { K } = this;
    const c = this.factors(f);
    const share = this.shares(c);
    const sums = new Float64Array(K);
    const acc = new Float64Array(K * K);
    // The weights at f, but for the factors c, of four samples; of fewer, and zeros, at the end of a block.
    const v = new Float64Array(4 * K);
    const K2 = 2 * K;
    const K3 = 3 * K;
    for (const w of this.blocks) {
      for (let at = 0; at < w.length; ) {
        let to = 0;
        for (; to < v.length && at < w.length; to += K, at += K) {
          const r = 1 / this.denominator(w, at, share);
          for (let k = 0; k < K; k++) {
            const x = w[at + k] * r;
            v[to + k] = x;
            sums[k] += x;
          }
        }
        if (to < v.length) v.fill(0, to);
        for (let k = 0; k < K; k++) {
          const x0 = v[k];
          const x1 = v[K + k];
          const x2 = v[K2 + k];
          const x3 = v[K3 + k];
          const row = k * K;
          for (let l = k; l < K; l++) acc[row + l] += x0 * v[l] + x1 * v[K + l] + (x2 * v[K2 + l] + x3 * v[K3 + l]);
        }
      }
    }
    const wtw = zeros(K, K);
    for (let k = 0; k < K; k++) for (let l = k; l < K; l++) wtw[k][l] = wtw[l][k] = acc[k * K + l] * c[k] * c[l];
    return { wtw, columnSums: Array.from(sums, (s, k) => s * c[k]) };
  }
}

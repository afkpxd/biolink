// Pure helpers shared by the page and the tests: colour contrast, and the loudness measurement (ITU-R BS.1770).
(function (root) {
    const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    const rgbOf = (hex) => { const n = parseInt(String(hex).replace("#", ""), 16) || 0; return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
    const lumHex = (hex) => { const [r, g, b] = rgbOf(hex); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
    const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    // The colour moved toward white (on a dark surface) or black (on a light one) until it reads, or itself if it already does.
    function readable(hex, Yb, want) {
      if (ratio(lumHex(hex), Yb) >= want) return hex;
      const c0 = rgbOf(hex), tgt = Yb < 0.18 ? 255 : 0;
      for (let t = 0.1; t <= 1.001; t += 0.1) {
        const out = "#" + c0.map((v) => Math.round(v + (tgt - v) * t).toString(16).padStart(2, "0")).join("");
        if (ratio(lumHex(out), Yb) >= want) return out;
      }
      return tgt ? "#ffffff" : "#000000";
    }

    function loudnessOf(chs) {
      const hop = 4800, hops = Math.floor((chs[0] ? chs[0].length : 0) / hop);
      const energy = new Float64Array(Math.max(hops, 1));
      let peak = 0;
      for (let c = 0; c < chs.length; c++) {
        const x = chs[c];
        let a1 = 0, a2 = 0, b1 = 0, b2 = 0; // filter state: shelf, then high-pass
        for (let h = 0, i = 0; h < hops; h++) {
          let sum = 0;
          for (const end = i + hop; i < end; i++) {
            const v = x[i], av = v < 0 ? -v : v;
            if (av > peak) peak = av;
            const y = 1.53512485958697 * v + a1;
            a1 = -2.69169618940638 * v + 1.69065929318241 * y + a2;
            a2 = 1.19839281085285 * v - 0.73248077421585 * y;
            const z = y + b1;
            b1 = -2 * y + 1.99004745483398 * z + b2;
            b2 = y - 0.99007225036621 * z;
            sum += z * z;
          }
          energy[h] += sum / hop;
        }
      }
      if (chs.length === 1) for (let h = 0; h < hops; h++) energy[h] *= 2; // mono plays from both speakers
      const blocks = [];
      for (let h = 0; h + 4 <= hops; h++) blocks.push((energy[h] + energy[h + 1] + energy[h + 2] + energy[h + 3]) / 4);
      const lufs = (e) => -0.691 + 10 * Math.log10(e);
      const mean = (a) => a.reduce((n, v) => n + v, 0) / a.length;
      const loud = blocks.filter((e) => e > 0 && lufs(e) > -70);
      if (!loud.length) throw new Error("silent");
      const gate = lufs(mean(loud)) - 10;
      const kept = loud.filter((e) => lufs(e) > gate);
      return { lufs: lufs(mean(kept.length ? kept : loud)), peakDb: 20 * Math.log10(peak || 1e-6) };
    }
  root.BioLib = { lin, rgbOf, lumHex, ratio, readable, loudnessOf };
  if (typeof module !== "undefined" && module.exports) module.exports = root.BioLib;
})(typeof window !== "undefined" ? window : globalThis);

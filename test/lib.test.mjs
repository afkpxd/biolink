// Unit tests for the pure helpers in public/lib.js: colour contrast and loudness measurement.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { lumHex, ratio, readable, loudnessOf } = createRequire(import.meta.url)("../public/lib.js");

const tone = (amp, seconds = 10, rate = 48000, hz = 1000) => Float32Array.from({ length: seconds * rate }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate));

test("luminance of black and white", () => {
  assert.equal(lumHex("#000000"), 0);
  assert.ok(Math.abs(lumHex("#ffffff") - 1) < 1e-9);
});

test("contrast ratio is 21 between black and white and symmetric", () => {
  assert.ok(Math.abs(ratio(1, 0) - 21) < 1e-9);
  assert.equal(ratio(0.2, 0.7), ratio(0.7, 0.2));
});

test("a colour that already reads is left alone", () => {
  assert.equal(readable("#ffffff", 0.004, 3), "#ffffff"); // white on near-black
});

test("a colour that would vanish is moved until it reads", () => {
  const onLight = readable("#ffffff", 0.94, 3); // white on a light surface
  assert.notEqual(onLight, "#ffffff");
  assert.ok(ratio(lumHex(onLight), 0.94) >= 3);
  const onDark = readable("#111111", 0.004, 3); // near-black on a dark surface
  assert.ok(ratio(lumHex(onDark), 0.004) >= 3);
});

test("a 1 kHz sine at -20 dBFS in both channels measures -20 LUFS", () => {
  const t = tone(0.1);
  const m = loudnessOf([t, t]);
  assert.ok(Math.abs(m.lufs + 20) < 0.3, `got ${m.lufs}`);
  assert.ok(Math.abs(m.peakDb + 20) < 0.1, `peak ${m.peakDb}`);
});

test("a sine at -6 dBFS measures -6 LUFS", () => {
  const t = tone(0.5);
  assert.ok(Math.abs(loudnessOf([t, t]).lufs + 6) < 0.3);
});

test("mono is counted as playing from both speakers", () => {
  const t = tone(0.1);
  assert.ok(Math.abs(loudnessOf([t]).lufs - loudnessOf([t, t]).lufs) < 1e-6);
});

test("twice the amplitude is 6 dB louder", () => {
  const a = tone(0.1), b = tone(0.2);
  assert.ok(Math.abs(loudnessOf([b, b]).lufs - loudnessOf([a, a]).lufs - 6.02) < 0.1);
});

test("silence cannot be measured", () => {
  const z = new Float32Array(48000 * 5);
  assert.throws(() => loudnessOf([z, z]), /silent/);
});

// the backgrounds: every scene is well-formed, so a typo in one can't quietly break the settings or the page
test("every background scene has a label, sliders within their ranges, and a shader", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  require("../public/scenes.js");
  const { head, tail, scenes } = globalThis.BG;
  assert.ok(head.includes("float fbm(") && tail.includes("void main()"));
  const names = Object.keys(scenes);
  assert.ok(names.length >= 19 && names.includes("veins") && names.includes("void"));
  for (const [name, sc] of Object.entries(scenes)) {
    assert.equal(typeof sc.label, "string", name);
    assert.ok(sc.src.includes("vec3 scene(vec2 uv)"), `${name} defines scene()`);
    assert.ok(!/[`$]/.test(sc.src), `${name} has no stray template characters`);
    assert.ok(sc.opts.length >= 1 && sc.opts.length <= 4, `${name} has 1 to 4 sliders`);
    const keys = new Set();
    for (const [key, label, min, max, def] of sc.opts) {
      assert.ok(/^[a-z]+$/.test(key) && !keys.has(key), `${name}.${key} is a unique plain key`); keys.add(key);
      assert.equal(typeof label, "string");
      assert.ok(min < max && def >= min && def <= max, `${name}.${key} default is inside its range`);
    }
    // braces and brackets balance (the commonest slip when editing a shader by hand)
    for (const [open, close] of ["{}", "()", "[]"]) assert.equal(sc.src.split(open).length, sc.src.split(close).length, `${name} balances ${open}${close}`);
  }
});

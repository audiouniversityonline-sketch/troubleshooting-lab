#!/usr/bin/env node
/* Replay lessons headless against the real engine, no browser.
 *
 * Why this exists: a lesson can parse, lint clean and still be unwinnable (sy3
 * named the keyboard as its win source on a board where the keyboard is muted)
 * or punish the student for following its own hint (sc2/sc3 said to switch
 * +48V on a live channel, which pops the speakers and blocks the win). Both
 * shipped to staging in July and nothing caught them. This does.
 *
 * For each lesson below it loads the start state exactly as loadLevel does
 * (defaultState + topology + normalizeChannels + sabotage), checks the lesson
 * is NOT already won, then plays the steps its own hints describe and checks
 * the win. The win mirrors the app's normalWon for every state-based gate
 * (flow, pop, PFL, clipping, balance, feedback, tone, gain structure, patch,
 * HPF, send, margin, mute, power). Student-action latches the engine keeps in
 * React refs (PFL-checked, verifyEach) are assumed done, since the solvers do
 * them.
 *
 * Usage:  node scripts/replay_lessons.js [staging.html]
 * Needs:  @babel/standalone, same as check_syntax.js (BABEL_STANDALONE).
 * Exit 0 when every listed lesson starts unsolved and ends solved.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.dirname(__dirname);
const html = process.argv[2] || path.join(ROOT, 'staging.html');
const contentFile = path.join(ROOT, /index\.html$/.test(html) ? 'content.js' : 'content-staging.js');
let Babel;
for (const c of [process.env.BABEL_STANDALONE, path.join(ROOT, 'node_modules', '@babel', 'standalone')].filter(Boolean)) {
  try { Babel = require(c); break; } catch (e) { /* next */ }
}
if (!Babel) { console.error('FATAL: @babel/standalone not found. Set BABEL_STANDALONE.'); process.exit(2); }

// The engine is the first text/babel block (pure functions + a few components).
const L = fs.readFileSync(html, 'utf8').split('\n');
const a = L.findIndex((l) => /^<script type="text\/babel">/.test(l));
let b = a + 1; while (!/^<\/script>/.test(L[b])) b++;
const engine = Babel.transform(L.slice(a + 1, b).join('\n'), { presets: ['react'], sourceType: 'script' }).code;
const w = {
  console, Math, Date, JSON, setTimeout, clearTimeout, location: { search: '' }, navigator: { userAgent: 'node' },
  localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
  document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null }, createElement() { return { style: {}, getContext() { return null; } }; } },
  addEventListener() {}, performance: { now: () => 0 },
};
w.window = w; w.self = w; w.globalThis = w; vm.createContext(w);
vm.runInContext(fs.readFileSync(contentFile, 'utf8'), w, { filename: contentFile });
vm.runInContext("var React={createElement(){return null},createContext(){return {}},Fragment:'f'};var ReactDOM={};\n" + engine, w, { filename: 'engine' });

const COURSES = ['LEVELS', 'START_HERE', 'MONITOR_WORLD', 'PATCHING', 'POWER', 'INPUT_SETUP', 'SYSTEM_LEVEL', 'BIG_BOARD', 'SOUNDCHECK', 'THE_GIG', 'MANAGE_FEEDBACK'];
const byId = (id) => { for (const k of COURSES) { const l = (w[k] || []).find((x) => x.id === id); if (l) return l; } return null; };
const normalize = (ch, inv) => ch.map((c, i) => (inv.includes(i + 1) ? c : { ...c, mute: true, fader: 0, gain: 0, pan: 0.5, phantom: false, aux1: 0, aux2: 0, aux3: 0, aux4: 0, solo: false, highpass: false }));
function load(lv) {
  const base = w.defaultState();
  base.topology = { ...base.topology, ...(lv.topology || {}) };
  base.channels = normalize(base.channels, w.deriveInvolves ? w.deriveInvolves(lv) : (lv.involves || [1]));
  return JSON.parse(JSON.stringify(lv.sabotage(base, () => 0.5)));
}
function blockers(lv, s) {
  const out = []; const au = w.computeAudio(s); const o = s.outputs;
  if (!w.checkWin(s, lv.conditions || [])) out.push('flow');
  if (s.phantomPop) out.push('pop');
  if (lv.requireNoPfl && !s.channels.every((c) => !c.solo)) out.push('pfl-on');
  if (w.detectClipping(au, s).length) out.push('clip');
  if (w.detectPaBalanceIssue(s)) out.push('balance');
  if (w.detectFeedback(s, au)) out.push('feedback');
  if (lv.toneGate && ((au.eqGain && au.eqGain.wedge) || 1) < lv.toneGate) out.push('tone');
  if (lv.gainStructure) {
    const gs = lv.gainStructure, u = gs.unity != null ? gs.unity : 0.75, tol = gs.faderTol != null ? gs.faderTol : 0.06;
    const lvl = (ch) => (au.chanInBaseline || [])[ch - 1] || 0;
    if (gs.inputBand && !(lvl(gs.refChannel || 1) >= gs.inputBand[0] && lvl(gs.refChannel || 1) <= gs.inputBand[1])) out.push('input-gain');
    if (gs.inputBandAll) for (const ch of (gs.inputChannels || [1, 2, 3, 4])) if (!(lvl(ch) >= gs.inputBandAll[0] && lvl(ch) <= gs.inputBandAll[1])) out.push('input-gain ch' + ch);
    if (!gs.gainOnly) {
      if (s.master.mute || Math.abs(s.master.fader - u) > tol) out.push('master-unity');
      const rc = gs.refChannel && s.channels[gs.refChannel - 1];
      if (gs.refChannel && (!rc || rc.mute || Math.abs(rc.fader - u) > tol)) out.push('ref-unity');
    }
  }
  if (lv.requirePatch && s.big16 && !w.big16PatchOk(s)) out.push('patch');
  if (lv.requireHpfOn && !lv.requireHpfOn.every((ch) => s.channels[ch - 1].highpass)) out.push('hpf');
  if (lv.requireSend && !lv.requireSend.every((r) => { const v = s.channels[r.ch - 1]['aux' + r.aux] || 0; return !(r.min != null && v < r.min) && !(r.max != null && v > r.max); })) out.push('send');
  if (lv.requireMargin) { const fm = w.feedbackMargins(s, au); for (const k in lv.requireMargin) if ((fm && fm[k] != null ? -fm[k] : 999) < lv.requireMargin[k]) out.push('margin ' + k); }
  if (lv.requireMute && !lv.requireMute.every((ch) => s.channels[ch - 1].mute)) out.push('mute');
  if (lv.requireOutputsOn && !lv.requireOutputsOn.every((k) => o[k] && o[k].on)) out.push('outputs-on');
  return out;
}
// Student moves, with the app's own pop rule on +48V (staging.html togglePhantom).
const A = {
  phantom(s, i) { const ch = s.channels[i]; if (ch.phantom) return; if (ch.solo) s.phantomPop = { channel: i, cause: 'phantom_cans' }; else if (w.wouldPopPhantom(s, i)) s.phantomPop = { channel: i }; ch.phantom = true; },
  mute(s, i, v = true) { s.channels[i].mute = v; },
  pfl(s, i, v = true) { s.channels[i].solo = v; },
  fader(s, i, v) { s.channels[i].fader = v; },
  aux(s, i, n, v) { s.channels[i]['aux' + n] = v; },
  gain(s, i) { let lo = 0, hi = 1; for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; s.channels[i].gain = m; const l = (w.computeAudio(s).chanInBaseline || [])[i] || 0; if (l < 1.6) lo = m; else hi = m; } },
  setGain(s, i) { A.pfl(s, i); A.gain(s, i); A.pfl(s, i, false); },
};
const U = 0.75;
// Each solver plays the lesson's own hint steps, in order.
const SOLVE = {
  is1: (s) => { A.setGain(s, 0); A.mute(s, 0, false); A.fader(s, 0, U); },
  is2: (s) => { A.setGain(s, 0); A.mute(s, 0, false); A.fader(s, 0, U); A.mute(s, 1); A.phantom(s, 1); A.setGain(s, 1); A.mute(s, 1, false); A.fader(s, 1, U); },
  is3: (s) => { A.mute(s, 2); A.phantom(s, 2); A.setGain(s, 2); A.mute(s, 2, false); A.fader(s, 2, U); A.setGain(s, 3); A.mute(s, 3, false); A.fader(s, 3, U); },
  is4: (s) => { A.setGain(s, 3); A.fader(s, 3, U); },
  is5: (s) => { A.mute(s, 1); A.phantom(s, 1); A.mute(s, 1, false); },
  isHum: (s) => { [0, 1, 2].forEach((i) => { A.mute(s, i); A.mute(s, i, false); }); A.mute(s, 3); s.groundLift = { ...(s.groundLift || {}), laptop: true }; A.mute(s, 3, false); },
  sy1: (s) => { A.mute(s, 6, false); A.fader(s, 6, U); s.master.mute = false; s.master.fader = U; },
  sy2: (s) => { A.setGain(s, 6); },
  sy3: (s) => { for (let v = 0.05; v <= 1; v += 0.01) { s.outputs.pa_l.volume = v; s.outputs.pa_r.volume = v; const c = w.computeAudio(s).contributions.playback; if (Math.max(c.pa_l, c.pa_r) >= 0.4) break; } },
  sy4: (s) => { A.aux(s, 6, 1, 0.6); s.outputs.wedge.volume = 0.6; A.aux(s, 6, 2, 0.6); s.outputs.wedge2.volume = 0.6; },
  bg1: (s) => { A.mute(s, 9); s.micIn.keys = 4; A.mute(s, 9, false); },
  bg2: (s) => { A.mute(s, 11, false); A.fader(s, 11, 0.72); },
  bg3: (s) => { s.cables.kick = 1; A.mute(s, 0, false); A.fader(s, 0, 0.72); },
  bg4: (s) => { A.aux(s, 9, 3, 0.7); },
  sc1: (s) => { for (let i = 0; i < 14; i++) { A.pfl(s, i); A.pfl(s, i, false); } A.mute(s, 2); A.mute(s, 3); s.micIn.rack = 3; s.micIn.floor = 4; s.cables.rack = 3; s.cables.floor = 4; A.mute(s, 2, false); A.mute(s, 3, false); },
  sc2: (s) => { [0, 1, 2, 3].forEach((i) => A.setGain(s, i)); [4, 5].forEach((i) => { A.mute(s, i); A.phantom(s, i); }); [4, 5].forEach((i) => { A.setGain(s, i); A.mute(s, i, false); }); },
  sc3: (s) => { A.mute(s, 6); A.phantom(s, 6); [6, 7, 8, 9, 10, 11, 12, 13].forEach((i) => A.setGain(s, i)); A.mute(s, 6, false); },
  sc4: (s) => { A.mute(s, 10, false); A.fader(s, 10, 0.75); for (let i = 0; i < 14; i++) if (i !== 10) { A.mute(s, i, false); A.fader(s, i, 0.6); } },
  sc5: (s) => { A.aux(s, 10, 1, 0.7); A.aux(s, 11, 2, 0.7); A.aux(s, 12, 3, 0.7); A.aux(s, 13, 4, 0.7); },
  sc6: (s) => { A.aux(s, 6, 2, 0.6); A.aux(s, 9, 3, 0.6); A.aux(s, 8, 1, 0.6); },
  fb1: (s) => { A.aux(s, 0, 1, 0.3); },
  fb2: (s) => { for (let v = 0.3; v < 1; v += 0.01) { A.aux(s, 0, 1, v); if (-w.feedbackMargins(s, w.computeAudio(s)).wedge < 6.5) break; } },
  fbAim: (s) => { s.micSetup.vocal.pattern = 'super'; },
  fbPa: (s) => { s.paLine = w.PA_LINE_DEFAULT; },
  fb3: (s) => { A.mute(s, 1); },
  fb4: (s) => { const eq = (s.outputs.wedge.eq || new Array(25).fill(0)).slice(); eq[14] = -6; s.outputs.wedge.eq = eq; },
  fb5: (s) => { s.channels[0].highpass = true; },
  mwHpf: (s) => { s.channels[0].highpass = true; },
  mwMoreMe: (s) => { [1, 2, 3].forEach((i) => A.aux(s, i, 1, 0.05)); },
};
// verifyEach lessons latch speaker checks in React state, so they "win" on load here.
const WINS_ON_LOAD_OK = new Set(['sy4']);
let bad = 0;
for (const id of Object.keys(SOLVE)) {
  const lv = byId(id);
  if (!lv) { console.log(`  MISSING ${id}`); bad++; continue; }
  const s0 = load(lv);
  const atLoad = blockers(lv, s0);
  const s = load(lv); SOLVE[id](s);
  const after = blockers(lv, s);
  const okLoad = atLoad.length > 0 || WINS_ON_LOAD_OK.has(id);
  const ok = okLoad && after.length === 0;
  if (!ok) bad++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${id.padEnd(9)} ${okLoad ? '' : 'wins on load  '}${after.length ? 'blocked by: ' + after.join(', ') : ''}`);
}
console.log(bad ? `\n${bad} lesson(s) failed.` : '\nEvery lesson starts unsolved and solves by its own hints.');
process.exit(bad ? 1 : 0);

// 효과음: 파일 없이 Web Audio로 짧은 소리를 만들어서 재생
// 브라우저는 사용자가 한 번이라도 클릭/터치한 뒤에만 소리를 허용하므로 unlock()을 그때 부른다
let ctx = null;
let muted = false;
try { muted = localStorage.getItem('omok3d-mute') === '1'; } catch { /* 저장소 없음 */ }

function audio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// 음 하나: 시작 주파수 -> 끝 주파수로 미끄러지며 빠르게 사라지는 소리
function tone({ freq, to = freq, type = 'sine', dur = 0.12, vol = 0.25, delay = 0 }) {
  if (muted) return;
  const a = audio();
  if (!a) return;
  const t = a.currentTime + delay;
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + dur);
  gain.gain.setValueAtTime(vol, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(gain).connect(a.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

export const sound = {
  get muted() { return muted; },

  setMuted(on) {
    muted = on;
    try { localStorage.setItem('omok3d-mute', on ? '1' : '0'); } catch { /* 저장소 없음 */ }
  },

  unlock() { if (!muted) audio(); },

  // 돌 놓는 "톡" 소리 (흑은 조금 낮게)
  place(isBlack) {
    const base = isBlack ? 480 : 600;
    tone({ freq: base, to: base * 0.3, type: 'triangle', dur: 0.09, vol: 0.35 });
  },

  win() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
      tone({ freq: f, dur: 0.22, vol: 0.18, delay: i * 0.09 }));
  },

  lose() {
    [392, 329.63, 261.63].forEach((f, i) =>
      tone({ freq: f, dur: 0.25, vol: 0.16, delay: i * 0.12 }));
  },

  // 온라인에서 내 차례가 됐을 때 짧은 알림
  turn() { tone({ freq: 880, dur: 0.15, vol: 0.12, delay: 0.12 }); },
};

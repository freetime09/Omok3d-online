// 시작점: 규칙(Board), 화면(GameView), 미니맵, 버튼(UI), AI, 온라인, 소리를 서로 연결
import { Board, SIZE, BLACK, WHITE, EMPTY, toIndex, fromIndex } from './board.js';
import { chooseMove } from './ai.js';
import { GameView } from './scene.js';
import { Minimap } from './minimap.js';
import { runsThrough } from './lines.js';
import { UI } from './ui.js';
import { Online } from './online.js';
import { sound } from './sound.js';

const state = {
  board: new Board(),
  mode: 'pvp',            // 'pvp' | 'ai' | 'online'
  first: 'human',         // AI 모드에서 누가 먼저 두는지
  layer: Math.floor(SIZE / 2),
  thinking: false,
  toast: '',              // 잠깐 보여줄 알림
  muted: sound.muted,
  online: null,
  get humanColor() { return this.first === 'human' ? BLACK : WHITE; },
};
let aiTimer = null;
let toastTimer = null;
let hover = -1;    // 미리보기 중인 칸 번호
let pending = -1;  // 폰: 한 번 눌러둔 칸 (같은 칸을 또 누르면 착수)
let prev = { len: 0, over: false, myTurn: false }; // 소리·알림용 직전 상태

const isAiTurn = () =>
  state.mode === 'ai' && !state.board.over && state.board.turn !== state.humanColor;

// 지금 이 화면에서 돌을 둘 수 있는지
const canPlayNow = () =>
  state.mode === 'online' ? online.canPlay() : !state.board.over && !state.thinking && !isAiTurn();

// ---------- 모듈 만들기 ----------
const view = new GameView(document.getElementById('view'), {
  onPick(x, y, z, pointerType) {
    if (!canPlayNow() || !state.board.canPlace(x, y, z)) return;
    // 폰(터치): 첫 번째 탭은 미리보기, 같은 칸을 한 번 더 누르면 착수
    if (pointerType !== 'mouse') {
      const i = toIndex(x, y, z);
      if (pending !== i) {
        pending = i;
        setPreview(x, y, z);
        showToast('같은 칸을 한 번 더 누르면 둬요');
        return;
      }
    }
    pending = -1;
    if (state.toast) { state.toast = ''; clearTimeout(toastTimer); } // "한 번 더 누르면" 안내 지우기
    if (state.mode === 'online') return online.pick(x, y, z);
    if (state.board.place(x, y, z)) afterMove();
  },
  onHover(x, y, z) {
    if (pending >= 0) return; // 폰에서 눌러둔 미리보기는 유지
    setPreview(x, y, z);
  },
});

const minimap = new Minimap(document.getElementById('layers'), (y) => setLayer(y));

const online = new Online({
  onUpdate(message) {
    if (state.mode !== 'online') return;
    if (message) showToast(message);
    state.board = online.board;
    refresh();
  },
});
state.online = online; // UI가 방 정보를 읽을 수 있게

const ui = new UI({
  onLayer: (y) => setLayer(y),
  onLayerStep: (d) => setLayer(state.layer + d),
  onShowAll: (on) => view.setShowAll(on),
  onToggleSound: () => { sound.setMuted(!sound.muted); state.muted = sound.muted; ui.render(state); },
  onMode: setMode,
  onFirst: (f) => { state.first = f; restart(); },
  onUndo: undo,
  onRestart: restart,
  onUndoRequest: () => online.requestUndo(),
  onUndoAnswer: (accept) => online.answerUndo(accept),
  onRematch: () => online.rematch(),
  onLeaveRoom: () => online.leaveRoom(),
  onCopyCode: copyCode,
});

// 브라우저는 사용자가 한 번 누른 뒤에만 소리를 허용함
window.addEventListener('pointerdown', () => sound.unlock());

// ---------- 미리보기 (유령 돌 + 연결선 + 미니맵) ----------
function setPreview(x, y, z) {
  const b = state.board;
  if (x === null || x === undefined || !canPlayNow() || !b.canPlace(x, y, z)) {
    hover = -1;
    view.showGhost(null);
    view.clearPreview();
  } else {
    hover = toIndex(x, y, z);
    view.showGhost(x, z, b.turn);
    view.showPreview(runsThrough(b.cells, x, y, z, b.turn));
  }
  minimap.render(b, state.layer, hover, b.turn);
}

function clearPreview() {
  pending = -1;
  setPreview(null);
}

// ---------- 화면 갱신 ----------
function refresh() {
  clearPreview();
  view.sync(state.board);
  minimap.render(state.board, state.layer);
  ui.render(state);
  feedback();
}

// 새 수, 승패, 내 차례에 맞춰 소리를 낸다
function feedback() {
  const b = state.board;
  const len = b.history.length;
  const myTurn = state.mode === 'online' && online.canPlay();

  if (len === prev.len + 1) sound.place(b.cells[b.history.at(-1)] === BLACK);

  if (b.over && !prev.over && b.winner) {
    let mine = true; // 2인 모드는 누가 이겼든 승리음
    if (state.mode === 'ai') mine = b.winner === state.humanColor;
    if (state.mode === 'online' && online.myColor !== EMPTY) mine = b.winner === online.myColor;
    mine ? sound.win() : sound.lose();
  }
  // 다른 탭을 보고 있을 때 내 차례가 되면 알림음
  if (myTurn && !prev.myTurn && document.hidden) sound.turn();

  prev = { len, over: b.over, myTurn };
}

function showToast(text) {
  state.toast = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { state.toast = ''; ui.render(state); }, 3000);
  ui.render(state);
}

function setLayer(y) {
  state.layer = Math.max(0, Math.min(SIZE - 1, y));
  view.setLayer(state.layer);
  clearPreview();
  ui.render(state);
}

// ---------- 모드 ----------
function setMode(m) {
  if (m === state.mode) return;
  if (state.mode === 'online') online.stop();
  state.mode = m;
  prev = { len: 0, over: false, myTurn: false };
  if (m === 'online') {
    clearTimeout(aiTimer);
    state.thinking = false;
    state.board = online.board;
    refresh();
    online.start();
  } else {
    state.board = new Board();
    restart();
  }
}

async function copyCode() {
  const code = online.room?.code;
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
    showToast(`방 코드 ${code}를 복사했어요`);
  } catch {
    showToast(`복사하지 못했어요. 방 코드는 ${code}예요`);
  }
}

// ---------- 로컬 게임 (2인 / AI) ----------
function afterMove() {
  refresh();
  if (isAiTurn()) runAi();
}

function runAi() {
  state.thinking = true;
  ui.render(state);
  // 바로 두면 무엇을 뒀는지 보기 어려워서 잠깐 쉬었다가 둔다
  aiTimer = setTimeout(() => {
    const i = chooseMove(state.board, state.board.turn);
    state.board.place(...fromIndex(i));
    state.thinking = false;
    refresh();
  }, 450);
}

function undo() {
  if (state.thinking) return;
  state.board.undo();
  // AI 모드에서는 내 차례가 될 때까지 한 수 더 무른다
  if (state.mode === 'ai') {
    while (state.board.history.length && state.board.turn !== state.humanColor) state.board.undo();
  }
  refresh();
  if (isAiTurn()) runAi(); // AI가 선공이고 첫 수까지 무른 경우
}

function restart() {
  clearTimeout(aiTimer);
  state.thinking = false;
  state.board.reset();
  prev = { len: 0, over: false, myTurn: false };
  refresh();
  if (isAiTurn()) runAi();
}

document.getElementById('loading').remove();
restart();

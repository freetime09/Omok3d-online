// HTML 버튼·글자 담당 (게임 규칙이나 3D는 모름)
import { SIZE, BLACK, EMPTY, fromIndex } from './board.js';

const $ = (id) => document.getElementById(id);
const NAME = { [BLACK]: '흑', 2: '백' };
const TITLE = '3D 오목';

export class UI {
  constructor(handlers) {
    this.status = $('status');
    this.roomInfo = $('roomInfo');
    this.roomText = $('roomText');

    document.querySelectorAll('[data-mode]').forEach((b) =>
      b.addEventListener('click', () => handlers.onMode(b.dataset.mode)));
    document.querySelectorAll('[data-first]').forEach((b) =>
      b.addEventListener('click', () => handlers.onFirst(b.dataset.first)));
    $('showAll').addEventListener('change', (e) => handlers.onShowAll(e.target.checked));
    $('sound').addEventListener('click', handlers.onToggleSound);
    $('undo').addEventListener('click', handlers.onUndo);
    $('restart').addEventListener('click', handlers.onRestart);
    $('undoReq').addEventListener('click', handlers.onUndoRequest);
    $('undoYes').addEventListener('click', () => handlers.onUndoAnswer(true));
    $('undoNo').addEventListener('click', () => handlers.onUndoAnswer(false));
    $('rematch').addEventListener('click', handlers.onRematch);
    $('leaveRoom').addEventListener('click', handlers.onLeaveRoom);
    $('copyCode').addEventListener('click', handlers.onCopyCode);

    // 키보드: ↑↓ 또는 W/S로 층 이동, 1~7로 바로 이동 (입력칸에 쓰는 중엔 무시)
    window.addEventListener('keydown', (e) => {
      if (e.target.closest('input, textarea')) return;
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') { handlers.onLayerStep(1); e.preventDefault(); }
      else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') { handlers.onLayerStep(-1); e.preventDefault(); }
      else if (/^[1-9]$/.test(e.key) && Number(e.key) <= SIZE) handlers.onLayer(Number(e.key) - 1);
    });
  }

  render(s) {
    const { board, mode, first, thinking, online, toast, muted } = s;
    const isOnline = mode === 'online';
    const room = isOnline ? online.room : null;

    document.querySelectorAll('[data-mode]').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    document.querySelectorAll('[data-first]').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.first === first)));

    $('sound').setAttribute('aria-pressed', String(!muted));
    $('sound').textContent = muted ? '소리 꺼짐' : '소리 켜짐';

    // 모드별로 보이는 버튼 바꾸기
    $('firstSeg').hidden = mode !== 'ai';
    $('localBtns').hidden = isOnline;
    $('onlineBtns').hidden = !isOnline || !room;
    $('undo').disabled = board.history.length === 0 || thinking;

    if (isOnline && room) this.renderOnline(room, online);
    else { $('undoAsk').hidden = true; this.roomInfo.hidden = true; }

    const last = board.history.at(-1);
    const lastLayer = last === undefined ? -1 : fromIndex(last)[1];
    const msg = isOnline ? this.onlineMessage(room, board, online, lastLayer) : this.localMessage(s, lastLayer);
    this.status.textContent = toast || msg;

    // 온라인에서 내 차례면 상태 표시를 강조하고 탭 제목에도 표시
    const myTurn = isOnline && online.canPlay();
    this.status.classList.toggle('your-turn', myTurn && !toast);
    document.title = myTurn ? `● 내 차례 | ${TITLE}` : TITLE;
  }

  renderOnline(room, online) {
    const me = online.myColor;
    const player = me !== EMPTY;
    const myMoves = room.history.length >= (me === BLACK ? 1 : 2);

    $('undoReq').hidden = !player || room.status !== 'playing';
    $('undoReq').disabled = room.undoBy !== EMPTY || !myMoves;
    $('undoReq').textContent = room.undoBy === me && player ? '무르기 요청 중' : '무르기 요청';

    const full = room.players.every(Boolean);
    $('rematch').hidden = !player || room.status !== 'over' || !full;
    $('rematch').disabled = room.rematch.includes(me);
    $('rematch').textContent = room.rematch.includes(me) ? '상대 기다리는 중' : '한 판 더';

    // 상대가 무르기를 요청했을 때만 수락/거절 바 표시
    $('undoAsk').hidden = !(player && room.undoBy !== EMPTY && room.undoBy !== me);

    // 방 정보: 코드, 플레이어, 관전자 (서버 값이라 textContent로만 넣음)
    const names = room.players.map((p) => {
      if (!p) return '빈자리';
      const color = p.color ? `${NAME[p.color]} ` : '';
      const you = p.color && p.color === me ? ' (나)' : '';
      return `${color}${p.name}${you}`;
    });
    const watch = room.spectators ? `, 관전 ${room.spectators}명` : '';
    this.roomText.textContent = `방 코드 ${room.code}: ${names.join(' vs ')}${watch}`;
    this.roomInfo.hidden = false;
  }

  onlineMessage(room, board, online, lastLayer) {
    if (!room) return '온라인 대전: 방을 만들거나 들어가세요';
    const me = online.myColor;
    if (room.status === 'waiting') return '상대가 들어오길 기다리는 중이에요. 방 코드를 친구에게 알려주세요';
    if (room.status === 'over') {
      if (!room.winner) return '무승부예요';
      const why = room.forfeit ? ' (상대가 나갔어요)' : '';
      if (me === EMPTY) return `${NAME[room.winner]}이 이겼어요`;
      return room.winner === me ? `이겼어요!${why}` : '졌어요';
    }
    const where = lastLayer >= 0 ? ` (마지막 수: ${lastLayer + 1}층)` : '';
    if (room.undoBy !== EMPTY) {
      return room.undoBy === me ? '무르기 요청을 보냈어요. 상대의 답을 기다리는 중이에요' : '상대가 무르기를 요청했어요';
    }
    if (me === EMPTY) return `관전 중: ${NAME[board.turn]} 차례예요${where}`;
    return board.turn === me ? `내 차례예요, ${NAME[me]}${where}` : `상대 차례예요${where}`;
  }

  localMessage({ board, mode, thinking, humanColor }, lastLayer) {
    if (board.winner) {
      if (mode === 'ai') return board.winner === humanColor ? '이겼어요!' : 'AI가 이겼어요';
      return `${NAME[board.winner]}이 이겼어요!`;
    }
    if (board.draw) return '무승부예요';
    if (thinking) return 'AI가 생각하는 중이에요';
    const where = lastLayer >= 0 ? ` (마지막 수: ${lastLayer + 1}층)` : '';
    if (mode === 'ai') return `내 차례예요, ${NAME[humanColor]}${where}`;
    return `${NAME[board.turn]} 차례예요${where}`;
  }
}

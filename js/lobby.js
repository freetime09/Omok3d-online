// 온라인 로비 화면: 닉네임, 방 만들기, 코드 입장, 방 목록
const $ = (id) => document.getElementById(id);
const STATUS = { waiting: '상대 기다리는 중', playing: '게임 중', over: '게임 끝' };

export class Lobby {
  constructor({ onCreate, onJoin }) {
    this.root = $('lobby');
    this.nick = $('nickname');
    this.code = $('roomCode');
    this.msg = $('lobbyMsg');
    this.list = $('roomList');

    try { this.nick.value = localStorage.getItem('omok3d-nick') ?? ''; } catch { /* 저장소 없음 */ }

    $('createRoom').addEventListener('click', () => onCreate(this.name()));
    $('joinForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = this.code.value.trim().toUpperCase();
      if (code.length !== 4) return this.setMessage('방 코드 4자리를 입력해 주세요.');
      onJoin(code, this.name());
    });
    this.code.addEventListener('input', () => { this.code.value = this.code.value.toUpperCase(); });

    // 목록의 "입장"/"관전" 버튼 (이벤트 위임)
    this.list.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-code]');
      if (btn) onJoin(btn.dataset.code, this.name());
    });
  }

  name() {
    const n = this.nick.value.trim().slice(0, 12);
    try { localStorage.setItem('omok3d-nick', n); } catch { /* 저장소 없음 */ }
    return n;
  }

  show(on) { this.root.hidden = !on; }
  setMessage(text) { this.msg.textContent = text; }

  // 서버에서 받은 값은 전부 textContent로 넣는다 (HTML로 해석되지 않게)
  renderRooms(rooms) {
    this.list.replaceChildren();
    if (!rooms.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = '아직 열린 방이 없어요. 방을 만들어 보세요.';
      this.list.appendChild(li);
      return;
    }
    for (const r of rooms) {
      const li = document.createElement('li');
      const info = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = r.name;
      const meta = document.createElement('span');
      const watch = r.spectators ? `, 관전 ${r.spectators}명` : '';
      meta.textContent = `${r.code}  ${r.players}/2명, ${STATUS[r.status] ?? ''}${watch}`;
      info.append(title, meta);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.code = r.code;
      btn.textContent = r.players < 2 ? '입장' : '관전';
      li.append(info, btn);
      this.list.appendChild(li);
    }
  }
}

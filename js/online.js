// 온라인 모드 담당 (Supabase)
// - 방 만들기/입장/착수 등은 DB 함수(rpc)를 불러요. 검증과 승패 판정은 DB가 해요
// - 방 상태는 DB가 'omok:room:코드' 채널로 보내주고, 우리는 받아서 판을 다시 그려요
// - 접속표시(presence)로 상대가 나간 걸 감지하면 즉시 상대 이탈 처리를 요청해요
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { Board, EMPTY, fromIndex } from './board.js';
import { Lobby } from './lobby.js';

const HEARTBEAT_MS = 20000;

export class Online {
  constructor({ onUpdate }) {
    this.onUpdate = onUpdate; // 상태가 바뀔 때마다 main.js에 알림
    this.sb = null;           // Supabase 클라이언트
    this.uid = null;          // 내 익명 사용자 id
    this.name = '';
    this.code = null;         // 들어가 있는 방 코드
    this.row = null;          // DB가 보낸 방 한 줄
    this.room = null;         // UI가 쓰는 형태로 바꾼 방 상태
    this.board = new Board();
    this.lobbyCh = null;
    this.roomCh = null;
    this.heartbeat = null;
    this.active = false;

    this.lobby = new Lobby({
      onCreate: (name) => this.create(name),
      onJoin: (code, name) => this.join(code, name),
    });
  }

  // ---------- 켜기 / 끄기 ----------
  async start() {
    this.active = true;
    this.lobby.show(!this.code);
    this.onUpdate();
    if (await this.ensureConnected()) this.refreshRooms();
  }

  async stop() {
    this.active = false;
    await this.leaveRoom(true);
    this.lobby.show(false);
  }

  // 익명 로그인 + 로비 채널 구독 (한 번만)
  async ensureConnected() {
    if (this.uid) return true;
    this.lobby.setMessage('서버에 연결하는 중이에요.');
    try {
      this.sb ??= createClient(SUPABASE_URL, SUPABASE_KEY);
      // 새로고침해도 같은 익명 사용자로 유지됨 (브라우저에 세션 저장)
      let { data: { session } } = await this.sb.auth.getSession();
      if (!session) {
        const { data, error } = await this.sb.auth.signInAnonymously();
        if (error) throw error;
        session = data.session;
      }
      this.uid = session.user.id;
      await this.sb.realtime.setAuth(); // private 채널 권한 확인에 필요

      let timer = null;
      this.lobbyCh = this.sb.channel('omok:lobby', { config: { private: true } })
        .on('broadcast', { event: 'rooms' }, () => {
          clearTimeout(timer); // 변경이 몰리면 한 번만 새로고침
          timer = setTimeout(() => this.refreshRooms(), 300);
        })
        .subscribe();

      this.lobby.setMessage('');
      return true;
    } catch (e) {
      console.error(e);
      this.lobby.setMessage('서버에 연결하지 못했어요. Supabase에서 익명 로그인이 켜져 있는지 확인해 주세요.');
      return false;
    }
  }

  async refreshRooms() {
    if (!this.sb || this.code) return;
    const { data, error } = await this.sb.rpc('omok_list_rooms');
    if (!error) this.lobby.renderRooms(data ?? []);
  }

  // ---------- 방 만들기 / 입장 / 나가기 ----------
  async create(name) {
    if (!(await this.ensureConnected())) return;
    this.name = name;
    const { data: code, error } = await this.sb.rpc('omok_create_room', { p_name: name });
    if (error) return this.lobby.setMessage(error.message);
    await this.enterRoom(code);
  }

  async join(code, name) {
    if (!(await this.ensureConnected())) return;
    this.name = name;
    const { error } = await this.sb.rpc('omok_join_room', { p_code: code, p_name: name });
    if (error) return this.lobby.setMessage(error.message);
    await this.enterRoom(code.toUpperCase());
  }

  async enterRoom(code) {
    await this.closeRoomChannel();
    this.code = code;
    this.lobby.setMessage('');
    this.lobby.show(false);

    this.roomCh = this.sb.channel(`omok:room:${code}`, {
      config: { private: true, presence: { key: this.uid } },
    })
      .on('broadcast', { event: 'state' }, ({ payload }) => this.applyRow(payload))
      .on('broadcast', { event: 'closed' }, () => this.backToLobby('플레이어가 모두 나가서 방이 닫혔어요.'))
      .on('broadcast', { event: 'undo_answer' }, ({ payload }) => {
        // 내가 요청한 무르기에 대한 답일 때만 알림
        if (this.room && this.room.undoBy !== EMPTY && this.room.undoBy === this.myColor) {
          this.onUpdate(payload.accepted ? '상대가 무르기를 받아줬어요.' : '상대가 무르기를 거절했어요.');
        }
      })
      .on('presence', { event: 'sync' }, () => this.updateSpectators())
      .on('presence', { event: 'leave' }, ({ key }) => this.onPresenceLeave(key))
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await this.roomCh.track({ name: this.name });
          await this.fetchRow(); // 구독 전에 지나간 상태가 있을 수 있어서 한 번 직접 읽음
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          this.onUpdate('방 연결이 불안정해요. 잠시 뒤 다시 시도해 주세요.');
        }
      });

    // 방에 있는 동안 주기적으로 신호 (60초 넘게 신호 없는 방은 DB가 정리)
    // 주의: supabase.rpc()는 await(또는 .then)를 해야 실제로 요청이 나가요
    this.heartbeat = setInterval(async () => {
      if (this.code) await this.sb.rpc('omok_heartbeat', { p_code: this.code });
    }, HEARTBEAT_MS);
    this.onUpdate();
  }

  async fetchRow() {
    const { data } = await this.sb.from('rooms').select('*').eq('code', this.code).maybeSingle();
    if (data) this.applyRow(data);
    else this.backToLobby('방을 찾을 수 없어요.');
  }

  async closeRoomChannel() {
    clearInterval(this.heartbeat);
    if (this.roomCh) {
      const ch = this.roomCh;
      this.roomCh = null;
      await this.sb.removeChannel(ch);
    }
  }

  async leaveRoom(silent = false) {
    const code = this.code;
    if (!code) return;
    this.code = null;
    await this.closeRoomChannel();
    await this.sb.rpc('omok_leave_room', { p_code: code });
    if (!silent) this.backToLobby();
  }

  backToLobby(message = '') {
    this.closeRoomChannel();
    this.code = null;
    this.row = null;
    this.room = null;
    this.board = new Board();
    this.lobby.show(this.active);
    this.lobby.setMessage(message);
    this.refreshRooms();
    this.onUpdate();
  }

  // ---------- 접속표시(presence) ----------
  presenceKeys() {
    return this.roomCh ? Object.keys(this.roomCh.presenceState()) : [];
  }

  updateSpectators() {
    if (!this.room) return;
    const seats = [this.row.seat0, this.row.seat1];
    this.room.spectators = this.presenceKeys().filter((k) => !seats.includes(k)).length;
    this.onUpdate();
  }

  // 상대가 나가면 (다른 탭에 아직 남아있지 않다면) 즉시 이탈 처리 요청
  async onPresenceLeave(key) {
    if (!this.row || this.myColor === EMPTY) return;
    const opponent = this.row.seat0 === this.uid ? this.row.seat1 : this.row.seat0;
    if (key !== opponent || this.presenceKeys().includes(key)) return;
    await this.sb.rpc('omok_opponent_left', { p_code: this.code });
  }

  // ---------- DB 상태 반영 ----------
  applyRow(row) {
    if (!row || row.code !== this.code) return;
    this.row = row;
    const players = [
      row.seat0 ? { name: row.name0, color: row.color0 } : null,
      row.seat1 ? { name: row.name1, color: row.color1 } : null,
    ];
    const you = row.seat0 === this.uid ? row.color0 : row.seat1 === this.uid ? row.color1 : EMPTY;
    this.room = {
      code: row.code,
      name: row.name,
      status: row.status,
      players,
      spectators: this.room?.spectators ?? 0,
      history: row.history,
      winner: row.winner,
      forfeit: row.forfeit,
      undoBy: row.undo_by,
      rematch: row.rematch,
      you,
    };
    // 기록을 처음부터 다시 둬서 판을 만든다 (승리 줄도 같은 규칙으로 계산됨)
    const b = new Board();
    for (const i of row.history) b.place(...fromIndex(i));
    if (row.forfeit) b.winner = row.winner;
    this.board = b;
    this.updateSpectators();
    this.onUpdate();
  }

  // ---------- 내 행동 ----------
  get myColor() { return this.room?.you ?? EMPTY; }

  canPlay() {
    return this.room?.status === 'playing' && this.myColor !== EMPTY
      && this.board.turn === this.myColor && this.room.undoBy === EMPTY;
  }

  async call(fn, args) {
    const { error } = await this.sb.rpc(fn, { p_code: this.code, ...args });
    if (!error) return;
    // 방이 이미 지워졌으면 판에 갇혀 있지 않고 로비로 돌아감
    if (error.message.includes('방이 없어요')) this.backToLobby('방이 닫혔어요. 새 방을 만들거나 다른 방에 들어가 주세요.');
    else this.onUpdate(error.message);
  }

  pick(x, y, z) {
    if (this.canPlay() && this.board.canPlace(x, y, z)) this.call('omok_move', { p_x: x, p_y: y, p_z: z });
  }

  requestUndo() { this.call('omok_request_undo'); }
  answerUndo(accept) { this.call('omok_answer_undo', { p_accept: accept }); }
  rematch() { this.call('omok_rematch'); }
}

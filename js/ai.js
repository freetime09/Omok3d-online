// 간단한 AI: "5칸짜리 줄(창)"마다 점수를 매겨서 가장 좋은 빈칸을 고른다
import { SIZE, WIN_LEN, DIRS, EMPTY, toIndex, inBounds, other } from './board.js';

// 판 안에 들어가는 모든 5칸 창을 미리 계산 (13방향 전부)
const WINDOWS = [];
for (let y = 0; y < SIZE; y++)
  for (let z = 0; z < SIZE; z++)
    for (let x = 0; x < SIZE; x++)
      for (const [dx, dy, dz] of DIRS) {
        const ex = x + dx * (WIN_LEN - 1), ey = y + dy * (WIN_LEN - 1), ez = z + dz * (WIN_LEN - 1);
        if (!inBounds(ex, ey, ez)) continue;
        const w = [];
        for (let k = 0; k < WIN_LEN; k++) w.push(toIndex(x + dx * k, y + dy * k, z + dz * k));
        WINDOWS.push(w);
      }

// 칸 번호 -> 그 칸을 포함하는 창 목록
const CELL_WINDOWS = Array.from({ length: SIZE ** 3 }, () => []);
WINDOWS.forEach((w) => w.forEach((i) => CELL_WINDOWS[i].push(w)));

// 창 안에 내 돌이 n개 있을 때 거기 두는 가치 (n=4면 두는 순간 승리)
const ATTACK = [1, 12, 150, 4000, 1e6];
const DEFEND = [0, 10, 120, 3000, 5e5];
const MID = (SIZE - 1) / 2;

export function chooseMove(board, color) {
  const cells = board.cells;
  const opp = other(color);
  let best = -Infinity, bestList = [];

  for (let i = 0; i < cells.length; i++) {
    if (cells[i] !== EMPTY) continue;
    let score = 0;
    for (const w of CELL_WINDOWS[i]) {
      let mine = 0, theirs = 0;
      for (const c of w) {
        if (cells[c] === color) mine++;
        else if (cells[c] === opp) theirs++;
      }
      if (theirs === 0) score += ATTACK[mine];
      else if (mine === 0) score += DEFEND[theirs];
    }
    // 가운데에 가까울수록 살짝 가산
    const x = i % SIZE, z = Math.floor(i / SIZE) % SIZE, y = Math.floor(i / (SIZE * SIZE));
    score -= (Math.abs(x - MID) + Math.abs(y - MID) + Math.abs(z - MID)) * 0.5;

    if (score > best + 1e-9) { best = score; bestList = [i]; }
    else if (Math.abs(score - best) < 1e-9) bestList.push(i);
  }
  return bestList[Math.floor(Math.random() * bestList.length)];
}

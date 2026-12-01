// 게임 규칙만 담당하는 모듈 (화면과 무관)
// 좌표: x, z = 가로 평면, y = 층(높이). 모두 0 ~ SIZE-1
export const SIZE = 7;
export const WIN_LEN = 5;
export const EMPTY = 0, BLACK = 1, WHITE = 2;

// 13방향: (dx,dy,dz) 26개 중 서로 반대인 쌍을 하나로 친 것
export const DIRS = (() => {
  const dirs = [];
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++)
      for (let dz = -1; dz <= 1; dz++) {
        if (!dx && !dy && !dz) continue;
        const first = dx !== 0 ? dx : dy !== 0 ? dy : dz;
        if (first > 0) dirs.push([dx, dy, dz]);
      }
  return dirs;
})();

export const toIndex = (x, y, z) => x + SIZE * (z + SIZE * y);
export const fromIndex = (i) => {
  const x = i % SIZE;
  const z = Math.floor(i / SIZE) % SIZE;
  const y = Math.floor(i / (SIZE * SIZE));
  return [x, y, z];
};
export const inBounds = (x, y, z) =>
  x >= 0 && y >= 0 && z >= 0 && x < SIZE && y < SIZE && z < SIZE;
export const other = (color) => (color === BLACK ? WHITE : BLACK);

export class Board {
  constructor() { this.reset(); }

  reset() {
    this.cells = new Uint8Array(SIZE ** 3);
    this.history = [];      // 둔 순서대로 칸 번호
    this.turn = BLACK;      // 흑이 선공
    this.winner = EMPTY;    // 0 = 진행 중
    this.winLine = null;    // 이긴 돌들의 칸 번호
    this.draw = false;
  }

  get over() { return this.winner !== EMPTY || this.draw; }

  canPlace(x, y, z) {
    return !this.over && inBounds(x, y, z) && this.cells[toIndex(x, y, z)] === EMPTY;
  }

  place(x, y, z) {
    if (!this.canPlace(x, y, z)) return false;
    const color = this.turn;
    this.cells[toIndex(x, y, z)] = color;
    this.history.push(toIndex(x, y, z));

    const line = this.findWinLine(x, y, z, color);
    if (line) {
      this.winner = color;
      this.winLine = line;
    } else if (this.history.length === this.cells.length) {
      this.draw = true;
    }
    this.turn = other(color);
    return true;
  }

  undo() {
    const last = this.history.pop();
    if (last === undefined) return false;
    this.turn = this.cells[last];
    this.cells[last] = EMPTY;
    this.winner = EMPTY;
    this.winLine = null;
    this.draw = false;
    return true;
  }

  // 방금 둔 돌에서 13방향으로 같은 색이 5개 이상 이어졌는지 확인
  findWinLine(x, y, z, color) {
    for (const [dx, dy, dz] of DIRS) {
      const line = [toIndex(x, y, z)];
      for (const s of [1, -1]) {
        let nx = x + dx * s, ny = y + dy * s, nz = z + dz * s;
        while (inBounds(nx, ny, nz) && this.cells[toIndex(nx, ny, nz)] === color) {
          line.push(toIndex(nx, ny, nz));
          nx += dx * s; ny += dy * s; nz += dz * s;
        }
      }
      if (line.length >= WIN_LEN) return line;
    }
    return null;
  }
}

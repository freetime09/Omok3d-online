// 연결선 미리보기 계산: "이 칸에 color 돌을 두면" 13방향으로 이어지는 줄들을 찾는다
import { DIRS, toIndex, inBounds, WIN_LEN } from './board.js';

// 반환: [{ cells: [칸 번호...], from: [x,y,z], to: [x,y,z], length }]
// 길이 2 이상(=기존 내 돌과 하나라도 이어지는) 줄만, 긴 줄부터
export function runsThrough(cells, x, y, z, color) {
  const runs = [];
  for (const [dx, dy, dz] of DIRS) {
    const list = [toIndex(x, y, z)];
    const ends = [];
    for (const s of [1, -1]) {
      let k = 1;
      while (true) {
        const nx = x + dx * s * k, ny = y + dy * s * k, nz = z + dz * s * k;
        if (!inBounds(nx, ny, nz) || cells[toIndex(nx, ny, nz)] !== color) break;
        list.push(toIndex(nx, ny, nz));
        k++;
      }
      const last = k - 1; // 이 방향으로 이어진 개수
      ends.push([x + dx * s * last, y + dy * s * last, z + dz * s * last]);
    }
    if (list.length >= 2) runs.push({ cells: list, from: ends[1], to: ends[0], length: list.length });
  }
  return runs.sort((a, b) => b.length - a.length);
}

export const wins = (run) => run.length >= WIN_LEN;

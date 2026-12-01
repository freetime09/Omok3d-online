// 층 미니맵: 7개 층을 작은 2D 판으로 보여주고, 누르면 그 층으로 이동
import { SIZE, BLACK, EMPTY, toIndex, fromIndex } from './board.js';

// CSS 변수 색을 실제 rgb 문자열로 읽기 (라이트/다크 대응)
function readColors() {
  const probe = document.createElement('span');
  document.body.appendChild(probe);
  const get = (name) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
  const c = { plane: get('--plane'), line: get('--line'), ink: get('--ink'), accent: get('--accent') };
  probe.remove();
  return c;
}

export class Minimap {
  constructor(container, onSelect) {
    this.items = [];
    // 위쪽이 높은 층
    for (let y = SIZE - 1; y >= 0; y--) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini';
      btn.setAttribute('aria-label', `${y + 1}층 보기`);
      const num = document.createElement('span');
      num.className = 'mini-num';
      num.textContent = String(y + 1);
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      btn.append(canvas, num);
      btn.addEventListener('click', () => onSelect(y));
      container.appendChild(btn);
      this.items[y] = { btn, canvas };
    }
    this.last = null;
    // 크기·테마가 바뀌면 다시 그림
    new ResizeObserver(() => this.redraw()).observe(container);
    new MutationObserver(() => this.redraw())
      .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.redraw());
  }

  // board: 판, layer: 현재 층, hover: 미리보기 칸 번호(없으면 -1), hoverColor: 그 돌 색
  render(board, layer, hover = -1, hoverColor = BLACK) {
    this.last = { board, layer, hover, hoverColor };
    this.redraw();
  }

  redraw() {
    if (!this.last) return;
    const { board, layer, hover, hoverColor } = this.last;
    const col = readColors();
    const lastMove = board.history.at(-1);
    const win = new Set(board.winLine ?? []);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.items.forEach(({ btn, canvas }, y) => {
      btn.setAttribute('aria-pressed', String(y === layer));
      const size = canvas.clientWidth;
      if (!size) return;
      canvas.width = canvas.height = Math.round(size * dpr);
      const g = canvas.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);

      const pad = size * 0.09, step = (size - pad * 2) / (SIZE - 1), r = step * 0.42;
      const at = (i) => pad + i * step;

      g.clearRect(0, 0, size, size);
      // 격자 (바둑판처럼 교차점에 돌)
      g.strokeStyle = col.line;
      g.globalAlpha = 0.5;
      g.lineWidth = 1;
      g.beginPath();
      for (let i = 0; i < SIZE; i++) {
        g.moveTo(at(0), at(i)); g.lineTo(at(SIZE - 1), at(i));
        g.moveTo(at(i), at(0)); g.lineTo(at(i), at(SIZE - 1));
      }
      g.stroke();
      g.globalAlpha = 1;

      const stone = (x, z, color, alpha = 1) => {
        g.globalAlpha = alpha;
        g.beginPath();
        g.arc(at(x), at(z), r, 0, Math.PI * 2);
        g.fillStyle = color === BLACK ? '#151515' : '#f6f3ec';
        g.fill();
        g.lineWidth = 1;
        g.strokeStyle = color === BLACK ? '#000' : '#9a8f7c';
        g.stroke();
        g.globalAlpha = 1;
      };

      for (let z = 0; z < SIZE; z++) {
        for (let x = 0; x < SIZE; x++) {
          const i = toIndex(x, y, z);
          const c = board.cells[i];
          if (c === EMPTY) continue;
          stone(x, z, c);
          if (i === lastMove || win.has(i)) { // 마지막 수 / 승리 돌 표시
            g.beginPath();
            g.arc(at(x), at(z), r + 1.5, 0, Math.PI * 2);
            g.strokeStyle = col.accent;
            g.lineWidth = 1.5;
            g.stroke();
          }
        }
      }
      if (hover >= 0) {
        const [hx, hy, hz] = fromIndex(hover);
        if (hy === y) stone(hx, hz, hoverColor, 0.45);
      }
    });
  }
}

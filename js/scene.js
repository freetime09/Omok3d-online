// Three.js 화면 담당: 큐브 그리기, 회전, 클릭한 칸 찾기, 애니메이션, 연결선 미리보기
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SIZE, BLACK, fromIndex } from './board.js';

const HALF = (SIZE - 1) / 2;
const R = 0.34; // 돌 반지름
const pos = (x, y, z) => new THREE.Vector3(x - HALF, y - HALF, z - HALF);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

// CSS 변수 색을 실제 rgb 값으로 읽어오기 (라이트/다크 모두 대응)
function cssColor(name) {
  const probe = document.createElement('span');
  probe.style.color = `var(${name})`;
  document.body.appendChild(probe);
  const c = getComputedStyle(probe).color;
  probe.remove();
  return new THREE.Color(c);
}

export class GameView {
  constructor(container, { onPick, onHover }) {
    this.container = container;
    this.onPick = onPick;
    this.onHover = onHover;
    this.layer = Math.floor(SIZE / 2);
    this.showAll = false;
    this.stones = new Map();     // 칸 번호 -> Mesh
    this.highlight = new Set();  // 미리보기 중 진하게 보여줄 칸
    this.tweens = [];            // 진행 중인 애니메이션

    // 렌더러: 배경은 투명하게 두고 페이지 배경색을 그대로 보여줌
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    this.camera.position.set(10, 9, 13);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = 9;
    this.controls.maxDistance = 30;

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x886644, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(5, 12, 8);
    this.scene.add(sun);

    this.buildMaterials();
    this.buildBoard();

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.bindPointer();

    // 창 크기 변경 대응
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();

    // 다크/라이트 전환 시 색 다시 읽기
    new MutationObserver(() => this.applyTheme())
      .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.applyTheme());

    // Unity의 Update()와 비슷한 매 프레임 루프
    this.renderer.setAnimationLoop((t) => {
      this.updateTweens(t);
      this.updateGlow(t);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    });
  }

  buildMaterials() {
    const stone = (color, opacity, extra = {}) => new THREE.MeshStandardMaterial({
      color, roughness: 0.35, metalness: 0.05,
      transparent: opacity < 1, opacity, depthWrite: opacity === 1, ...extra,
    });
    const glow = { emissive: 0xc8322a, emissiveIntensity: 0.5 };
    this.mat = {
      black: stone(0x151515, 1), white: stone(0xf6f3ec, 1),
      // 흐린 돌: 흑돌은 다크 모드에서도 보이게 살짝 밝은 회색
      blackFaint: stone(0x3a3a3a, 0.28), whiteFaint: stone(0xf6f3ec, 0.3),
      ghostBlack: stone(0x151515, 0.45), ghostWhite: stone(0xf6f3ec, 0.6),
      winBlack: stone(0x151515, 1, glow), winWhite: stone(0xf6f3ec, 1, glow),
      accent: new THREE.MeshBasicMaterial({ color: 0xc8322a }),
      previewLine: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85, depthTest: false }),
      previewWin: new THREE.MeshBasicMaterial({ color: 0xc8322a, depthTest: false }),
    };
    this.stoneGeo = new THREE.SphereGeometry(R, 28, 18);
    this.ringGeo = new THREE.TorusGeometry(R + 0.08, 0.035, 8, 40);
    this.barGeo = new THREE.CylinderGeometry(0.05, 0.05, 1, 8); // 길이 1짜리 막대, scale.y로 늘림
  }

  buildBoard() {
    // 전체 큐브 외곽선
    const box = new THREE.BoxGeometry(SIZE - 1, SIZE - 1, SIZE - 1);
    this.outline = new THREE.LineSegments(new THREE.EdgesGeometry(box),
      new THREE.LineBasicMaterial({ transparent: true, opacity: 0.45 }));
    this.scene.add(this.outline);

    // 현재 층: 나무판 + 격자선. 그룹째로 y만 옮겨서 층을 바꾼다
    this.layerGroup = new THREE.Group();
    const pts = [];
    for (let i = 0; i < SIZE; i++) {
      const t = i - HALF;
      pts.push(-HALF, 0, t, HALF, 0, t, t, 0, -HALF, t, 0, HALF);
    }
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.grid = new THREE.LineSegments(gridGeo, new THREE.LineBasicMaterial());
    this.layerGroup.add(this.grid);

    // 클릭 판정용 판. 조금 투명하게 해서 아래층 돌이 비쳐 보이게
    this.plane = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false }));
    this.plane.rotation.x = -Math.PI / 2;
    this.plane.renderOrder = -1;
    this.layerGroup.add(this.plane);
    this.scene.add(this.layerGroup);

    // 마우스를 올린(폰은 한 번 누른) 칸에 보이는 반투명 돌
    this.ghost = new THREE.Mesh(this.stoneGeo, this.mat.ghostBlack);
    this.ghost.visible = false;
    this.scene.add(this.ghost);

    this.markers = new THREE.Group(); // 마지막 수 고리
    this.preview = new THREE.Group(); // 연결선 미리보기
    this.preview.renderOrder = 10;
    this.scene.add(this.markers, this.preview);

    this.applyTheme();
    this.setLayer(this.layer);
  }

  applyTheme() {
    const line = cssColor('--line');
    this.grid.material.color.copy(line);
    this.outline.material.color.copy(line);
    this.plane.material.color.copy(cssColor('--plane'));
    this.mat.previewLine.color.copy(cssColor('--ink'));
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // 세로로 긴 화면(휴대폰)에서는 큐브가 잘리지 않게 카메라를 뒤로 뺌
    this.camera.position.setLength(17 * Math.max(1, 1.25 / this.camera.aspect));
  }

  setLayer(y) {
    this.layer = Math.max(0, Math.min(SIZE - 1, y));
    this.layerGroup.position.y = this.layer - HALF;
    this.ghost.visible = false;
    this.refreshLook();
  }

  setShowAll(on) { this.showAll = on; this.refreshLook(); }

  // 보드 상태를 화면에 맞춘다 (없는 돌 추가, 사라지거나 색이 바뀐 돌 제거)
  sync(board) {
    this.board = board;
    for (const [i, mesh] of this.stones) {
      if (board.cells[i] !== mesh.userData.color) { this.scene.remove(mesh); this.stones.delete(i); }
    }
    const added = [];
    board.cells.forEach((color, i) => {
      if (color === 0 || this.stones.has(i)) return;
      const mesh = new THREE.Mesh(this.stoneGeo, this.mat.black);
      mesh.position.copy(pos(...fromIndex(i)));
      mesh.userData = { color, y: fromIndex(i)[1] };
      this.scene.add(mesh);
      this.stones.set(i, mesh);
      added.push(mesh);
    });
    // 한 수씩 둘 때만 "톡" 떨어지는 애니메이션 (방 입장 때 판 전체가 튀지 않게)
    if (added.length === 1) this.dropIn(added[0]);
    this.refreshLook();
  }

  // 위에서 살짝 떨어지며 커지는 애니메이션
  dropIn(mesh) {
    if (reduceMotion.matches) return;
    const endY = mesh.position.y;
    this.tweens.push({
      start: performance.now(), dur: 220,
      step: (k) => {
        const e = 1 - (1 - k) ** 3; // ease-out
        mesh.position.y = endY + (1 - e) * 0.8;
        mesh.scale.setScalar(0.6 + 0.4 * e);
      },
    });
  }

  updateTweens(now) {
    this.tweens = this.tweens.filter((tw) => {
      const k = Math.min(1, (now - tw.start) / tw.dur);
      tw.step(k);
      return k < 1;
    });
  }

  // 승리한 돌이 은은하게 빛나도록
  updateGlow(t) {
    const v = reduceMotion.matches ? 0.5 : 0.35 + 0.3 * Math.sin(t / 260);
    this.mat.winBlack.emissiveIntensity = v;
    this.mat.winWhite.emissiveIntensity = v;
  }

  // 현재 층 돌은 진하게, 다른 층은 흐리게. 끝난 판, 미리보기 줄의 돌은 진하게
  refreshLook() {
    const over = this.board?.over;
    const win = new Set(this.board?.winLine ?? []);
    for (const [i, mesh] of this.stones) {
      const { color, y } = mesh.userData;
      const black = color === BLACK;
      if (win.has(i)) { mesh.material = black ? this.mat.winBlack : this.mat.winWhite; continue; }
      const strong = this.showAll || over || y === this.layer || this.highlight.has(i);
      mesh.material = black
        ? (strong ? this.mat.black : this.mat.blackFaint)
        : (strong ? this.mat.white : this.mat.whiteFaint);
    }
    this.markers.clear();
    if (!this.board || this.board.winLine) return;
    for (const i of this.board.history.slice(-1)) {
      for (const rx of [Math.PI / 2, 0]) { // 가로·세로 고리 두 개라 어느 각도에서도 보임
        const ring = new THREE.Mesh(this.ringGeo, this.mat.accent);
        ring.position.copy(pos(...fromIndex(i)));
        ring.rotation.x = rx;
        this.markers.add(ring);
      }
    }
  }

  showGhost(x, z, color) {
    if (x === null || x === undefined) { this.ghost.visible = false; return; }
    this.ghost.material = color === BLACK ? this.mat.ghostBlack : this.mat.ghostWhite;
    this.ghost.position.copy(pos(x, this.layer, z));
    this.ghost.visible = true;
  }

  // 연결선 미리보기: runs = lines.js의 runsThrough 결과
  showPreview(runs) {
    this.preview.clear();
    this.highlight = new Set();
    const up = new THREE.Vector3(0, 1, 0);
    for (const run of runs) {
      run.cells.forEach((i) => this.highlight.add(i));
      const a = pos(...run.from), b = pos(...run.to);
      const dir = b.clone().sub(a);
      const bar = new THREE.Mesh(this.barGeo, run.length >= 5 ? this.mat.previewWin : this.mat.previewLine);
      bar.position.copy(a).add(b).multiplyScalar(0.5);
      bar.quaternion.setFromUnitVectors(up, dir.clone().normalize());
      bar.scale.set(run.length >= 5 ? 1.6 : 1, dir.length() + R * 2, run.length >= 5 ? 1.6 : 1);
      bar.renderOrder = 10;
      this.preview.add(bar);
    }
    this.refreshLook();
  }

  clearPreview() {
    if (!this.preview.children.length && !this.highlight.size) return;
    this.showPreview([]);
  }

  // 마우스 위치 -> 현재 층의 (x, z) 칸
  cellAt(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObject(this.plane)[0];
    if (!hit) return null;
    const x = Math.round(hit.point.x + HALF), z = Math.round(hit.point.z + HALF);
    if (x < 0 || z < 0 || x >= SIZE || z >= SIZE) return null;
    return [x, z];
  }

  bindPointer() {
    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
    el.addEventListener('pointerup', (e) => {
      // 드래그(회전)한 거면 착수하지 않음
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) { down = null; return; }
      down = null;
      const cell = this.cellAt(e);
      // pointerType: 'mouse' | 'touch' | 'pen' -> 폰은 두 번 눌러 착수에 사용
      if (cell) this.onPick(cell[0], this.layer, cell[1], e.pointerType);
    });
    el.addEventListener('pointermove', (e) => {
      if (e.buttons || e.pointerType !== 'mouse') return;
      const cell = this.cellAt(e);
      this.onHover(cell ? cell[0] : null, this.layer, cell ? cell[1] : null);
    });
    el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.onHover(null); });
  }
}

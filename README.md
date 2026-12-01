# 3D 오목 (Supabase 온라인 버전)

7×7×7 입체 오목. 모드: 한 화면 2인 / AI 대전 / 온라인(방 만들기 → 입장).
서버 없이 **Supabase**(DB + Realtime)와 **GitHub Pages**(정적 호스팅)만으로 돌아가요.

## 설정 순서

### 1. Supabase: 익명 로그인 켜기
대시보드 → **Authentication → Sign In / Providers** → **Anonymous sign-ins** 켜기.
(악용 방지를 위해 같은 화면의 CAPTCHA 설정도 켜는 걸 권장해요.)

### 2. Supabase: SQL 실행
대시보드 → **SQL Editor** → `supabase/schema.sql` 내용을 전부 붙여넣고 **Run**.
- `rooms` 테이블, 게임 함수(`omok_*`), Realtime 권한 정책이 만들어져요.
- 다시 실행해도 되지만, 그때 열려 있던 방은 지워져요.

### 3. 내 PC에서 확인 (선택)
ES 모듈이라 파일을 더블클릭하면 안 되고, 간단한 서버로 열어야 해요.
```bash
python -m http.server 8000
```
http://localhost:8000 을 브라우저 창 두 개로 열어서 온라인 모드를 시험해요.

### 4. GitHub Pages에 올리기
1. 이 폴더 전체를 GitHub 저장소에 올려요 (`index.html`이 저장소 맨 위에 있게).
2. 저장소 → **Settings → Pages** → Source: **Deploy from a branch**, Branch: `main`, 폴더: `/ (root)` → Save.
3. 1~2분 뒤 `https://<아이디>.github.io/<저장소이름>/` 주소가 생겨요. 이 주소를 친구에게 보내면 돼요.

## 폴더 구조
```
index.html, css/style.css
js/config.js    Supabase 주소와 publishable 키
js/online.js    온라인 모드 (익명 로그인, rpc 호출, Realtime 채널, presence)
js/lobby.js     로비 화면
js/board.js     게임 규칙 (화면용. 실제 판정은 DB 함수가 함)
js/scene.js     Three.js 화면 / js/minimap.js 층 지도 / js/lines.js 연결선 미리보기
js/ai.js, js/sound.js, js/ui.js, js/main.js
supabase/schema.sql   DB 테이블, 함수, 권한
```

## 동작 방식
- 브라우저는 `rooms` 테이블을 **읽기만** 할 수 있어요. 방 만들기, 입장, 착수, 무르기, 재대결은 모두 DB 함수(`supabase.rpc`)를 거치고, 함수가 차례, 빈칸, 승리를 검증해요.
- 방이 바뀌면 DB가 `omok:room:<코드>` private 채널로 새 상태를 보내요. 브라우저는 이 채널에 가짜 상태를 보낼 수 없어요 (접속표시 presence만 보낼 수 있음).
- 흑백은 게임이 시작될 때마다 랜덤으로 정해요. 2명이 찬 뒤 들어온 사람은 관전해요.
- 상대 접속표시가 사라지면 남은 사람의 브라우저가 `omok_opponent_left`를 불러서 즉시 승리 처리해요.
  ⚠ 이 부분만은 브라우저의 판단을 믿는 방식이에요 (조작하면 상대를 내보낼 수 있음).
- 60초 넘게 신호가 없는 방은 다음에 누가 방 목록을 볼 때 자동으로 지워져요.

## 키 관련 주의
`js/config.js`의 `sb_publishable_...` 키는 공개돼도 되는 키예요.
**secret 키나 service_role 키는 절대 코드나 GitHub에 넣지 마세요.**

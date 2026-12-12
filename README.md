# 송년회 점수판

스코어보드, 폰으로 겨루는 게임, 입장 편지와 추첨, 의리 테스트를 한 서버로 돌립니다.
서버는 Python 3 표준 라이브러리만으로 돌아가고, AI 추첨을 쓸 때만 `anthropic` 패키지가 필요합니다.

## 주소
| 화면 | 주소 | 누가 |
|---|---|---|
| 진행자(빔프로젝터) | `/` | 진행자 (비밀번호) |
| 입장 · 편지 쓰기 | `/hello` | 참석자. 입구 QR |
| 게임 참가 | `/play` | 참석자 |
| 입구 QR 인쇄 | `/print` | 진행자 |

## 로컬에서 실행 (같은 와이파이)
```
python3 server.py
```
- 진행자: http://localhost:8000
- 참가자: 터미널에 표시되는 `http://<노트북IP>:8000/play`
- 회사 와이파이가 기기 간 접속을 막으면 노트북과 폰을 모두 한 사람의 폰 핫스팟에 연결하세요.

## 웹에 배포 (Railway)
주소가 고정되어야 입구 QR을 미리 인쇄할 수 있어서, 계속 켜져 있는 서버 + 저장 공간이 있는 Railway를 씁니다.
(Vercel 같은 서버리스는 게임 상태를 메모리에 들고 있을 수 없어서 맞지 않습니다.)

1. 이 저장소를 GitHub에 올립니다.
2. [railway.com](https://railway.com)에서 **New Project → Deploy from GitHub repo**로 저장소를 고릅니다.
3. 서비스 **Settings**
   - **Region**: 가까운 아시아 리전 (예: Singapore)
   - **Networking → Generate Domain**: `xxx.up.railway.app` 주소가 생깁니다. 이 주소가 QR에 들어갑니다.
4. 서비스에서 **Volume 추가**, Mount path는 `/data`. 점수·편지·사진이 재배포해도 남습니다.
5. **Variables**
   | 이름 | 값 |
   |---|---|
   | `DATA_DIR` | `/data` |
   | `HOST_PASSWORD` | 진행자 비밀번호 (꼭 설정. 없으면 아무나 점수를 바꿀 수 있어요) |
   | `PUBLIC_URL` | `https://xxx.up.railway.app` (생략하면 Railway 도메인을 자동으로 씀) |
   | `ANTHROPIC_API_KEY` | AI 추첨을 쓸 때만. [Claude Console](https://platform.claude.com)에서 발급 |
6. 배포가 끝나면 `https://xxx.up.railway.app/print`에서 입구 QR을 인쇄합니다.

`PORT`는 Railway가 알아서 넣어 줍니다. 70명 정도가 동시에 게임해도 문제없도록 상태 응답을 캐시해 두었습니다.

## 행사 전 준비 (진행자 화면 → 설정)
- **한지회 회원 명단**: 한 줄에 한 명. "아는 만큼 쓰기"와 초성 퀴즈의 정답.
- **오늘 참석자 명단**: 미리 아는 사람. 입장 QR 체크인과 합쳐서 "참석자 이름 쓰기" 정답이 됩니다.
- **이구동성 질문**, **OX 문제**(`문제 | O` 형식), **사진 속 누구게** 사진.

## 편지와 추첨
- 입구 QR(`/hello`)로 이름을 쓰고 편지를 남깁니다. 같은 폰에서 다시 열면 고칠 수 있어요.
- **익명 편지는 추첨에서 빠집니다.** 같은 이름은 한 번만 들어가고, 이미 당첨된 사람은 기본으로 빠집니다.
- 추첨 방법: 랜덤 / AI 심사(Claude가 기준에 맞는 편지를 고름, 편지 본문만 전송) / 직접 선발.
- 편지함 → CSV 내보내기로 백업할 수 있어요.
- AI 추첨 인증: 로컬에서는 `ant auth login` 또는 `ANTHROPIC_API_KEY`, 배포 서버에서는 `ANTHROPIC_API_KEY`.

## 데이터
- 실행 중 데이터는 `DATA_DIR`(기본: 이 폴더)에 저장됩니다: `state.json`(점수·명단), `party.db`(체크인·편지·추첨 기록), `photos/`.
- 전체 초기화를 눌러도 명단·문제·편지는 남습니다.

## 문제 데이터 수정
- `data/words.json`: 단어 기억 게임용 단어(2~4글자).
- `data/phrases.json`: 영타 맞추기 문장. 한글만 적어두면 영타는 자동으로 만들어집니다.
- `data/passages.json`: 장문 입력 게임용 글.

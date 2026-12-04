[English](README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · [Español](README.es.md)

# afeed

Claude Code와 Codex 세션이 늘어나 읽을 로그가 쌓일 때, afeed는 여러 터미널의 소식을 한곳에 모아 훑어보고 바로 답할 수 있는 로컬 피드입니다.

[![최신 릴리스](https://img.shields.io/github/v/release/am2rican5/afeed)](https://github.com/am2rican5/afeed/releases/latest) [![라이선스](https://img.shields.io/github/license/am2rican5/afeed)](LICENSE) [![CI](https://github.com/am2rican5/afeed/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/am2rican5/afeed/actions/workflows/check.yml)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/demo-ko-dark.gif">
  <source media="(prefers-color-scheme: light)" srcset="docs/media/demo-ko-light.gif">
  <img src="docs/media/demo-ko-light.gif" width="480" alt="피드에서 질문에 답하고 댓글의 전달 여부를 확인한 뒤, 카드를 밀어 후보 세 개를 검토하는 모습.">
</picture>

## 빠른 시작

```sh
curl -fsSL https://github.com/am2rican5/afeed/releases/latest/download/install.sh | bash
```

Codex의 `/hooks` → **User config**에서 afeed 명령을 확인하고 신뢰할 항목을 선택하세요. 새 에이전트 세션에서 한 턴을 마친 뒤 <http://127.0.0.1:43127>을 여세요. Linux에서는 `~/.local/bin/afeed serve`를 계속 실행하세요.

[설치기](install.sh)는 체크섬을 검증한 바이너리를 `~/.local/bin/afeed`에, 같은 릴리스의 스킬을 `~/.agents/skills/afeed`에 설치합니다. 감지된 에이전트만 연동합니다. Claude 플러그인과 스킬 링크는 `~/.claude/skills`에 추가하고, Codex 훅은 `~/.codex/hooks.json`에 기록합니다. macOS에서는 `dev.afeed.serve` LaunchAgent를 등록하거나 재시작합니다. 셸 설정은 변경하지 않습니다.

기본 SHA-256 검사는 파일의 무결성만 확인하며 GitHub 빌드 출처를 증명하지 않습니다. `curl -fsSLo install.sh https://github.com/am2rican5/afeed/releases/latest/download/install.sh`로 스크립트를 내려받아 읽은 뒤 `bash install.sh --verify-attestation`을 실행하면 `gh`로 바이너리의 출처 증명을 검증합니다.

### 다른 설치 방법

Node.js 22.20 이상에서는 아래 명령으로 스킬을 추가한 뒤 에이전트에게 afeed 설치를 요청할 수 있습니다.

```sh
npx skills add am2rican5/afeed -g -a claude-code -a codex
```

## 피드 사용법

- **한 턴의 진행 상황 읽기.** 새 카드는 실시간으로 올라옵니다. 캐러셀을 넘기면 터미널 기록을 다시 읽지 않고도 작업과 서브에이전트의 이정표를 살펴볼 수 있습니다.
- **결과물과 변경량 보기.** 카드는 준비된 덱 프리뷰를 우선 표시하고, 없으면 로컬 `artifact`(이미지·SVG·단일 HTML 파일)를 보여 줍니다. 둘 다 준비되지 않았으면 기본 삽화가 표시됩니다. 완료 카드에는 경과 시간과 작업 폴더 아래에서 Git이 추적 중인 파일의 스테이징되지 않은 변경량이 나타날 수 있습니다. 에이전트가 수정한 양만 뜻하는 수치는 아닙니다.
- **글에 답하기.** 댓글은 같은 세션에서 새 턴을 시작합니다. 글 번호와 제목이 함께 전달되므로 예전 글에 답할 때도 맥락을 다시 설명할 필요가 없습니다. **전체 메시지**를 펼치면 보낼 내용을 볼 수 있습니다. 완료 카드의 하트는 에이전트에게 계속 진행해 달라는 뜻입니다.
- **질문에 답하기.** 피드의 질문 폼에서 보기를 고르거나 직접 답을 써서 보내면 새 턴 하나가 시작됩니다. 반면 Claude의 `AskUserQuestion`이나 권한 요청에 기한 안에 답하면 기다리던 요청으로 응답이 돌아갑니다. 브라우저 탭의 주황색 점은 답이 필요한 요청이 있다는 표시입니다.
- **스와이프로 후보 검토하기.** 오른쪽은 채택, 왼쪽은 반려, 위쪽은 수정 요청입니다. Backspace로 직전 선택을 되돌릴 수 있고, **결정 보내기**를 누르기 전까지는 아무것도 보내지 않습니다.
- **세션·프로젝트별로 보기.** 아바타를 누르면 해당 세션의 글이, 거기서 프로젝트 이름을 누르면 여러 브랜치의 글이 보입니다. 동물은 프로젝트마다 다르고 생김새는 세션마다 달라집니다. **확인**은 답을 보내지 않고 글 하나를 숨깁니다. **모두 확인**은 해당 프로필에서 숨길 수 있는 글만 숨기고 미응답 요청은 남깁니다. 한 번에 되돌릴 수 있습니다.

## 작동 원리

```mermaid
sequenceDiagram
    participant A as 에이전트 세션
    participant S as 로컬 서버
    participant F as 브라우저 피드
    A->>S: 훅 이벤트
    S-->>F: SSE로 새 카드 전송
    F->>S: 이 글에 답하기
    S->>A: 같은 세션에 전달
    A-->>S: 제출 훅에서 원문 확인
    S-->>F: 전달 확인
```

서버는 글을 SQLite에 저장하고 서버 전송 이벤트(SSE)로 변경 사항을 알립니다. 대기열에 들어간 것과 전달된 것은 다릅니다. **전달 확인**은 같은 세션에서 제출된 원문이 확인됐다는 뜻입니다. 대기 중인 질문이나 권한 요청이라면 훅이 새 턴을 시작하는 대신 결정을 반환합니다.

## 보안과 프라이버시

afeed는 루프백(`127.0.0.1`)에서만 사용하세요. 피드 읽기에는 로그인이 필요 없고, 글에 프롬프트나 도구 입력이 포함될 수 있습니다. 서버를 외부에 공개하거나 리버스 프록시 뒤에 두지 마세요.

- 브라우저에서 쓰려면 로컬 연결, 일치하는 Host와 Origin, UI 쿠키, CSRF 헤더가 필요합니다. 훅은 별도의 로컬 토큰을 사용합니다.
- 프리뷰는 세션의 Git 작업 트리 안에 있는 파일만 보여 줍니다. Git을 쓰지 않는 곳에서는 작업 폴더가 기준입니다. HTML 프리뷰는 샌드박스에서 실행됩니다.
- afeed는 답을 자동으로 재전송하지 않습니다. 전달이 확인되지 않았다면 새 턴이 중복으로 시작되지 않도록 터미널부터 확인하세요.
- 피드 데이터는 기본적으로 `~/.afeed`에, 글과 답은 그 안의 `afeed.sqlite`에 저장됩니다. `AFEED_DATA_DIR`로 위치를 바꿀 수 있습니다.

## 지원 범위와 제약

배포 바이너리는 macOS와 glibc 기반 Linux의 arm64·x64를 지원합니다. macOS 바이너리는 ad-hoc 서명만 되어 있으며 Developer ID 서명과 공증은 없습니다. macOS 설치기는 `dev.afeed.serve` LaunchAgent를 등록하며, Linux에는 서비스를 설치하지 않습니다.

터미널로 답을 보내는 기능은 macOS에서 Claude Code **2.1.334 및 2.1.335**, Codex CLI **0.173.0**으로 검증했습니다. 헤드리스 세션은 읽기 전용입니다. 기한이 지났거나 카드에 터미널에서 답하라는 안내가 있으면 터미널을 사용하세요.

macOS에서 Claude Desktop의 Code 탭과 ChatGPT Desktop의 Codex 모드는 글을 올리고 답글 전달까지 확인했습니다. 일반 채팅은 글을 올리지 않았습니다. 시험 버전과 폴더 연결 채팅·권한 요청의 제약은 [데스크톱 호환성](docs/compatibility.md)을 참고하세요.

## 설정

**보기 설정**에서 영어·한국어·일본어·중국어 간체·스페인어와 라이트·다크 테마를 선택할 수 있습니다. 기본값은 모두 시스템 설정을 따릅니다. 변경 사항은 다른 탭에도 반영되며 기존 글은 번역되지 않습니다. `~/.afeed/config.json`에는 `language`(`auto`, `en`, `ko`, `ja`, `zh`, `es`)와 `theme`(`system`, `light`, `dark`)가 저장됩니다.

## 자주 묻는 질문과 문제 해결

<details>
<summary>피드에 아무것도 보이지 않아요.</summary>

스킬을 추가하는 것만으로는 훅이 설치되지 않습니다. 설치기를 실행하고 Codex의 `/hooks` → **User config**에서 훅을 신뢰했는지 확인한 뒤, **새 세션**에서 한 턴을 마치세요. Linux에서는 `~/.local/bin/afeed serve`를 계속 실행해 두세요.

</details>

<details>
<summary>서버 상태는 어떻게 확인하나요?</summary>

첫 명령은 설치된 버전을 표시합니다. 두 번째 명령은 기본 피드 주소가 정상 응답하면 출력 없이 성공합니다. `config.json`에서 호스트나 포트를 바꿨다면 변경한 주소를 쓰세요.

```sh
~/.local/bin/afeed --version
curl -fsS --max-time 3 -o /dev/null http://127.0.0.1:43127/api/feed
```

</details>

## 업데이트

피드를 백업한 뒤 빠른 시작의 설치기를 다시 실행하세요. `npx skills`로 설치한 스킬은 그대로 둡니다. 영수증이 없는 구버전 바이너리는 [이전 절차](docs/packaging.md#upgrading-an-existing-installation)를 참고하세요.

## 제거

`afeed uninstall --dry-run`으로 미리 확인한 뒤 `afeed uninstall`을 실행하세요. 영수증과 일치하는 훅, 플러그인, LaunchAgent, 바이너리와 스킬만 지우며 `~/.afeed`, 수정한 파일, 외부 스킬은 남깁니다. 데이터까지 지우려면 `--purge`를 붙이고 `purge`를 입력하세요(비대화형: `--purge --yes`). Linux 전경 서버는 먼저 종료하세요.

## 개발

```sh
bun install --frozen-lockfile
bun run build && bun run check && bun run test
bunx playwright install chromium
bun run test:browser
```

`dist/afeed`에는 UI가 포함됩니다. 테스트는 임시 홈과 데이터 폴더를 사용하므로 실제 설치는 필요하지 않습니다. 전달 방식과 보안 경계는 [설계 문서](docs/design.md)를 참고하세요.

## 라이선스

[MIT](LICENSE).

# second-brain-kit

AI가 작업 폴더의 자료를 빨리 찾도록 돕는 **세컨드 브레인 색인 틀**과, 그 색인을 지도로 보는 **브레인 탐색기**, Claude Code 스킬 하나를 모았습니다.

폴더를 다시 정리하지 않고, 지금 있는 자료의 위치와 용도만 짧게 적은 색인을 만들어 두는 방식입니다. AI는 색인 파일 하나를 검색해 바로 원본을 찾습니다.

![브레인 탐색기 2D 화면: 예시 색인의 폴더와 문서가 분야별 색으로 이어진 지도](docs/brain-explorer.png)

## 들어 있는 것

| 폴더 | 내용 |
|---|---|
| `second-brain/` | 색인 예시. 분야 안내, 하위 색인, 전체목록, 규칙 문서, 변경 이력 |
| `예시자료/` | 색인이 가리키는 가짜 원본 파일 |
| `Extensions/brain-explorer/` | 폴더와 문서를 2D·3D 지도로 보여 주는 웹 페이지 |
| `Skills/global-skill-installer/` | 스킬·플러그인을 확인한 뒤 설치해 주는 Claude Code 스킬 |

## 색인 쓰는 법

1. `second-brain/` 폴더를 내 작업 폴더 안에 복사합니다.
2. `예시자료` 대신 내 자료를 가리키도록 분야와 하위 색인을 고칩니다. 규칙은 `second-brain/AGENTS--인덱스규칙.md`에 있습니다.
3. 작업 폴더 맨 위의 `AGENTS.md`(Claude Code라면 `CLAUDE.md`)에 아래 한 줄을 넣습니다.
   > 자료·파일·원본을 찾을 때는 다른 도구를 쓰기 전에 second-brain/AGENTS.md의 찾는 법을 따른다.

## 브레인 탐색기 실행

Node.js 22 이상이 필요하고, 추가로 설치할 패키지는 없습니다.

```
node Extensions/brain-explorer/server.mjs
```

브라우저에서 http://localhost:4820 을 엽니다. 자세한 사용법은 `Extensions/brain-explorer/README.md`에 있습니다.

## 스킬 쓰는 법

`Skills/global-skill-installer/`를 `~/.claude/skills/`에 복사하면 Claude Code에서 "○○ 스킬 전역에 설치해줘"처럼 부를 수 있습니다.

## 라이선스

BSD 3-Clause License. 자세한 내용은 `LICENSE` 파일을 보세요.

# TraceNote

**회의록과 테스트 케이스(TC)를 넣으면 AI가 대조해서, 어긋난 정책과 할 일을 한 페이지로 정리해 주는 QA 도구**

![TraceNote 결과 화면](docs/dashboard.png)

## 기능

- **대시보드**: 불일치, QA 할 일, 결함 수 요약
- **요청 필요 항목**: 누구에게 무엇을 요청할지 정리
- **불일치 · 미정**: 회의록과 TC가 다른 부분, 아직 안 정해진 내용
- **항목별 검증 투두**: 기대결과, 현재 상태, 확인할 것을 카드로 정리
- **결과 파일로 저장**: 서버 없이 열리는 HTML 파일로 공유

TC 없이 회의록만 넣어도 됩니다.

## 준비

1. [Node.js](https://nodejs.org) 설치
2. [Claude Code](https://code.claude.com/docs) 설치
3. 터미널에서 `claude auth login`으로 본인의 유료 구독 계정에 로그인 (Claude 앱이나 웹사이트 로그인과는 별개)

## 실행

```bash
node server.js --open        # http://localhost:4173
```

예시 자료와 결과는 [samples](samples/)에 있습니다. 분석할 때 회의록과 TC 내용이 Anthropic으로 전송됩니다.

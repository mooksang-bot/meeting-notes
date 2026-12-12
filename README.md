# 회의 정리

녹음 버튼 하나로 회의를 받아 적고, 30초마다 AI(Gemini 무료 등급)가 목차·요점·결정·할 일로 정리하는 앱.

- `docs/` — 휴대폰 화면 (GitHub Pages)
- `구글시트판/` — 저장·AI 정리 서버 (Google Apps Script, 구글 시트에 저장)
- `tests/server-test.js` — 서버 검사: `node tests/server-test.js`

수정 후 배포: `clasp push --force && clasp redeploy <배포ID>` (주소 유지)
Gemini 키는 Apps Script [프로젝트 설정 > 스크립트 속성]의 `GEMINI_API_KEY`에만 저장한다(코드에 넣지 않음).

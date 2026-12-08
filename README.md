# AI 프로젝트 보고서 (Firebase 버전)

원촌중 '인공지능과 미래사회' 수행평가(영역2 · 인공지능 학습 모델 설계 및 시스템 구현 프로젝트) 보고서 웹 앱입니다.
학생이 문항에 답하면 보고서가 자동으로 완성되고, 스크래치 파일(.sb3)을 올리면 그 안의 코드가 보고서에 블록 그림으로 들어갑니다.

- **Vite (Vanilla JS)** + **Google Firebase** (Authentication · Firestore · Storage) + **Netlify** 배포
- 「06 – 그럴듯한 웹 애플리케이션 만들기」 강의 자료의 순서와 구조를 따릅니다.

## 폴더 구조

```
ai-report-firebase
 ┣ src
 ┃ ┣ firebaseConfig.js   → Firebase 연결 설정 (환경 변수에서 읽음), 관리자 판별
 ┃ ┣ index.js            → 메인 페이지 구글 로그인
 ┃ ┣ main.js             → 학생 보고서 작성 (자동 저장, 파일 제출, 최종 제출)
 ┃ ┣ admin.js            → 교사 모니터링 (반별 목록, 보고서 보기, 다시 작성 허용, 삭제, CSV, 문항·주제 편집)
 ┃ ┣ common.js           → 학생·교사 페이지 공통 기능 (문항 판정, 보고서 그리기)
 ┃ ┣ defaults.js         → 처음 쓸 때의 기본 문항·주제·설정 (구글 스프레드시트와 같은 11문항)
 ┃ ┣ sheetSync.js        → 구글 스프레드시트를 직접 읽어 Firestore와 맞추기 (Google Sheets API)
 ┃ ┣ sb3.js              → 스크래치 파일 속 코드 읽기
 ┃ ┣ table.json, sb-ko.json → 스크래치 블록 한국어 글
 ┃ ┣ assets/             → 스크래치 확장 안내 그림, 이미지 바구니 로고
 ┃ ┗ styles.css          → 모양
 ┣ index.html            → 메인 페이지 (로그인)
 ┣ student.html          → 학생 보고서 작성 페이지
 ┣ teacherMonitor.html   → 교사 모니터링 페이지
 ┣ firestore.rules       → Firestore 보안 규칙
 ┣ storage.rules         → Storage 보안 규칙
 ┣ .env.example          → 환경 변수 견본
 ┗ netlify.toml          → Netlify 빌드 설정
```

## 저장되는 데이터

| 위치 | 내용 |
| --- | --- |
| Firestore `config/main` | 문항·주제·설정 (교사 페이지에서 편집, 없으면 `defaults.js` 기본값) |
| Firestore `config/sheet` | 연동할 스프레드시트 ID, 문항도 시트를 따를지, 앱과 겹치는 학생을 건너뛸지 |
| Firestore `reports/sheet-{이메일}` | 스프레드시트에서 가져온 응답 (`source: 'spreadsheet'`, 스크래치 파일은 드라이브 주소 `files.{문항}.url`) |
| Firestore `reports/{학생 UID}` | 학번, 이름, 반, 이메일, 상태(작성 중/제출 완료), 문항별 답(`answers`), 스크래치 코드(`code`), 파일 정보(`files`), 저장·제출 시각 |
| Storage `submissions/{학생 UID}/…sb3` | 학생이 올린 스크래치 파일 (다시 올리면 이전 파일은 지워짐) |

## 설치 순서

### 1. 프로젝트 준비

```bash
npm install
cp .env.example .env
```

### 2. Firebase 설정 (강의 자료 3단계)

1. Firebase 콘솔에서 프로젝트를 만듭니다.
2. **Firestore**: 데이터베이스 만들기 → Standard, `asia-northeast3 (Seoul)`, 테스트 모드로 시작.
3. **Storage**: 요금제를 **Blaze**로 올린 뒤 시작하기 → `ASIA-NORTHEAST3`, 테스트 모드로 시작.
   (무료 사용량 안에서는 요금이 나오지 않아요. 예산 알림을 꼭 설정해 두세요.)
4. **Authentication**: 시작하기 → Google 사용 설정 → 지원 이메일 지정 → 저장.
5. **앱 추가 → 웹**: 앱 닉네임만 적고 호스팅은 체크하지 않고 등록 → 나오는 `firebaseConfig` 값을 `.env`에 옮겨 적습니다.

### 3. 로컬에서 실행

```bash
npm run dev
```

`http://localhost:5173` 에서 학교 계정으로 한 번 로그인합니다.

### 4. 교사(관리자) 계정 지정 (강의 자료 5단계)

1. Firebase 콘솔 → Authentication → 사용자에서 교사 계정의 **UID**를 복사합니다.
2. `.env`의 `VITE_ADMIN_UIDS`에 쉼표로 이어 적습니다. 예: `VITE_ADMIN_UIDS=abc123,def456`
3. `firestore.rules`와 `storage.rules`의 `isAdmin()` 안 `['교사UID_1', '교사UID_2']`도 같은 UID로 바꿉니다.
4. 다른 선생님(예: t203@wonchon.ms.kr)은 먼저 한 번 로그인해야 사용자 목록에 UID가 생깁니다.

### 5. 보안 규칙 적용

- Firestore → 규칙 탭에 `firestore.rules` 내용을 붙여 넣고 게시합니다.
- Storage → 규칙 탭에 `storage.rules` 내용을 붙여 넣고 게시합니다.
  Storage 규칙은 Firestore의 제출 상태를 확인하므로, 게시할 때 **Firestore 접근 권한을 허용할지** 묻는 창이 뜨면 허용합니다.
- 학교 도메인이 `wonchon.ms.kr`이 아니라면 두 규칙의 `isSchool()`과 `.env`의 `VITE_ALLOWED_DOMAIN`을 함께 바꿉니다.

### 5-1. 스프레드시트 연동 준비 (처음 한 번)

1. [Google Cloud 콘솔](https://console.cloud.google.com/apis/library/sheets.googleapis.com)에서 Firebase 프로젝트를 고른 뒤 **Google Sheets API**를 사용 설정합니다.
2. Google Cloud 콘솔 → API 및 서비스 → **OAuth 동의 화면**의 범위(데이터 액세스)에 `.../auth/spreadsheets.readonly`를 추가합니다.
   사용자 유형이 '외부·테스트 중'이면 교사 계정을 테스트 사용자로 넣어야 해요. 학교 Workspace라면 '내부'로 두면 편해요.
3. 교사 계정이 그 스프레드시트를 볼 수 있어야 해요.

### 6. Netlify 배포 (강의 자료 6단계)

1. GitHub에 올린 뒤 Netlify에서 저장소를 연결합니다. 빌드 설정은 `netlify.toml`에 들어 있어요(`npm run build`, `dist`).
2. Netlify → Site configuration → Environment variables에 `.env`의 값을 **모두** 똑같이 입력합니다.
3. 배포가 끝나면 Firebase → Authentication → 설정 → **승인된 도메인**에 Netlify 주소(예: `ai-report.netlify.app`)를 추가합니다.

## 쓰는 방법

- **학생**: 메인에서 로그인 → [보고서 작성하기] → 단계별로 작성(15~20초마다 자동 저장, 다음 시간에 이어쓰기) → 4단계에서 스크래치 파일 올리기 → [보고서 확인]에서 최종 제출.
- **교사**: 메인에서 [교사 모니터링] →
  - **학생 보고서** 탭: 왼쪽에서 반·상태를 골라 학생을 누르면 가운데에 보고서, 오른쪽에 정보와 관리 버튼(다시 작성 허용, 파일 내려받기, 인쇄, 삭제). 목록은 실시간으로 바뀌고, 보이는 목록을 CSV로 내려받을 수 있어요.
  - **스프레드시트 연동** 탭: 스프레드시트 주소를 한 번 저장해 두면, [시트에서 가져오기](위쪽 버튼도 같음)를 누를 때마다 시트를 직접 읽어 [응답] 탭의 학생 응답을 Firestore에 맞춰요(바뀐 줄만 쓰고, 시트에서 지운 줄은 지움). [문항]·[주제]·[설정] 탭도 따라가게 할 수 있어요. 처음 누를 때 구글 계정 창에서 시트 보기를 허용하면 되고, 약 1시간 뒤에는 다시 물어봐요.
  - **문항·주제 편집** 탭: 기본 설정(제목, 안내 문구, 작성 받기 켜기/끄기, 이미지 바구니 주소), 주제 후보, 문항을 고치고 [저장]. 학생 답이 있는 문항의 ID를 바꾸면 그 답이 보이지 않으니 주의하세요.

## 참고

- 반은 학번 다섯 자리(예: 20315 → 3반)에서 읽어요. 형식이 다르면 '반 미확인'으로 묶여요.
- 스크래치 블록 그림은 처음 필요할 때 불러와요. 그리지 못한 스크립트는 글로 보여요.
- 파일 문항의 확장자를 .sb3 말고 다른 것으로 바꾸면 `storage.rules`의 `file.matches('.*[.]sb3$')`도 함께 바꿔야 해요.

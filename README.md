# 디딱

Android의 **DIGIMON ALYSION** 보유 카드 목록을 ADB로 스캔하고, 카드 번호별 수량을 집계하는 카드풀 도구입니다. Electron과 PC 브라우저에서 사용할 수 있습니다. Electron 45, Svelte 5, Vite 8을 사용합니다.

## 카드 도감과 한국어 게임 이미지

**카드풀 → 전체**에서 카드 631종의 이미지, 색상, 레벨, 수록 상품과 효과를 확인할 수 있습니다. 전체 보유 목록을 끝까지 스캔하고 검토를 마치면 **미보유**에서 수량이 0인 카드를 볼 수 있습니다. 카드 상세의 **이미지 출처**에서 게임판과 실물판을 바꿔 볼 수 있습니다.

카드 상세의 미리보기와 효과 본문은 앱에 포함된 알리시온 게임 문구를 함께 사용합니다. 제목 아래 언어 배지로 한국어, 영어, 일본어, 중국어 간체·번체를 선택할 수 있습니다. 카드풀의 이름과 효과 검색은 현재 표시 언어와 관계없이 다섯 언어를 모두 찾습니다. 한국어 실물판이 확인된 577종은 공식 카드 목록의 이미지로 연결합니다. [디지몬 카드게임 한국 공식 카드 목록](https://digimoncard.co.kr/cardlist)

### 개발용 Android 게임 리소스 추출

알리시온 1.0.0의 Android 설치본에서 완성된 한국어 카드 그림과 게임 내 한국어 효과를 설치 후 내려받은 YooAsset 리소스 캐시에서 확인했습니다. 개발자가 리소스를 추출하려면 Python 3, UnityPy와 ADB가 필요합니다. 아래 추출기는 게임 매니페스트를 읽고 필요한 번들만 기기에서 복사합니다.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install UnityPy==1.25.4
.venv/bin/python scripts/extract-game-art.py
```

Windows에서는 `.venv/bin/python` 대신 `.venv\Scripts\python.exe`를 사용합니다. 기기가 여러 대면 `--serial 기기번호`, 다른 위치에 저장하려면 `--output 새폴더`를 지정합니다. 이미 복사한 캐시에는 `--manifest 매니페스트.bytes --bundles BundleFiles`를 사용합니다. 설치 파일 자체의 구성은 `python3 scripts/inspect-apk-assets.py --adb` 또는 `python3 scripts/inspect-apk-assets.py base.apk`로 따로 확인할 수 있습니다.

이미지는 디딱 사용자 데이터의 `game-card-art` 폴더에 저장됩니다. Electron과 `npm run web`의 로컬 웹은 카드풀과 덱 목록에서 이 폴더에 저장된 이미지를 우선 표시합니다. 개인 이미지가 없으면 일반판을 화면에서 조합해 표시합니다.

카드 상세와 가공 미리보기는 선택한 가공의 일러스트, 프레임, 아이콘을 불러와 이름과 효과를 선택한 언어로 배치합니다. 레벨 띠, 효과창, 시큐리티 마크와 키워드 배지는 화면 크기에 맞춰 그립니다. 글꼴과 도형은 여러 가공에서 공유하고, 위치와 색상은 게임의 가공별 배치를 따릅니다. 재구성 자료가 없는 가공에는 **재구성 이미지 없음**이 표시됩니다.

웹에서 사용하는 소스와 배치 데이터는 `data/game-card-web`에 있습니다. 게임 리소스를 갱신할 때는 다음 명령으로 내보냅니다. PC에 복사해 둔 캐시는 `--manifest 매니페스트.bytes --bundles BundleFiles`로 지정할 수 있습니다.

```sh
.venv/bin/python -m pip install 'fonttools[woff]'
.venv/bin/python scripts/export-game-face-web.py
```

상세보기의 **가공**에서 카드에 제공되는 가공을 선택하고 가공별 보유 수량을 볼 수 있습니다. **보유 수량 배지**를 누르면 스캔 항목의 수량과 가공을 수정할 수 있습니다.

UnityPy가 설치된 환경에서 `python scripts/extract-game-art.py --illustrations`로 고해상도 원화를, `python scripts/extract-game-art.py --card-display`로 카드 수치와 가공 원본을 다시 추출할 수 있습니다. 이후 `node scripts/index-card-printings.mjs`로 가공 인식 자료를 갱신합니다.

`export-game-face-web.py --localizations-only`로 카드 문구와 언어별 글꼴·기호만 갱신할 수 있습니다. 앱은 내보낸 문구를 함께 배포하므로 카드 상세를 읽을 때 휴대폰 연결이 필요 없습니다.

## GitHub Pages에 공개 웹 배포하기

공개 웹에서 **USB 기기 연결 → 알리시온 실행 → 스캔 시작**으로 보유 목록을 직접 스캔할 수 있습니다. PC의 Chrome 또는 Edge에서 GitHub Pages 주소를 열고, USB 디버깅을 켠 Android 휴대폰을 선택하세요. 처음 연결할 때는 휴대폰의 디버깅 승인 창도 확인하세요. 초기 연결은 사용자가 누른 버튼에서 시작합니다. [Chrome WebUSB 안내](https://developer.chrome.com/docs/capabilities/usb)

휴대폰에서 **카드 → 카드 목록**을 열고 보유 카드만 표시한 상태로 스캔을 시작하세요. 브라우저에서 목록을 자동 스크롤해 촬영하고 카드 번호와 수량을 인식합니다. 결과와 원본 PNG는 이 브라우저의 IndexedDB에 저장합니다. 다음에 접속하면 저장된 카드풀을 불러오며, **검토 대기**에서 근거 이미지를 확인할 수 있습니다.

공개 스캔에는 Node 서버와 PC용 ADB 설치가 필요하지 않습니다. USB 기기가 이미 다른 프로그램에 연결됐다는 메시지가 나오면 기존 연결을 해제하세요. 터미널 ADB가 사용 중이라면 해당 작업을 마치고 `adb kill-server`를 실행한 뒤 웹에서 다시 연결할 수 있습니다. WebUSB는 HTTPS와 localhost에서 사용할 수 있습니다. Codex 덱 분석은 **PC 앱 다운로드**에서 받는 Electron 앱에서 제공합니다. [Tango ADB의 USB 연결 안내](https://tangoadb.dev/tango/daemon/usb/)

1. 이 프로젝트를 GitHub 저장소에 올리고 **Settings → Pages → Build and deployment → Source → GitHub Actions**를 선택합니다.
2. 기본 브랜치에 푸시하거나 **Actions → Deploy public web to GitHub Pages**를 실행합니다. 워크플로가 `npm run build:public`으로 만든 `dist-public/`을 게시합니다. 프로젝트 사이트의 하위 경로와 사용자 사이트에서 모두 동작합니다. 배포 주소는 작업의 **github-pages** 환경에서 확인합니다.
3. 설치 파일을 배포할 커밋에 `v0.1.0`과 같은 태그를 푸시하면 **Desktop installers** 워크플로가 macOS(Apple Silicon·Intel), Windows(x64), Linux(x64·ARM64)용 설치 파일을 빌드해 GitHub Releases에 첨부합니다. 워크플로를 수동 실행하면 다운로드 가능한 Actions 아티팩트만 만듭니다.
4. 웹은 최신 공개 릴리스에 실제로 올라온 파일을 조회합니다. 접속 환경에 맞는 파일을 추천하고, 브라우저가 CPU 정보를 제공하지 않거나 다른 PC용 파일이 필요하면 다운로드 메뉴에서 직접 선택할 수 있습니다. 다운로드를 다른 공개 저장소에 두려면 저장소의 Actions 변수 `RELEASE_REPOSITORY`를 `owner/repository` 형식으로 설정하세요.

인증서가 없는 기본 빌드는 macOS에서 임시 서명되고 Windows에서는 서명되지 않아 다운로드 후 운영체제 경고가 나타날 수 있습니다. macOS 공식 배포에 사용할 개발자 인증서와 공증 계정은 Desktop installers 워크플로의 `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` 시크릿으로 설정할 수 있습니다.

GitHub Free의 공개 저장소에서 사용할 수 있습니다. 비공개 저장소는 계정의 Pages 제공 범위와 별개로, 방문자가 받을 설치 파일을 공개 다운로드할 수 있어야 합니다. [GitHub Pages 지원 범위](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) · [Pages 배포 작업](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

### 카드풀 동기화

상단 **동기화 → Google로 로그인**에서 카드풀을 계정에 연결합니다. 처음 연결할 때 이 기기에 기존 카드풀이 있으면 **이 기기 동기화**를 누르세요. 다른 PC나 휴대폰에서 같은 Google 계정으로 로그인하면 카드풀을 불러옵니다. 카드 수량과 스캔·검토 결과가 자동으로 동기화되며, 서로 다른 기기에서 각각 변경한 경우 유지할 카드풀을 선택할 수 있습니다. 원본 캡처와 개인 카드 이미지는 촬영하거나 가져온 기기에 저장됩니다.

**동기화 → JSON 내보내기 / JSON 불러오기**로 로그인 없이 웹과 Electron 사이에서 카드풀을 옮길 수 있습니다. 기존 카드풀이 있으면 파일로 교체하기 전에 확인합니다. 로그인 상태에서 불러온 카드풀은 계정에 동기화됩니다.

#### Firebase 설정

1. Firebase 프로젝트를 만들고 웹 앱을 등록합니다. Authentication의 Google 제공업체를 켜고 승인된 도메인에 `dev-parkjh.github.io` 또는 실제 배포 도메인을 추가합니다. 로컬에서도 로그인하려면 접속에 사용하는 `localhost` 또는 `127.0.0.1`도 등록합니다. [Firebase 웹 앱 설정](https://firebase.google.com/docs/web/setup) · [Google 로그인 설정](https://firebase.google.com/docs/auth/web/google-signin)
2. 같은 프로젝트에 기본 Cloud Firestore 데이터베이스를 만들고 저장소의 접근 규칙을 배포합니다. 로그인한 Google 계정의 UID에 해당하는 문서만 읽고 쓸 수 있습니다. [Firestore 접근 규칙 배포](https://firebase.google.com/docs/rules/manage-deploy)

   ```sh
   npx firebase-tools deploy --project FIREBASE_PROJECT_ID --only firestore:rules,firestore:indexes
   ```

3. Firebase 웹 앱의 공개 구성 객체를 한 줄 JSON으로 GitHub Actions의 저장소 변수 `VITE_FIREBASE_CONFIG`에 등록하고 Pages를 다시 배포합니다. 필요한 키는 `apiKey`, `authDomain`, `projectId`, `appId`입니다. 로컬에서 `npm run dev`를 실행할 때는 프로젝트의 `.env.local`에 아래와 같이 넣고 서버를 다시 시작합니다. Docker Compose에서도 같은 환경 변수를 사용합니다.

   ```dotenv
   VITE_FIREBASE_CONFIG='{"apiKey":"...","authDomain":"PROJECT_ID.firebaseapp.com","projectId":"PROJECT_ID","appId":"..."}'
   ```

Electron은 웹과 같은 Firebase 설정을 사용합니다. 업데이트된 설치 앱에서 **Google로 로그인**을 누르면 기본 브라우저에서 계정을 선택할 수 있습니다.

### 공용 티어덱 서버

티어덱은 로그인 여부와 관계없이 같은 Cloudflare Worker를 사용합니다. 사이트는 GitHub Pages에서 제공하고, Worker에 연결된 SQLite Durable Object 한 곳에 결과와 마지막 성공 시각을 저장합니다. 무료 플랜의 사용량 한도 안에서 운영할 수 있습니다. [Cloudflare Durable Objects 요금](https://developers.cloudflare.com/durable-objects/platform/pricing/)

1. `npm ci --prefix functions`로 서버 의존성을 설치합니다. 로컬에서는 별도 터미널에서 `npm --prefix functions run dev`를 실행하면 개발 화면이 `http://127.0.0.1:8787/api/tier-decks`에 연결됩니다.
2. Cloudflare 계정으로 `npm --prefix functions run deploy`를 실행합니다. Wrangler가 Worker를 배포하고 설정된 Durable Object를 연결합니다.
3. GitHub Actions 저장소 변수 `VITE_TIER_API_URL`에 배포 주소와 경로를 함께 등록합니다. 예를 들어 `https://di-ddak-tier-feed.<계정 서브도메인>.workers.dev/api/tier-decks`입니다. 기존 Pages 워크플로를 다시 실행하면 공개 웹과 그 페이지를 사용하는 PC 앱이 같은 서버를 사용합니다. Docker 빌드와 로컬 개발에도 같은 변수를 지정할 수 있습니다.

접속하면 서버에 저장된 티어 자료를 표시합니다. 저장된 자료가 없으면 앱이 첫 수집을 자동으로 요청합니다. 이후에는 마지막 성공 후 1시간 이상 지났을 때 **티어덱 갱신**을 누르면 다시 수집합니다. 동시에 들어온 요청들은 같은 수집 결과를 받습니다. 수집이 실패하면 서버는 마지막 성공 자료와 시각을 보존하고 5분 뒤부터 재시도를 허용합니다. 첫 수집이 실패하거나 서버에 연결할 수 없을 때에는 앱에 포함된 기본 자료를 볼 수 있습니다.

### 로컬 미리보기와 선택 배포 방식

- **Docker 없이 미리보기**는 `npm ci` 후 `npm run preview:public`을 실행하고 [공개 웹 미리보기](http://127.0.0.1:4174)를 엽니다. 현재 PC용 설치 파일도 시험하려면 먼저 `npm run desktop:package`를 실행하세요. 미리보기 명령이 `release/`의 설치 파일을 연결합니다.
- **별도 정적 호스팅**에는 `npm run build:public` 직후의 `dist-public/`을 올립니다. 사용자 지정 도메인에서 GitHub Releases를 사용하려면 빌드 환경 변수 `VITE_RELEASE_REPOSITORY`를 설정합니다.
- **Docker**는 동일한 공개 웹의 선택 사항입니다. `docker compose up -d --build`로 실행하고 [Docker 웹](http://localhost:8080)을 엽니다. `VITE_RELEASE_REPOSITORY`로 Releases를 연결하거나 `node scripts/stage-downloads.mjs`로 로컬 설치 파일과 목록을 준비할 수 있습니다. Compose는 `downloads/`를 읽기 전용으로 제공합니다.

### 설치형 앱과 이용 조건

Electron 설치 파일에는 공식 Codex CLI를 포함합니다. 개인 PC에서 본인 계정으로 로그인하면 해당 계정의 Codex 사용 한도가 적용됩니다. 현재 방식인 Codex App Server 인증은 기존 로컬 앱에서 계속 사용할 수 있고 상업·호스팅 서비스에는 사용할 수 없습니다. 공개 서비스에서 AI를 제공하려면 사업자 API를 연동하거나 ChatGPT 구독 연동에 대한 파트너 승인을 받아야 합니다. [Codex 인증 지침](https://learn.chatgpt.com/docs/app-server#auth-endpoints) · [ChatGPT 구독 연동 정책](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt#usage-policy-and-terms) · [OpenAI 서비스 계약](https://openai.com/policies/services-agreement/)

Codex CLI에는 Apache-2.0이 적용되며 설치 파일에 해당 버전의 LICENSE와 NOTICE를 포함합니다. 알리시온 카드 아트와 카드 자료의 권리는 별도입니다. 웹은 외부 카드 이미지를 표시하고 설치형 앱의 인식 자료에는 48×68로 축소한 카드 그림이 들어 있으므로 공개 배포 전 해당 이용 범위를 확인하세요. [Codex CLI 라이선스](https://github.com/openai/codex/blob/rust-v0.166.0/LICENSE) · [알리시온 한국어 이용약관 제4조](https://digimon-alysion.com/en/terms-kr/)

## Electron 앱 실행

설치형 앱에서 휴대폰을 스캔하려면 Android Platform-Tools의 `adb`, Tesseract 5와 영어 인식 데이터(`eng`)가 필요합니다. 소스에서 빌드할 때는 Node.js 22.12 이상도 필요합니다. macOS에서 Homebrew를 사용한다면 다음과 같이 설치합니다.

```sh
brew install android-platform-tools tesseract
npm ci
npm run dev
```

`npm run dev`는 로컬 Vite 서버를 시작한 뒤 Electron을 연결합니다. UI를 수정하면 창에 바로 반영되고, 앱을 종료하면 서버도 종료됩니다. 설치 앱과 `npm start`는 인터넷에 연결해 [디딱 GitHub Pages](https://dev-parkjh.github.io/di-ddak/)를 엽니다. 두 모드 모두 스캔과 파일 작업에는 Electron의 데스크톱 기능을 사용합니다. 경로 자동 탐색이 실패하면 `DI_DDAK_ADB`와 `DI_DDAK_TESSERACT` 환경 변수에 각 실행 파일의 절대 경로를 지정할 수 있습니다.

Windows에서는 Android SDK의 `platform-tools`와 Tesseract 실행 폴더를 PATH에 추가하세요. Ubuntu·Debian에서는 `sudo apt install adb tesseract-ocr tesseract-ocr-eng`으로 스캔 도구를 설치할 수 있습니다. [Android Platform-Tools](https://developer.android.com/tools/releases/platform-tools) · [Tesseract 설치 안내](https://tesseract-ocr.github.io/tessdoc/Installation.html)

`npm i` 또는 `npm ci`를 실행하면 개발용 Electron이 자동으로 설치됩니다. `npm run dev`와 `npm start`는 Windows에서 45.4.1을, macOS와 Linux에서 45.5.0을 사용합니다.

## PC 브라우저에서 사용하기

위 Node.js 환경에서 다음 명령으로 디딱의 로컬 웹 서버를 시작합니다.

```sh
npm ci
npm run web
```

브라우저에서 [디딱 로컬 웹](http://127.0.0.1:4173)을 엽니다. 이 컴퓨터에서만 접속할 수 있으며 기본 포트는 4173입니다. 서버 종료는 터미널에서 Ctrl+C를 누릅니다. 포트를 바꾸려면 `DI_DDAK_PORT`를 설정하세요.

- 처음 접속하면 이 PC에 저장된 최근 카드풀을 엽니다. 카드풀과 브라우저에서 수정한 수량은 해당 브라우저의 IndexedDB에 저장됩니다.
- **카드 스캔**에서 USB 디버깅을 허용한 Android 기기를 선택합니다. PC의 Node 서버가 ADB로 캡처하고 Tesseract로 인식합니다. 웹 스캔의 원본은 디딱 사용자 데이터의 `web-scans` 폴더에 저장됩니다. 스캔 중 페이지를 새로고침하면 진행 상태를 다시 표시합니다.
- **카드풀**은 이미지 갤러리로 표시됩니다. 통합검색에서 카드 이름, 번호, 가공, 효과, 특성, 수록 상품과 `DP 11000`, `등장 비용 3`, `보유 2장` 같은 수치를 입력할 수 있습니다. 여러 검색어를 공백으로 구분해 입력하거나 상세 필터와 함께 사용할 수 있습니다. 카드를 선택하면 이미지 출처와 정보를 볼 수 있습니다. 상단 왼쪽의 패널 버튼으로 스캔 요약과 도구를 접거나 펼칠 수 있으며, 마지막 상태를 저장합니다.

## 스캔

1. Android에서 USB 디버깅을 켜고 컴퓨터 연결을 허용합니다. 디딱에서 기기를 선택하고 **앱 실행** 옆의 재생 버튼을 누릅니다.
2. 기기에서 **카드 → 카드 목록**을 엽니다. 보유 카드만 표시하고 검색어와 다른 필터를 초기화합니다.
3. **스캔 시작**을 누릅니다. Android 목록을 위에서 아래로 연속 촬영하고, 겹친 줄에서 수량 배지가 온전히 보이고 반짝임이 적은 카드 영역을 골라 합성합니다. 카드 인식은 촬영 후 합성된 이미지의 줄을 순서대로 처리하며, 필요하면 겹친 원본도 참고합니다. **미확인 카드 상세 화면 열기**를 켰다면 이 작업이 끝난 뒤 남은 항목의 상세 화면만 엽니다.
4. 확인이 필요한 항목이 있으면 왼쪽 **스캔 결과**에 **검토 대기**가 표시됩니다. 이 버튼을 눌러 검토 창을 열고 **저장된 이미지 다시 분석**으로 앞뒤 캡처를 대조할 수 있습니다. 남은 항목은 원래 필터와 정렬 상태에서 **미확인 카드만 상세 확인**을 실행하거나 원본 화면에서 직접 확인합니다. **모든 카드 항목 보기**로 이미 집계된 수량도 수정할 수 있습니다.

앱은 마지막 스캔을 자동으로 엽니다. 사용자 이미지는 로컬에 저장하고 OCR도 로컬에서 수행합니다.

## 덱 추천과 Codex

1. 스캔 후 상단의 **덱 추천**을 열고 색상을 고릅니다. 보유 카드와 대체 가능 수량을 비교해 후보를 정렬합니다.
2. **부족 카드**에서 보유 수량, 부족분, 예상 합성 CP와 보유 중인 대체 후보를 확인합니다. 핵심 카드는 유지하고, 대체 수량은 원본에서 이미 사용 중인 카드와 다른 대체 슬롯을 제외한 여유분에 한정합니다.
3. **전체 덱**에서 구성표를, **획득처**에서 공식 팩과 스타터·엔트리 덱을 확인합니다. 스타터·엔트리 덱의 미션 비용은 CP와 별도로 표시합니다.
4. Electron 앱 상단 **Codex**에서 ChatGPT로 로그인한 뒤 **Codex로 분석**을 누르면, 현재 색상의 후보에서 보유율과 부족한 핵심 카드를 비교해 한국어 추천 이유를 생성합니다. 이 버튼을 누르면 후보 덱 이름, 부족 수량, 예상 CP와 대체 후보가 Codex에 전달됩니다.

- **티어덱 갱신**을 누르면 모든 사용자가 공유하는 서버 자료를 받습니다. 종합 티어 제목 아래에 반영한 출처 수, 티어를 산정한 덱 수, 표시 중인 자료의 기준 시각(한국 시간)이 나옵니다.
- **종합 티어**에서 상위 5종과 전체 덱 계열을 볼 수 있습니다. 덱을 펼치면 출처별 원래 티어, 대회 최고 순위, 마스터 게시 건수를 확인할 수 있습니다. 구성표가 없는 계열도 순위표에 포함합니다. 추천 덱의 **Tier**와 티어 정렬은 이 집계 결과를 사용합니다.
- 가이드 6곳을 대조합니다. Game8 자료나 같은 출시 환경 표를 반복 반영하는 영향을 줄이기 위해 Digimon Lines·Game8·GachaGo는 한 자료군 안에서 평균을 냅니다. Gamerch, Simbozz, StashGG는 각각 한 표입니다. Gamerch와 StashGG가 자동 조회를 차단하면 서버가 마지막으로 읽은 평가와 배포 자료 중 더 최근에 확인한 평가를 사용합니다. 해당 출처의 확인 시각은 **집계 기준과 출처**에서 볼 수 있습니다. [Digimon Lines](https://digimon-lines.com/alysion) · [Game8](https://game8.jp/digimonalysion/727884) · [GachaGo](https://gachago.com/en/guides/digimon-alysion-tier-list) · [Gamerch](https://gamerch.com/digimon-alysion/1036536) · [Simbozz 12월 티어표](https://simbozz.gg/news/digimon-alysion-tier-list-december-2026) · [StashGG](https://stashgg.com/digimon-alysion/tier-list/)
- 대회는 LDCC Shardbreaker #1의 덱별 최고 성적을 사용합니다. 4강까지 1, 8강까지 2로 환산하고 같은 대회를 기준으로 한 가이드와 한 자료군으로 묶습니다. 11월 29일 DigimonCard.io 모의전 결과를 정리한 DigimonAlysion.app에는 반 표를 줍니다. [AlysionCards 대회 결과](https://alysioncards.com/guides/ldcc-1-top8) · [DigimonAlysion.com 대회 기반 티어표](https://digimonalysion.com/tier-list) · [DigimonAlysion.app 모의전](https://digimonalysion.app/tier-list)
- Card Nexus 한국어 덱 목록에서 계열을 식별한 Master 게시물의 고유 덱 URL을 셉니다. 계열이 4개 이상이면 게시 건수 상위 25%·다음 25%·나머지를 각각 1·2·3으로 환산해 반 표로 반영합니다. 이 표본은 랭크 도달 사례를 보여주며 전체 래더 점유율이나 승률을 측정하지 않습니다. [Card Nexus 한국어 덱 목록](https://cardnexus.app/ko/digimon/decks/)
- 종합 티어는 가이드나 대회를 포함한 두 자료군 이상이 있을 때 환산 평균을 반올림합니다. 미등재·조회 실패는 감점하지 않습니다. 덱 상세에서는 Digimon Lines와 Game8의 구성표를 카드 번호별 매수까지 대조합니다.
- 같은 계열의 Card Nexus 마스터 레시피가 확인되면 메인 50장 중 겹치는 매수와 보유 대체 후보의 실제 채용 매수를 표시합니다. 대체 적합도는 색상·종류·레벨 일치 40점, 원본의 효과 역할 일치 비율 40점, 세부 특성 일치 비율 20점을 합한 추정치입니다. 효과나 특성 정보가 비어 있는 항목은 0점입니다.
- 카드 색상·유형과 스타터·엔트리 수록 목록은 [Alysion GG](https://alysion.gg/decks/)를 참고합니다. [반다이 공식 출시 공지](https://digimon-alysion.com/en/news/011.php)에서 앱의 덱 미션과 키 가격을 확인했습니다. 이미지에는 공식 알리시온 아트, 반다이 실물 카드 아트, 일부 Alysion GG 이미지가 표시됩니다.
- 일반판 합성 CP는 [Game8의 게임 내 확인 자료](https://game8.jp/digimonalysion/833673)를 기준으로 계산합니다. 합성 비용을 확인할 수 없는 카드는 별도로 셉니다. 팩 수록 표시는 무작위 팩에서 획득 가능한 카드라는 의미입니다.
- 설치형 앱의 Codex 인증은 공식 CLI와 운영체제 자격 증명 저장소를 사용합니다. 보유량·대체 수량·비용 계산은 로그인 없이 이용할 수 있습니다.

## 카드 데이터와 인식 범위

검토 대기 이미지의 재분석은 카드 프레임 색상과 DCT 특징으로 후보를 찾고, 반사로 밝아진 부분을 제외해 일러스트를 비교합니다. 원본 목록에서 같은 세트의 번호 순서가 확인되면 앞뒤 번호 사이 후보를 먼저 비교합니다. 수량과 이미지 근거가 있어야 집계합니다.

목록 인식용 이미지 자료는 `node scripts/refresh-art-index.mjs`로 갱신합니다. 반다이 공식 카드 이미지와 Alysion GG의 일부 공개 이미지를 비교 자료로 사용합니다.

- [반다이 알리시온 공식 배출 확률](https://digimon-alysion.com/en/gacha-rates-kr/)에서 카드 번호, 한국어 이름, 팩, 레어리티를 가져와 캐시합니다. 2026년 12월 1일 기준 BD-01~BD-04 공식 표에서 중복을 제외한 492종을 확인했습니다.
- 스타터 또는 프로모 카드가 공식 배출표에 없더라도 상세 화면에서 인식한 카드 번호와 수량을 집계합니다.
- 동일 번호로 표시된 가공·패러렐 카드는 번호별로 합산합니다. OCR 결과를 확인해야 하는 항목은 검토를 마친 뒤 집계에 반영됩니다.
- ADB 스캔은 가로형 8열 카드 목록과 카드 상세 화면을 기준으로 합니다. 게임 업데이트로 화면 구성이나 목록 표시 방식이 달라지면 스캔이나 인식이 중단될 수 있습니다. 그때까지 저장된 캡처는 검토하거나 다시 분석할 수 있습니다.

`npm run check`는 Svelte와 TypeScript를 검사하고, `npm run build`는 UI 번들을 생성합니다.

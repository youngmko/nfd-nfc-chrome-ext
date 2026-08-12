# Universal Unicode Filename NFD→NFC Normalizer

Chrome과 Microsoft Edge에서 웹사이트에 파일을 업로드할 때 파일명의 유니코드 표현을 NFC로 정규화하는 Manifest V3 확장 프로그램입니다. macOS에서 만들어진 NFD 한글 파일명이 다른 운영체제나 서버에서 분리된 글자로 보이는 문제를 줄입니다.

Gmail과 Google Chat을 포함한 특정 사이트 전용 구현이 아닙니다. 확장 프로그램이 접근할 수 있는 모든 웹 문서와 하위 프레임에서 공통 업로드 경로를 처리하며, ChatGPT처럼 드롭 또는 File System Access 파일 선택 결과를 직접 소비하는 앱에는 제한된 호환 계층을 적용합니다.

## 동작 범위

- 정적·동적 `<input type="file">`의 `input`/`change` 이벤트
- multiple 파일 입력과, 주입 후 JavaScript `attachShadow()`로 생성된 open/closed Shadow DOM 내부 입력
- 네이티브 form 제출과 `formdata` 이벤트
- 페이지 코드의 `FormData.append()` 및 `FormData.set()`
- same-origin·cross-origin·`about:blank`·`srcdoc`·`blob:`·sandbox iframe
- Gmail·Google Chat·Google Space의 파일 선택, 드롭, 붙여넣기 ingress와 동일한 표준 업로드 API를 사용하는 웹 애플리케이션
- ChatGPT의 파일 드롭 및 File System Access 파일 선택 ingress
- ChatGPT가 업로드 상태·요청 메타데이터를 만들 때 읽는 `File.name`
- ChatGPT 업로드 완료 스트림의 `extra.library_file_name` 메타데이터
- ChatGPT가 파일 내용 해시로 과거 Library 항목을 재사용하는 응답

파일 내용, MIME type, `lastModified`, 파일 순서와 개수는 유지하고 이름에만 `String.prototype.normalize("NFC")`를 적용합니다. 앞뒤 공백을 제거하거나 이름을 중복 제거하지 않습니다.

일반 사이트에서는 기존 trusted `input`/`change` 이벤트를 취소하거나 합성 이벤트로 교체하지 않습니다. Gmail과 Google Chat의 파일 선택에서 브라우저가 `input`→`change`를 보내면 원 `input`은 NFC FileList를 가진 채 계속 진행되고, 원 `change`만 차단한 뒤 합성 change로 한 번 재전달됩니다. change만 보내는 브라우저에서는 합성 `input`/`change`를 한 번씩 전달합니다. 파일 drop/paste는 이름이 실제로 바뀌고 가장 가까운 작성 영역의 input에 NFC FileList를 할당·검증한 경우에만 원 이벤트의 기본 동작을 취소하고 합성 `input`/`change`를 한 번씩 전달합니다. 준비나 검증에 실패하면 원 이벤트를 그대로 진행하는 fail-open 방식입니다.

ChatGPT 파일 드롭은 페이지가 원 File을 저장하기 전 MAIN world의 capture 단계에서 처리합니다. 이름이 바뀌는 File만 원 내용을 참조해 복제하고, 문자열 drag item과 파일 순서·메타데이터를 검증한 새 DataTransfer를 원 drop 이벤트에 노출합니다. 이벤트의 `isTrusted`, identity, target, 전파와 기본 동작은 그대로 유지됩니다. 이미 NFC인 파일, 비파일 드롭, 폴더 또는 준비·검증 실패는 원 이벤트와 DataTransfer를 변경하지 않습니다.

ChatGPT가 Chromium의 `showOpenFilePicker()`로 파일을 선택하면 `<input type="file">` 이벤트가 발생하지 않습니다. 이 호환 계층은 원 `FileSystemFileHandle`과 권한을 유지한 채 `getFile()`이 성공해 반환한 File만 검사합니다. 이름이 바뀔 때만 내용, MIME type과 `lastModified`를 보존한 NFC File을 반환하며, 이미 NFC인 결과, 취소·거부 또는 검사·복제 실패는 기존 성공값이나 오류를 유지합니다.

ChatGPT의 선택·드롭 구현이 별도 realm이나 저장해 둔 네이티브 API로 ingress 계층을 우회하더라도, 페이지가 업로드 칩과 JSON 메타데이터를 만들며 읽는 `File.name`은 NFC로 노출합니다. 이 getter 계층은 `FormData.append/set` 계층 뒤에 설치되므로, multipart의 브라우저 내부 filename slot도 원 NFD를 감지해 NFC File로 교체할 수 있습니다. File 객체와 내용은 바꾸지 않으며 폴더의 상대 경로가 있으면 이름도 원문 그대로 보입니다.

ChatGPT는 업로드 중에는 `File.name`을 표시하지만 완료 후 서버 스트림의 `extra.library_file_name`으로 첨부명을 다시 덮어쓸 수 있습니다. ChatGPT 전용 응답 계층은 reviver 없는 `JSON.parse()` 결과가 이 정확한 own-property 구조를 가질 때만 해당 문자열을 NFC로 바꿉니다. 다른 JSON 값과 필드, 잘못된 JSON의 예외, 사용자 파일 내용은 건드리지 않습니다.

ChatGPT는 파일 크기와 SHA-256이 같은 기존 Library 항목이 있으면 새 파일명을 보내지 않고 과거 서버 파일을 재사용할 수 있습니다. 과거 항목의 `file_name`이 NFD이면 현재 선택한 이름을 NFC로 바꿔도 그 항목의 다운로드 이름이 계속 남습니다. ChatGPT 전용 Library 계층은 정확한 `/backend-api/files/library/reuse` 응답의 검증된 NFD hit만 miss로 바꿔 현재 NFC 이름의 새 업로드가 계속되게 합니다. 이미 NFC인 hit, miss, 불완전한 응답과 다른 endpoint는 그대로 통과합니다.

폴더 업로드는 `webkitRelativePath`를 잃지 않도록 전체 선택을 정규화하지 않고 통과시킵니다.

## 설치

Chrome 119 이상 또는 같은 Chromium 기반의 최신 Microsoft Edge가 필요합니다.

1. 저장소를 clone하거나 ZIP으로 내려받아 압축을 풉니다.
2. Chrome에서는 `chrome://extensions`, Edge에서는 `edge://extensions`를 엽니다.
3. **개발자 모드**를 켭니다.
4. **압축 해제된 확장 프로그램을 로드**하고 이 저장소의 루트 폴더를 선택합니다.
5. 이미 열려 있던 웹페이지를 새로고침합니다.

로컬 `file://` 문서에서도 사용하려면 확장 프로그램 상세 화면에서 **파일 URL에 대한 액세스 허용**을 별도로 켜야 합니다. 브라우저 설정 페이지, 확장 프로그램 스토어 등 브라우저가 주입을 금지한 내부 페이지에서는 동작하지 않습니다.

## 구현 구조

| 계층 | 역할 |
|---|---|
| `content/core.js` | NFC 변환, File 복제, 메타데이터 및 순서 검증 |
| `content/gmail-chat-ingress.js` | Gmail/Chat이 원 File을 먼저 보관하지 못하도록 change·drop·paste 진입을 NFC input으로 안전하게 재전달 |
| `content/chatgpt-drop-main.js` | ChatGPT drop의 DataTransfer와 File System Access picker의 `getFile()` 결과를 검증된 NFC File로 교체 |
| `content/chatgpt-file-name-main.js` | ChatGPT가 읽는 일반 File 이름을 NFC로 노출하고 공통 UI·JSON filename 경로를 보강 |
| `content/chatgpt-upload-response-main.js` | ChatGPT 완료 스트림의 `extra.library_file_name`이 첨부명을 NFD로 되돌리는 경로를 차단 |
| `content/chatgpt-library-reuse-main.js` | 과거 NFD Library 파일의 해시 재사용을 거부해 현재 이름으로 새 업로드를 진행 |
| `content/input-normalizer.js` | 일반 문서와 composed event가 나오는 open shadow에서 실제 file input 이벤트를 캡처 |
| `content/shadow-input-main.js` | `attachShadow()` 시점에 root listener를 설치해 open/closed shadow의 input과 `formdata` 처리 |
| `content/formdata-normalizer.js` | 네이티브 form의 `formdata` 이벤트를 제출 직전에 검증·정규화 |
| `content/formdata-main.js` | 페이지 main world의 `FormData.append/set`으로 직접 추가되는 File·filename 처리 |

각 스크립트는 모든 프레임에서 `document_start`에 주입됩니다. Gmail/Chat 호환 계층은 `core.js` 다음, 범용 input 계층보다 먼저 설치됩니다. ChatGPT ingress 계층은 페이지와 같은 MAIN world에서 운영 환경의 `chatgpt.com`과 이전 `chat.openai.com` 호스트에만 활성화되며, loopback 회귀 fixture에는 명시적인 query opt-in을 사용합니다. Gmail 작성 dialog는 그 내부에서만 input을 찾습니다. Chat과 Space는 `chat.google.com`뿐 아니라 `mail.google.com/chat` 및 Gmail 안의 Chat형 DOM도 판별하고, textbox의 조상 중 다른 thread가 섞이기 전 가장 가까운 유일 input을 선택합니다. 비파일 drag, 이미 NFC인 파일, 폴더 업로드, 대상 작성 영역의 input을 유일하게 결정할 수 없는 경우, 할당 검증 실패는 차단하지 않습니다. 여러 작성 창 사이에서 전역 input을 임의 선택하지 않으므로 Gmail의 수신자 칩 이동과 일반 편집 동작도 그대로 유지됩니다.

## 권한과 개인정보

범용 업로드를 처리하기 위해 manifest가 `<all_urls>`에 접근합니다. 따라서 설치 시 모든 사이트의 데이터 접근 경고가 표시될 수 있습니다.

확장 프로그램은 파일명이나 파일 내용을 저장·기록·전송하지 않으며 background/service worker와 외부 통신 코드가 없습니다. 변환은 해당 페이지의 메모리 안에서만 수행됩니다.

## 알려진 한계

- 페이지가 `FormData`를 쓰지 않고 `fetch(file)`, raw Blob, stream, 직접 만든 multipart body 또는 WebSocket으로 전송하면 파일명을 알 수 있는 표준 지점이 없어 처리하지 못합니다.
- Web Worker와 Service Worker에서 만들어지는 업로드는 document content script의 범위 밖입니다.
- 일반 사이트의 커스텀 drop/paste 구현은 이벤트 자체를 변경하지 않습니다. 이후 표준 file input 또는 FormData 경로로 이어질 때 정규화됩니다. Gmail/Chat과 ChatGPT에는 자체 업로더를 위한 제한된 ingress adapter가 적용됩니다.
- ChatGPT drop 계층은 원 DragEvent의 내부 drag store가 아니라 페이지가 일반적인 `event.dataTransfer` 접근으로 읽는 값을 교체합니다. 페이지가 저장해 둔 네이티브 prototype getter를 직접 호출하면 이 계층을 우회할 수 있습니다.
- 새 DataTransfer의 file item은 원 운영체제 drag item의 File System Entry/Handle을 보존하지 못합니다. `files` 또는 `getAsFile()` 대신 해당 handle만 필수로 소비하는 업로더에는 적용되지 않을 수 있습니다.
- ChatGPT File System Access 계층은 원 handle의 `name`을 바꾸지 않고 `getFile()`의 성공값만 교체합니다. 결과 검사를 위한 Promise chaining 때문에 반환 Promise identity와 완료 microtask가 네이티브 호출과 다르며, 이름이 바뀌면 File identity도 달라집니다. 페이지가 확장 주입 전에 저장한 원 `getFile` 메서드나 Worker의 handle 소비는 우회할 수 있지만, top-frame으로 돌아온 File의 일반 `name` 읽기는 별도 ChatGPT getter 계층이 보강합니다.
- ChatGPT의 File 이름 getter 계층도 페이지가 다른 realm에서 가져온 네이티브 getter를 직접 호출하거나 File 인스턴스에 own `name`을 정의하면 우회할 수 있습니다. 네이티브 multipart는 JavaScript getter가 아니라 File 내부 이름을 쓸 수 있어, `FormData.append/set` 계층이 먼저 원 getter를 캡처하도록 manifest 순서를 유지해야 합니다.
- ChatGPT 완료 응답 계층은 현재 업로더가 사용하는 reviver 없는 `JSON.parse()`와 정확한 `extra.library_file_name` 구조만 처리합니다. 페이지가 미리 저장한 parser, reviver, Worker 또는 다른 응답 스키마를 사용하면 원 응답을 그대로 통과시킵니다.
- ChatGPT 완료 응답 계층은 endpoint를 식별하지 않고 JSON 결과의 정확한 구조로 범위를 제한하므로, ChatGPT 내부의 다른 응답이 같은 own-property 구조를 사용하면 그 파일명도 NFC화합니다. `JSON.parse` wrapper의 함수 identity와 `Function.prototype.toString()` 결과는 네이티브 함수와 같지 않습니다.
- ChatGPT Library 재사용 계층은 정확한 응답 URL과 `reusable_library_file.file_id/library_file_id/file_name` 구조를 모두 확인합니다. `Response.json()`의 성공 Promise를 연결하므로 해당 endpoint에서 반환 Promise identity와 완료 microtask가 네이티브 호출과 다르며, 페이지가 미리 저장한 원 메서드나 Worker 요청은 우회할 수 있습니다. 서버 내부에서 별도로 수행하는 콘텐츠 중복 제거는 클라이언트 확장이 제어할 수 없습니다.
- 확장 프로그램은 다운로드 이름을 사후 변경하지 않으며 `downloads` 권한도 요청하지 않습니다. 업로드 후 다시 내려받은 파일을 BandiNamer로 검사하면 서버와 다운로드 경로를 포함한 최종 결과를 확인할 수 있지만, 그 결과만으로 어느 구간에서 이름이 결정됐는지는 구분할 수 없습니다.
- 폴더 업로드는 경로 보존을 우선하여 파일명도 원본 그대로 전송합니다.
- closed shadow 지원은 `document_start` 주입 후 페이지가 JavaScript `attachShadow()`로 만든 root에 적용됩니다. 주입 전에 존재한 root와 declarative Shadow DOM (`shadowrootmode`, `setHTMLUnsafe()` 등)은 처리하지 못합니다. 확장을 다시 로드한 뒤에는 페이지도 새로고침해야 합니다.
- 페이지가 별도 realm에서 원본 `FormData`/`attachShadow` API를 가져와 사용하거나 브라우저 내장 API를 의도적으로 동결하면 wrapper를 우회할 수 있습니다. 이 경우 원본 업로드를 유지하는 fail-open으로 동작합니다.
- `FormData.append/set`과 `attachShadow` wrapper는 descriptor, 함수 이름·인자 수, receiver, 반환값과 예외 의미를 보존하지만 native 함수와 객체 identity 및 `Function.prototype.toString()` 결과까지 같지는 않습니다.

## 검증

저장소에는 외부 전송 없이 `127.0.0.1`에서만 실행되는 브라우저 fixture가 포함되어 있습니다.

```bash
python3 tests/server.py
```

확장을 로드한 Chrome과 Edge에서 `http://127.0.0.1:8765/`을 열어 수동 검사하거나, `?autorun=1`을 붙여 합성 스모크 테스트를 실행할 수 있습니다. 자동 검사는 19개 업로드 경로와 57개 multipart file part를 검증합니다. 즉시 소비 회귀는 Gmail, standalone Chat, Gmail 통합 Space mode에서 각각 17개 계약을 검증하고, ChatGPT ingress fixture는 13개 계약을 검증합니다. 실행 URL은 [tests/README.md](tests/README.md)를 참고하세요.

## 프로젝트 구조

```text
├── manifest.json
├── content/
│   ├── core.js
│   ├── gmail-chat-ingress.js
│   ├── chatgpt-drop-main.js
│   ├── chatgpt-file-name-main.js
│   ├── chatgpt-upload-response-main.js
│   ├── chatgpt-library-reuse-main.js
│   ├── input-normalizer.js
│   ├── shadow-input-main.js
│   ├── formdata-normalizer.js
│   └── formdata-main.js
├── tests/
│   ├── server.py
│   └── fixtures/
├── icon16.png
├── icon48.png
├── icon128.png
└── LICENSE
```

## 라이선스

[MIT License](LICENSE)

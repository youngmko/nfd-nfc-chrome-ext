# 브라우저 수동 검증 fixture

이 fixture는 파일명 NFD→NFC 처리를 Chrome과 Edge에서 수동 검증하기 위한 로컬 전용 페이지입니다. 두 개의 `ThreadingHTTPServer`가 각각 `127.0.0.1`에만 bind되며, 업로드 본문은 메모리에서 SHA-256을 계산한 직후 폐기합니다. 파일 저장이나 외부 전송은 하지 않습니다.

## 실행

저장소 루트에서 다음을 실행합니다.

```bash
python3 tests/server.py
```

포트가 사용 중이면 서로 다른 두 포트를 지정할 수 있습니다.

```bash
python3 tests/server.py --ports 8875 8876
```

그다음 아래 순서로 확인합니다.

1. `chrome://extensions` 또는 `edge://extensions`에서 개발자 모드를 켭니다.
2. 이 저장소를 unpacked extension으로 로드하거나 이미 로드한 확장을 새로고침합니다.
3. `http://127.0.0.1:8765/`을 엽니다. 사용자 지정 포트라면 첫 번째 포트를 사용합니다.
4. 먼저 각 영역의 **합성 NFD 파일 넣기**를 눌러 빠르게 확인합니다.
5. 실제 NFD 파일을 파일 선택기, 드롭 및 붙여넣기로 다시 확인합니다.
6. Chrome과 Edge에서 각각 같은 검사를 반복합니다.

합성 버튼이 만드는 대표 파일명은 `한글-테스트.txt`입니다. 합성 이벤트는 브라우저 보안 모델상 `isTrusted=false`이므로 실제 파일 선택기 검사를 대신하지 않습니다.

빠른 회귀 검사는 `http://127.0.0.1:8765/?autorun=1`에서 실행할 수 있습니다. 페이지 맨 위의 `autorun-summary`가 `PASS`인지 확인합니다. 자동 검사는 일반·동적·multiple·Shadow DOM input, 폴더 fail-open, 네이티브 form, 이벤트만 사용하는 `formdata`, `append/set`, custom drop/paste 통과, API 호환성, 모든 iframe fixture와 로컬 multipart 응답을 한 번에 검증합니다. 현재 PASS 기준은 19개 업로드 응답과 57개 multipart file part이며, 모든 경로가 모인 뒤 1초 동안 추가 결과나 이벤트가 없는 경우에만 판정을 확정합니다.

Gmail/Chat/Space ingress 회귀 검사는 다음 세 mode에서 각각 실행합니다.

- Gmail: `http://127.0.0.1:8765/compat.html?siteCompat=gmail&autorun=1`
- standalone Chat: `http://127.0.0.1:8765/compat.html?siteCompat=chat&autorun=1`
- `mail.google.com` 통합 Space topology: `http://127.0.0.1:8765/compat.html?siteCompat=integrated-space&autorun=1`

이 페이지는 원 `change/drop/paste`의 File을 즉시 소비하는 앱을 모사합니다. 파일 선택에서는 원 `input`이 NFC FileList와 함께 유지되고 원 `change`가 합성 change로 한 번 교체되는지 확인하며, change-only 경로도 합성 `input/change` 한 쌍으로 재전달되는지 검사합니다. file drop/paste에서는 원 이벤트의 기본 동작이 취소되고 NFC `input/change`가 한 번씩 전달되는지 검사합니다. 이미 NFC인 파일, 비파일 drop, 텍스트 paste, 폴더 파일, 모호하거나 다른 작성 창에만 있는 input은 원 이벤트와 File identity·순서·메타데이터를 유지하는지도 검증합니다. 각 mode의 PASS 기준은 17개 계약입니다. Gmail의 empty drop 오버레이 정리, standalone Chat의 no-cleanup, Gmail origin에서 동작하는 Space의 textbox/input sibling topology를 따로 확인합니다.

ChatGPT처럼 drop 이벤트 또는 File System Access picker의 File을 즉시 소비하는 경로는 다음 fixture에서 별도로 실행합니다.

- ChatGPT: `http://127.0.0.1:8765/chatgpt-compat.html?siteCompat=chatgpt&autorun=1`

이 fixture는 원 `DragEvent`의 identity, `isTrusted`, target과 전파를 유지하면서 가장 이른 page-world capture listener부터 NFC File을 읽는지 확인합니다. `dataTransfer.files`, `items[].getAsFile()` 및 File System Access API가 handle을 제공하지 않을 때의 `getAsFile()` fallback 결과가 같아야 하며, 파일 내용·순서·공백·MIME type·`lastModified`, 문자열 item과 drag effect도 보존해야 합니다. 원 DataTransfer는 손대지 않고, 이미 NFC인 파일·비파일·폴더·교체할 수 없는 이벤트는 완전히 통과해야 합니다. 또한 Origin Private File System에 NFD 이름으로 만든 handle의 `getFile()`이 내용·MIME type·수정 시각을 유지한 NFC File을 반환하는지, ChatGPT의 공통 `File.name` 읽기와 암시적 multipart filename이 NFC인지, 완료 스트림의 `extra.library_file_name`이 NFC인지, 과거 NFD Library hit가 새 업로드를 막지 않는지까지 포함해 PASS 기준은 13개 계약입니다.

일반 fixture listener보다 앞선 `<head>` inline capture listener와 `srcdoc`/`blob:` 내부 inline capture listener도 결과를 기록합니다. 따라서 `document_start` 호환 계층보다 페이지 listener가 먼저 NFD File을 소비하는 주입 순서 회귀, 합성 input/change 사이의 File 객체·순서 변경, 최종 input FileList 불일치도 실패로 판정합니다.

## 검증 범위와 기대 결과

| 영역 | 확인할 내용 |
|---|---|
| 표준, 동적, multiple input | `input`과 `change`가 각각 한 번 도달하고 페이지가 관찰한 파일명이 NFC인지 확인 |
| 공백 포함 파일명 | NFC 외의 앞뒤 공백이 유지되는지 확인 |
| 네이티브 form | 응답 iframe에서 filename, codePoints, size, sha256, type 및 `isNFC` 확인 |
| `new FormData(form)` | `formdata` 이벤트 기록, 중복 문자열 field와 entry 순서, fetch 응답 확인 |
| 직접 `append`/`set` | 명시적 filename, 암시적 File.name, Blob+filename overload와 `set()` 교체 의미를 확인 |
| custom drop/paste | 이벤트가 페이지까지 도달하고 “도착 시 prevented=false”인지 확인. 버튼을 눌러야만 캡처 파일을 업로드함 |
| Gmail/Chat ingress | 파일 선택의 원 input은 NFC 상태로 유지하고 원 change만 재전달하는지, file drop/paste는 취소 후 가장 가까운 input에서 합성 NFC input/change가 정확히 한 번 보이는지 확인 |
| Gmail/Chat pass-through | 이미 NFC인 drop/picker, 비파일 recipient drag, 텍스트 paste, 폴더 input이 원 이벤트 identity·payload와 `defaultPrevented=false`를 유지하는지 확인 |
| Gmail/Chat 작성 영역 | 여러 input이 있거나 대상 작성 영역에 input이 없을 때 다른 작성 창으로 파일을 보내지 않는지, Chat의 textbox와 sibling hidden input은 가장 가까운 조상에서 찾는지 확인 |
| Gmail/Chat 상속 frame | `about:blank`, `srcdoc`, `blob:` frame에서 동일한 파일 선택 계약을 확인하고 `srcdoc`/`blob:`의 최초 inline capture에 NFD가 노출되지 않는지 확인 |
| ChatGPT drop ingress | 원 drop 이벤트를 재발행하지 않고 page-world의 `event.dataTransfer` 소비자가 NFC File과 보존된 문자열 item·메타데이터를 읽는지 확인 |
| ChatGPT File System picker | NFD `FileSystemFileHandle`의 identity와 이름은 유지하면서 `getFile()` 성공값만 검증된 NFC File로 교체하는지 확인 |
| ChatGPT 공통 filename | 원 File identity를 유지한 일반 `File.name` 읽기와 암시적 `FormData.append()`의 내부 filename이 NFC인지 확인 |
| ChatGPT 완료 filename | reviver 없는 `JSON.parse()`의 정확한 `extra.library_file_name`만 NFC화하고 완료 첨부명에 전달하는지 확인 |
| ChatGPT Library 재사용 | 정확한 reuse endpoint의 완전한 NFD hit만 miss로 바꾸고 NFC hit·miss·불완전 응답·다른 endpoint는 통과하는지 확인 |
| ChatGPT pass-through | NFC·비파일·폴더 drop과 event shadow 실패가 원 이벤트, DataTransfer, File identity를 유지하는지 확인 |
| iframe | same-origin, 다른 loopback origin, `about:blank`, `srcdoc`, `blob:`, opaque sandbox에서 각 이벤트 횟수·파일 개수·이름·메타데이터 확인 |
| open shadow | composed path를 통해 NFC 이름을 관찰하는지 확인 |
| closed shadow | `attachShadow()` 시 설치한 root listener가 내부 input과 non-composed `formdata`를 처리하고 원 이벤트를 한 번만 유지하는지 확인 |
| 폴더 input | `webkitRelativePath`가 보존되고 구현 정책대로 파일명/경로를 변경하지 않는지 확인 |
| wrapper 호환성 | 함수 name/length, non-constructible 성질, illegal receiver 예외, 반환값과 `attachShadow()` 반복 호출 예외 확인 |

이벤트 표에는 횟수, `isTrusted`, 이벤트가 fixture에 도착했을 때의 `defaultPrevented`, 원래 이벤트 객체 identity, 파일명 코드 포인트와 상대 경로가 표시됩니다. 자동 검사에서는 source별 field 이름, 파일 수·순서, NFC 파일명, 앞뒤 공백, size, SHA-256, MIME type까지 기대값과 정확히 비교합니다. 로컬 업로드 응답은 각 multipart file part에 대해 다음 값을 반환합니다.

- `filename`, `codePoints`, `isNFC`, `nfcFilename`
- `size`, `sha256`, `type`, form field 이름

서버 상태만 확인하려면 `http://127.0.0.1:8765/healthz`를 열 수 있습니다. 요청 본문은 8 MiB로 제한되며, 서버별 동시 요청은 16개까지입니다. POST와 CORS 응답은 두 loopback origin, sandbox의 `null` origin 및 브라우저가 Origin을 보내지 않는 로컬 요청만 허용합니다.

## 실제 NFD 파일 준비

macOS 파일시스템과 브라우저 조합에 따라 파일 선택 시 이름 표현이 달라질 수 있습니다. 터미널에서 이름을 정확히 만들고 코드 포인트를 별도로 확인한 뒤 선택하는 것이 좋습니다. fixture 자체는 합성 File의 이름과 코드 포인트를 화면에 보여 주므로 기본 동작 확인에는 별도 파일이 필요하지 않습니다.

## 한계

- 합성 `input`/`change` 이벤트와 합성 File은 실제 사용자 선택의 trusted 경로를 완전히 재현하지 않습니다.
- OS 파일 드롭과 클립보드 파일은 자동화하지 않으므로 사람이 직접 수행해야 합니다.
- ChatGPT형 fixture의 합성 DragEvent는 이벤트 identity와 DataTransfer 계약을 검사하지만 실제 OS drop의 `isTrusted=true` 상태를 만들 수 없습니다. Origin Private File System handle은 실제 `FileSystemFileHandle.getFile()` 계약을 검사하지만 사용자 파일 선택창 자체를 자동화하지 않습니다. 실제 ChatGPT에서도 macOS NFD 파일 드롭과 클립 버튼 선택을 수동 확인해야 합니다.
- ChatGPT는 같은 크기와 SHA-256의 과거 Library 파일을 이름과 무관하게 재사용할 수 있습니다. 실제 end-to-end 확인은 새 Library 업로드가 완료된 뒤 다시 내려받은 파일을 BandiNamer로 검사합니다. 다운로드 URL·HAR·쿠키에는 서명 토큰이 포함될 수 있으므로 외부에 공유하지 않습니다.
- Gmail형 fixture는 호환 계층의 이벤트 순서와 FileList 교체를 재현하지만 Gmail 내부 업로더 자체는 아닙니다. 실제 Gmail/Chat에서도 파일 선택·드롭·붙여넣기를 각각 수동 확인해야 합니다.
- 확장 주입 전에 이미 만들어진 closed shadow root, declarative Shadow DOM (`shadowrootmode`, `setHTMLUnsafe()` 등), raw `fetch(file)`, stream, WebSocket, Worker 및 브라우저 내부 페이지 업로드는 처리할 수 없습니다. 확장을 다시 로드한 뒤에는 페이지도 새로고침해야 합니다.
- sandbox 프레임의 origin은 의도적으로 `null`입니다. 결과 메시지는 iframe의 실제 `contentWindow`인지 확인한 뒤에만 부모가 받습니다.
- 폴더 fixture는 `webkitdirectory` input과 합성 `webkitRelativePath`를 함께 검사합니다. 실제 운영체제의 폴더 선택 결과도 수동으로 확인하는 것이 좋습니다.
- 서버의 multipart 파서는 브라우저가 생성한 표준 FormData 요청을 진단하기 위한 최소 구현이며 범용 업로드 서버가 아닙니다.

중지하려면 서버 터미널에서 `Ctrl-C`를 누릅니다.

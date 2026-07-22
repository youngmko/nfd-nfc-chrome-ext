(() => {
  "use strict";

  const CHANNEL = "nfc-upload-fixture";
  const PAGE_KIND = document.body.dataset.fixturePage || "frame";
  const AUTO_RUN =
    new URLSearchParams(location.search).get("autorun") === "1" ||
    document.body.dataset.autoRun === "true";
  const SCRIPT_ELEMENT = document.currentScript;
  const SCRIPT_URL = new URL(SCRIPT_ELEMENT.src);
  const ASSET_ORIGIN = SCRIPT_URL.origin;
  const NFD_NAME = "\u1112\u1161\u11ab\u1100\u1173\u11af-\u1110\u1166\u1109\u1173\u1110\u1173.txt";
  const NFC_NAME = NFD_NAME.normalize("NFC");
  const FRAME_KINDS = Object.freeze([
    "same-origin",
    "cross-origin",
    "about-blank",
    "srcdoc",
    "blob",
    "sandbox"
  ]);
  const FIXED_LAST_MODIFIED = 1700000000000;
  const AUTO_RUN_UPLOAD_TIMEOUT_MS = 10000;
  const AUTO_RUN_QUIESCENCE_MS = 1000;
  const AUTO_RUN_HARD_TIMEOUT_MS = 12000;
  const recordedEvents = new WeakSet();
  const eventCounts = new WeakMap();
  const eventObservations = new WeakMap();
  const fixtureDispatchedEvents = new WeakSet();
  const expectedSelections = new WeakMap();
  const autoRunInputs = new Map();
  const receivedFrameEvents = [];
  const customTransferEvents = [];
  const formdataProbeChecks = [];
  let syntheticSequence = 0;
  let frameKind = "top";
  let parentTargetOrigin = null;

  function assertLoopbackOrigin(rawOrigin) {
    const url = new URL(rawOrigin);
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") {
      throw new Error(`로컬 loopback 이외의 origin은 거부됨: ${url.origin}`);
    }
    return url.origin;
  }

  // The script itself is only served by tests/server.py. Refuse to run upload
  // helpers if somebody copied the fixture to a non-loopback web origin.
  assertLoopbackOrigin(ASSET_ORIGIN);

  function codePoints(value) {
    return Array.from(value, (character) => `U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`);
  }

  function describeFile(file) {
    return {
      name: file.name,
      codePoints: codePoints(file.name),
      isNFC: file.name.normalize("NFC") === file.name,
      size: file.size,
      type: file.type,
      lastModified: file.lastModified,
      relativePath: file.webkitRelativePath || ""
    };
  }

  function describeFiles(files) {
    return Array.from(files || [], describeFile);
  }

  function formatFile(file) {
    const relative = file.relativePath ? ` relative=${JSON.stringify(file.relativePath)}` : "";
    return `${JSON.stringify(file.name)} [${file.codePoints.join(" ")}] NFC=${file.isNFC} size=${file.size} type=${file.type || "(empty)"}${relative}`;
  }

  function formatFiles(files) {
    return files.length ? files.map(formatFile).join("\n") : "(파일 없음)";
  }

  function syntheticFile(name, contents, type = "text/plain") {
    syntheticSequence += 1;
    return new File([contents], name, {
      type,
      lastModified: FIXED_LAST_MODIFIED + syntheticSequence
    });
  }

  function makeSyntheticFiles(mode = "single") {
    if (mode === "folder") {
      const first = syntheticFile(NFD_NAME, "synthetic folder file A\n");
      const second = syntheticFile(`\u1103\u116e\u1107\u1165\u11ab\u110d\u1162-${NFD_NAME}`, "synthetic folder file B\n");
      Object.defineProperty(first, "webkitRelativePath", {
        configurable: true,
        value: `\u1111\u1169\u11af\u1103\u1165/${NFD_NAME}`
      });
      Object.defineProperty(second, "webkitRelativePath", {
        configurable: true,
        value: `\u1111\u1169\u11af\u1103\u1165/\u1112\u1161\u110b\u1161/${second.name}`
      });
      return [first, second];
    }
    if (mode === "multiple") {
      return [
        syntheticFile(NFD_NAME, "synthetic NFD file\n"),
        syntheticFile(NFC_NAME, "synthetic NFC file\n"),
        syntheticFile(`  ${NFD_NAME}  `, "filename whitespace must remain\n")
      ];
    }
    return [syntheticFile(NFD_NAME, "synthetic NFD file\n")];
  }

  function setFiles(input, files) {
    expectedSelections.set(input, files.map(describeFile));
    const transfer = new DataTransfer();
    files.forEach((file) => transfer.items.add(file));
    input.files = transfer.files;
  }

  function assignFiles(input, files) {
    setFiles(input, files);
    const inputEvent = new Event("input", { bubbles: true, composed: true });
    const changeEvent = new Event("change", { bubbles: true });
    fixtureDispatchedEvents.add(inputEvent);
    fixtureDispatchedEvents.add(changeEvent);
    input.dispatchEvent(inputEvent);
    input.dispatchEvent(changeEvent);
  }

  function inputFromEvent(event) {
    const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
    return path.find((node) => node instanceof HTMLInputElement && node.type === "file") || null;
  }

  function statusElementFor(input) {
    if (!input.id) return null;
    const root = input.getRootNode();
    return typeof root.querySelector === "function"
      ? root.querySelector(`[data-status-for="${input.id}"]`)
      : null;
  }

  function eventLocation(input, fallbackContext) {
    return input.dataset.fixtureLabel || input.id || fallbackContext;
  }

  function updateInputStatus(input, detail) {
    const status = statusElementFor(input);
    if (!status) return;
    const counts = eventCounts.get(input) || { input: 0, change: 0 };
    status.textContent = [
      `input=${counts.input} change=${counts.change}`,
      `최근 ${detail.eventType}: isTrusted=${detail.isTrusted}, 도착 시 defaultPrevented=${detail.defaultPreventedAtArrival}`,
      formatFiles(detail.files)
    ].join("\n");
  }

  function recordFileEvent(event, fallbackContext) {
    const input = inputFromEvent(event);
    if (!input || recordedEvents.has(event)) return;
    recordedEvents.add(event);

    const counts = eventCounts.get(input) || { input: 0, change: 0 };
    counts[event.type] = (counts[event.type] || 0) + 1;
    eventCounts.set(input, counts);
    const detail = {
      timestamp: new Date().toISOString(),
      location: eventLocation(input, fallbackContext),
      eventType: event.type,
      isTrusted: event.isTrusted,
      defaultPreventedAtArrival: event.defaultPrevented,
      fixtureOriginalEvent: fixtureDispatchedEvents.has(event),
      files: describeFiles(input.files)
    };
    const observations = eventObservations.get(input) || [];
    observations.push(detail);
    eventObservations.set(input, observations);
    updateInputStatus(input, detail);
    publishEvent(detail);
  }

  function installInputObservers(root, context) {
    root.addEventListener("input", (event) => recordFileEvent(event, context), true);
    root.addEventListener("change", (event) => recordFileEvent(event, context), true);
  }

  function publishEvent(detail) {
    if (PAGE_KIND === "index") {
      addEventRow(detail);
      return;
    }
    appendFrameLog(detail);
    postToFixtureParent("event", detail);
  }

  function publishGeneralEvent(detail) {
    if (PAGE_KIND === "index") {
      addEventRow(detail);
    } else {
      appendFrameLog(detail);
      postToFixtureParent("event", detail);
    }
  }

  function safeParentOrigin() {
    const queryValue = new URLSearchParams(location.search).get("parentOrigin");
    const candidates = [queryValue, document.body.dataset.parentOrigin, document.referrer];
    for (const candidate of candidates) {
      if (!candidate) continue;
      try {
        const origin = new URL(candidate).origin;
        return assertLoopbackOrigin(origin);
      } catch (_error) {
        // Try the next source. We never fall back to '*' for filename data.
      }
    }
    return null;
  }

  function postToFixtureParent(type, payload) {
    if (window.parent === window || !parentTargetOrigin) return;
    window.parent.postMessage({ channel: CHANNEL, type, frameKind, payload }, parentTargetOrigin);
  }

  function addEventRow(detail) {
    const body = document.getElementById("event-log-body");
    if (!body) return;
    const row = document.createElement("tr");
    const values = [
      new Date(detail.timestamp || Date.now()).toLocaleTimeString(),
      detail.location || "(unknown)",
      detail.eventType || "event",
      String(detail.isTrusted ?? "n/a"),
      String(detail.defaultPreventedAtArrival ?? "n/a"),
      formatFiles(detail.files || [])
    ];
    values.forEach((value) => {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.append(cell);
    });
    body.prepend(row);
    while (body.rows.length > 250) body.deleteRow(body.rows.length - 1);
  }

  function appendFrameLog(detail) {
    const log = document.getElementById("frame-log");
    if (!log) return;
    const line = `${new Date(detail.timestamp || Date.now()).toLocaleTimeString()} ${detail.location} ${detail.eventType} trusted=${detail.isTrusted}\n${formatFiles(detail.files || [])}`;
    log.textContent = `${line}\n\n${log.textContent === "아직 이벤트 없음" ? "" : log.textContent}`.trim();
  }

  function uploadUrl(source) {
    const safeOrigin = assertLoopbackOrigin(ASSET_ORIGIN);
    const url = new URL("/upload", safeOrigin);
    url.searchParams.set("source", source);
    return url;
  }

  async function uploadFormData(formData, source) {
    try {
      const response = await fetch(uploadUrl(source), { method: "POST", body: formData });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
      showUploadResult(source, payload, false);
      return payload;
    } catch (error) {
      const payload = { ok: false, error: error instanceof Error ? error.message : String(error) };
      showUploadResult(source, payload, true);
      return payload;
    }
  }

  function showUploadResult(source, payload, isError) {
    if (PAGE_KIND === "frame") {
      const output = document.getElementById("frame-upload-result");
      if (output) output.textContent = JSON.stringify(payload, null, 2);
      postToFixtureParent("upload-result", { source, payload, isError });
      return;
    }
    const results = document.getElementById("upload-results");
    if (!results) return;
    if (results.firstElementChild?.tagName === "P") results.textContent = "";
    const article = document.createElement("article");
    article.className = `result${isError ? " error" : ""}`;
    const heading = document.createElement("h3");
    heading.textContent = `${new Date().toLocaleTimeString()} · ${source}`;
    const pre = document.createElement("pre");
    pre.textContent = JSON.stringify(payload, null, 2);
    article.append(heading, pre);
    results.prepend(article);
  }

  function appendFiles(formData, files, method, includeExplicitFilename = true) {
    files.forEach((file, index) => {
      if (method === "set") {
        if (includeExplicitFilename) {
          formData.set(`file-${index}`, file, file.name);
        } else {
          formData.set(`file-${index}`, file);
        }
      } else {
        if (includeExplicitFilename) {
          formData.append("files", file, file.name);
        } else {
          formData.append("files", file);
        }
      }
    });
  }

  async function runProgrammaticUpload(mode, selectedInput) {
    const method = mode.startsWith("set-") ? "set" : "append";
    const sourceKind = mode.includes("selected") ? "selected" : "synthetic";
    const files = sourceKind === "synthetic"
      ? makeSyntheticFiles("multiple")
      : Array.from(selectedInput?.files || []);
    if (!files.length) {
      showUploadResult(mode, { ok: false, error: "먼저 파일을 선택하거나 합성 파일을 넣으세요." }, true);
      return;
    }
    const formData = new FormData();
    // Selected files exercise the explicit filename overload. Direct synthetic
    // files exercise either File.name or an explicitly supplied NFD filename.
    appendFiles(
      formData,
      files,
      method,
      sourceKind === "selected" || mode.includes("explicit")
    );
    await uploadFormData(formData, `${PAGE_KIND}-${frameKind}-${mode}`);
  }

  function installSeedButton(button, root = document) {
    button.addEventListener("click", () => {
      const targetId = button.dataset.seedTarget;
      const input = root.getElementById
        ? root.getElementById(targetId)
        : root.querySelector(`#${targetId}`);
      if (!(input instanceof HTMLInputElement)) return;
      try {
        assignFiles(input, makeSyntheticFiles(button.dataset.seedMode || "single"));
      } catch (error) {
        showUploadResult("synthetic-assignment", {
          ok: false,
          error: error instanceof Error ? error.message : String(error)
        }, true);
      }
    });
  }

  function installAllSeedButtons(root = document) {
    root.querySelectorAll("button[data-seed-target]").forEach((button) => installSeedButton(button, root));
  }

  function createDynamicInput() {
    const host = document.getElementById("dynamic-input-host");
    if (!host) return;
    host.textContent = "";
    const label = document.createElement("label");
    label.textContent = "동적 파일 ";
    const input = document.createElement("input");
    input.id = "dynamic-input";
    input.type = "file";
    input.dataset.fixtureLabel = "동적 input";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "합성 NFD 파일 넣기";
    button.dataset.seedTarget = input.id;
    const status = document.createElement("pre");
    status.className = "status";
    status.dataset.statusFor = input.id;
    status.textContent = "아직 이벤트 없음";
    label.append(input);
    host.append(label, button, status);
    installSeedButton(button);
    if (AUTO_RUN) button.click();
  }

  function runShadowFormDataProbe(root, mode) {
    const source = `shadow-${mode}-formdata-event-only`;
    const form = document.createElement("form");
    const input = document.createElement("input");
    input.type = "file";
    input.name = "shadow-formdata-event-only";
    input.multiple = true;
    form.hidden = true;
    appendFormdataProbeControls(form, input);
    root.append(form);
    try {
      // No input/change event: only the non-composed formdata event inside the
      // ShadowRoot can normalize this selection.
      setFiles(input, makeSyntheticFiles("multiple"));
      const formData = new FormData(form);
      recordFormdataProbe(source, formData, input, "shadow-formdata-event-only");
      form.remove();
      uploadFormData(formData, source);
    } catch (error) {
      form.remove();
      showUploadResult(source, {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      }, true);
    }
  }

  function createShadowFixture(hostId, mode) {
    const host = document.getElementById(hostId);
    if (!host) return;
    const root = host.attachShadow({ mode });
    const inputId = `${mode}-shadow-input`;
    root.innerHTML = `
      <style>
        .shadow-box{display:block;border:1px dashed #777;padding:.75rem}
        button{margin:.5rem 0;padding:.4rem .6rem}
        pre{white-space:pre-wrap;overflow-wrap:anywhere;min-height:4rem}
      </style>
      <div class="shadow-box">
        <label>파일 <input id="${inputId}" data-fixture-label="${mode} shadow input" type="file"></label>
        <button type="button" data-seed-target="${inputId}">합성 NFD 파일 넣기</button>
        <pre data-status-for="${inputId}">아직 이벤트 없음</pre>
      </div>`;
    installInputObservers(root, `${mode} shadow`);
    installAllSeedButtons(root);
    autoRunInputs.set(`${mode}-shadow`, root.querySelector(`#${inputId}`));
    if (AUTO_RUN) {
      root.querySelector("button[data-seed-target]")?.click();
      runShadowFormDataProbe(root, mode);
    }
  }

  function installDropPasteFixtures() {
    const dropZone = document.getElementById("drop-zone");
    const pasteZone = document.getElementById("paste-zone");
    const status = document.getElementById("drop-paste-status");
    const dropUpload = document.getElementById("upload-dropped-files");
    const pasteUpload = document.getElementById("upload-pasted-files");
    if (!dropZone || !pasteZone || !status || !dropUpload || !pasteUpload) return;

    let droppedFiles = [];
    let pastedFiles = [];
    dropZone.addEventListener("dragenter", () => dropZone.classList.add("drag-active"));
    dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag-active"));
    dropZone.addEventListener("dragover", (event) => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    });
    dropZone.addEventListener("drop", (event) => {
      const preventedAtArrival = event.defaultPrevented;
      event.preventDefault();
      dropZone.classList.remove("drag-active");
      droppedFiles = Array.from(event.dataTransfer?.files || []);
      dropUpload.disabled = droppedFiles.length === 0;
      const detail = {
        timestamp: new Date().toISOString(),
        location: "custom drop zone",
        eventType: "drop",
        isTrusted: event.isTrusted,
        defaultPreventedAtArrival: preventedAtArrival,
        files: describeFiles(droppedFiles)
      };
      customTransferEvents.push(detail);
      status.textContent = `drop이 페이지까지 도달함\n${formatFiles(detail.files)}`;
      publishGeneralEvent(detail);
    });

    pasteZone.addEventListener("paste", (event) => {
      const preventedAtArrival = event.defaultPrevented;
      const itemFiles = Array.from(event.clipboardData?.items || [])
        .filter((item) => item.kind === "file")
        .map((item) => item.getAsFile())
        .filter(Boolean);
      pastedFiles = itemFiles.length ? itemFiles : Array.from(event.clipboardData?.files || []);
      pasteUpload.disabled = pastedFiles.length === 0;
      const itemTypes = Array.from(event.clipboardData?.items || [], (item) => `${item.kind}:${item.type || "(empty)"}`);
      const detail = {
        timestamp: new Date().toISOString(),
        location: `custom paste zone · items=${itemTypes.join(", ") || "(none)"}`,
        eventType: "paste",
        isTrusted: event.isTrusted,
        defaultPreventedAtArrival: preventedAtArrival,
        files: describeFiles(pastedFiles)
      };
      customTransferEvents.push(detail);
      status.textContent = `paste가 페이지까지 도달함 (기본 동작을 fixture가 차단하지 않음)\nitems: ${itemTypes.join(", ") || "(none)"}\n${formatFiles(detail.files)}`;
      publishGeneralEvent(detail);
    });

    dropUpload.addEventListener("click", () => {
      const formData = new FormData();
      appendFiles(formData, droppedFiles, "append");
      uploadFormData(formData, "custom-drop-captured-files");
    });
    pasteUpload.addEventListener("click", () => {
      const formData = new FormData();
      appendFiles(formData, pastedFiles, "append");
      uploadFormData(formData, "custom-paste-captured-files");
    });
  }

  function embeddedFrameDocument(kind, parentOrigin) {
    const safeAssetOrigin = assertLoopbackOrigin(ASSET_ORIGIN);
    const safeParent = assertLoopbackOrigin(parentOrigin);
    return `<!doctype html>
      <html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>${kind} iframe fixture</title>
      <link rel="stylesheet" href="${safeAssetOrigin}/fixture.css"></head>
      <body data-fixture-page="frame" data-frame-kind="${kind}" data-parent-origin="${safeParent}" data-auto-run="${AUTO_RUN}">
      <main id="frame-root" class="frame-root"><p>프레임 fixture 초기화 중…</p></main>
      <script src="${safeAssetOrigin}/fixture.js?parentOrigin=${encodeURIComponent(safeParent)}${AUTO_RUN ? "&autorun=1" : ""}"><\/script>
      </body></html>`;
  }

  function findKnownFrame(sourceWindow) {
    return Array.from(document.querySelectorAll("iframe")).find((frame) => frame.contentWindow === sourceWindow) || null;
  }

  function installMessageReceiver() {
    window.addEventListener("message", (event) => {
      const data = event.data;
      if (!data || data.channel !== CHANNEL) return;
      const sourceFrame = findKnownFrame(event.source);
      if (!sourceFrame) return;
      if (event.origin !== "null") {
        try {
          assertLoopbackOrigin(event.origin);
        } catch (_error) {
          return;
        }
      }
      const sourceLabel = sourceFrame.dataset.frameKind || sourceFrame.name || sourceFrame.title || "iframe";
      if (data.type === "event") {
        receivedFrameEvents.push({ frameKind: sourceLabel, ...data.payload });
        addEventRow({ ...data.payload, location: `${sourceLabel} › ${data.payload.location}` });
      } else if (data.type === "upload-result") {
        showUploadResult(`${sourceLabel} › ${data.payload.source}`, data.payload.payload, data.payload.isError);
      } else if (data.type === "native-form-result") {
        showUploadResult("native-form", data.payload, false);
      } else if (data.type === "ready") {
        addEventRow({
          timestamp: new Date().toISOString(),
          location: sourceLabel,
          eventType: "frame-ready",
          isTrusted: "n/a",
          defaultPreventedAtArrival: "n/a",
          files: []
        });
      }
    });
  }

  async function initializeFrameMatrix() {
    let config;
    try {
      const response = await fetch(new URL("/config.json", ASSET_ORIGIN));
      config = await response.json();
      config.origin = assertLoopbackOrigin(config.origin);
      config.peerOrigin = assertLoopbackOrigin(config.peerOrigin);
    } catch (error) {
      showUploadResult("fixture-config", { ok: false, error: String(error) }, true);
      return;
    }
    document.getElementById("current-origin").textContent = config.origin;
    document.getElementById("peer-origin").textContent = config.peerOrigin;

    const parentParameter = encodeURIComponent(config.origin);
    const autoRunParameter = AUTO_RUN ? "&autorun=1" : "";
    const sameFrame = document.getElementById("same-origin-frame");
    sameFrame.src = `/frame.html?kind=same-origin&parentOrigin=${parentParameter}${autoRunParameter}`;

    const crossFrame = document.getElementById("cross-origin-frame");
    crossFrame.src = `${config.peerOrigin}/frame.html?kind=cross-origin&parentOrigin=${parentParameter}${autoRunParameter}`;

    const sandboxFrame = document.getElementById("sandbox-frame");
    sandboxFrame.src = `/frame.html?kind=sandbox&parentOrigin=${parentParameter}${autoRunParameter}`;

    const aboutFrame = document.getElementById("about-blank-frame");
    const populateAboutDocument = () => {
      const frameDocument = aboutFrame.contentDocument;
      if (!frameDocument?.head || !frameDocument.body) return;

      // Keep the initial about:blank Document alive. document.open()/write()
      // replaces it without a navigation and therefore also discards listeners
      // that match_about_blank installed at document_start.
      frameDocument.documentElement.lang = "ko";
      frameDocument.title = "about-blank iframe fixture";
      frameDocument.body.dataset.fixturePage = "frame";
      frameDocument.body.dataset.frameKind = "about-blank";
      frameDocument.body.dataset.parentOrigin = config.origin;
      frameDocument.body.dataset.autoRun = String(AUTO_RUN);

      const stylesheet = frameDocument.createElement("link");
      stylesheet.rel = "stylesheet";
      stylesheet.href = new URL("/fixture.css", ASSET_ORIGIN).href;
      const root = frameDocument.createElement("main");
      root.id = "frame-root";
      root.className = "frame-root";
      root.textContent = "프레임 fixture 초기화 중…";
      const script = frameDocument.createElement("script");
      script.src = new URL(
        `/fixture.js?parentOrigin=${parentParameter}${autoRunParameter}`,
        ASSET_ORIGIN
      ).href;
      frameDocument.head.append(stylesheet);
      frameDocument.body.replaceChildren(root, script);
    };
    if (aboutFrame.contentDocument?.body) {
      populateAboutDocument();
    } else {
      aboutFrame.addEventListener("load", populateAboutDocument, { once: true });
    }

    const srcdocFrame = document.getElementById("srcdoc-frame");
    srcdocFrame.srcdoc = embeddedFrameDocument("srcdoc", config.origin);

    const blobFrame = document.getElementById("blob-frame");
    const blobUrl = URL.createObjectURL(new Blob(
      [embeddedFrameDocument("blob", config.origin)],
      { type: "text/html" }
    ));
    blobFrame.src = blobUrl;
    window.addEventListener("unload", () => URL.revokeObjectURL(blobUrl), { once: true });
  }

  function installNativeFormFixtures() {
    const form = document.getElementById("native-form");
    if (!(form instanceof HTMLFormElement)) return;
    form.addEventListener("formdata", (event) => {
      const files = Array.from(event.formData.values()).filter((value) => value instanceof File);
      publishGeneralEvent({
        timestamp: new Date().toISOString(),
        location: "native form",
        eventType: "formdata",
        isTrusted: event.isTrusted,
        defaultPreventedAtArrival: event.defaultPrevented,
        files: describeFiles(files)
      });
    });
    document.getElementById("formdata-from-form").addEventListener("click", () => {
      uploadFormData(new FormData(form), "new-FormData-form");
    });
  }

  function clearResults() {
    const body = document.getElementById("event-log-body");
    const results = document.getElementById("upload-results");
    if (body) body.textContent = "";
    if (results) results.innerHTML = "<p>아직 업로드 결과 없음</p>";
  }

  function recordFormdataProbe(source, formData, fileInput, fileField) {
    const entries = Array.from(formData.entries());
    const expectedFiles = expectedSelections.get(fileInput) || [];
    const fileEntries = entries.slice(1, -1);
    const passed =
      entries.length === 5 &&
      entries[0][0] === "duplicate-note" && entries[0][1] === "before" &&
      entries[4][0] === "duplicate-note" && entries[4][1] === "after" &&
      fileEntries.length === expectedFiles.length &&
      fileEntries.every(([name, file], index) =>
        name === fileField &&
        file instanceof File &&
        file.name === expectedFiles[index].name.normalize("NFC") &&
        file.size === expectedFiles[index].size &&
        file.type === expectedFiles[index].type &&
        file.lastModified === expectedFiles[index].lastModified
      );
    formdataProbeChecks.push({ source, passed, entryNames: entries.map(([name]) => name) });
  }

  function appendFormdataProbeControls(form, input) {
    const before = document.createElement("input");
    before.name = "duplicate-note";
    before.value = "before";
    const after = document.createElement("input");
    after.name = "duplicate-note";
    after.value = "after";
    form.append(before, input, after);
  }

  async function runFormdataEventProbe() {
    const form = document.createElement("form");
    const input = document.createElement("input");
    input.type = "file";
    input.name = "formdata-event-only";
    input.multiple = true;
    form.hidden = true;
    appendFormdataProbeControls(form, input);
    document.body.append(form);
    try {
      // Deliberately skip input/change. This isolates the formdata-event safety net
      // from the standard file-input listener.
      setFiles(input, makeSyntheticFiles("multiple"));
      const formData = new FormData(form);
      recordFormdataProbe(
        "autorun-formdata-event-only",
        formData,
        input,
        "formdata-event-only"
      );
      await uploadFormData(formData, "autorun-formdata-event-only");
    } finally {
      form.remove();
    }
  }

  function summarizeInput(label, input) {
    const files = Array.from(input?.files || []);
    const actual = files.map(describeFile);
    const expected = input ? (expectedSelections.get(input) || []) : [];
    const observations = input ? (eventObservations.get(input) || []) : [];
    const counts = input ? (eventCounts.get(input) || { input: 0, change: 0 }) : { input: 0, change: 0 };
    return {
      label,
      fileCount: files.length,
      filenames: files.map((file) => file.name),
      allNFC: files.length > 0 && files.every((file) => file.name.normalize("NFC") === file.name),
      metadataAndOrderPreserved:
        actual.length === expected.length && actual.every((file, index) =>
          file.name === expected[index].name.normalize("NFC") &&
          file.size === expected[index].size &&
          file.type === expected[index].type &&
          file.lastModified === expected[index].lastModified
        ),
      originalEventsObserved:
        observations.length === 2 && observations.every((event) =>
          event.fixtureOriginalEvent === true &&
          event.defaultPreventedAtArrival === false
        ),
      inputEvents: counts.input || 0,
      changeEvents: counts.change || 0
    };
  }

  function inspectPatchedApiCompatibility() {
    function throws(action) {
      try {
        action();
        return false;
      } catch (_error) {
        return true;
      }
    }

    const append = FormData.prototype.append;
    const set = FormData.prototype.set;
    const attachShadow = Element.prototype.attachShadow;
    const shapePreserved =
      append.name === "append" && append.length === 2 &&
      set.name === "set" && set.length === 2 &&
      attachShadow.name === "attachShadow" && attachShadow.length === 1 &&
      throws(() => Reflect.construct(append, [])) &&
      throws(() => Reflect.construct(set, [])) &&
      throws(() => Reflect.construct(attachShadow, []));
    const illegalReceiversPreserved =
      throws(() => Reflect.apply(append, {}, ["field", "value"])) &&
      throws(() => Reflect.apply(set, {}, ["field", "value"])) &&
      throws(() => Reflect.apply(attachShadow, {}, [{ mode: "open" }]));

    const stringFormData = new FormData();
    const appendReturn = stringFormData.append("duplicate", "first");
    stringFormData.append("duplicate", "second");
    const setReturn = stringFormData.set("duplicate", "final");
    const setSemanticsPreserved =
      appendReturn === undefined &&
      setReturn === undefined &&
      stringFormData.getAll("duplicate").length === 1 &&
      stringFormData.get("duplicate") === "final";

    const blobFormData = new FormData();
    const blob = new Blob(["blob file\n"], { type: "text/plain" });
    blobFormData.append("append-blob", blob, NFD_NAME);
    blobFormData.set("set-blob", blob, NFD_NAME);
    const appendBlob = blobFormData.get("append-blob");
    const setBlob = blobFormData.get("set-blob");
    const blobFilenameOverloadsNormalized = [appendBlob, setBlob].every((file) =>
      file instanceof File &&
      file.name === NFC_NAME &&
      file.size === blob.size &&
      file.type === blob.type
    );

    const host = document.createElement("div");
    let root = null;
    try {
      root = Reflect.apply(attachShadow, host, [{ mode: "open" }]);
    } catch (_error) {
      // Reflected in attachShadowSemanticsPreserved below.
    }
    const attachShadowSemanticsPreserved =
      root instanceof ShadowRoot &&
      host.shadowRoot === root &&
      throws(() => Reflect.apply(attachShadow, host, [{ mode: "open" }]));

    const checks = {
      shapePreserved,
      illegalReceiversPreserved,
      setSemanticsPreserved,
      blobFilenameOverloadsNormalized,
      attachShadowSemanticsPreserved
    };
    return {
      passed: Object.values(checks).every(Boolean),
      checks
    };
  }

  function renderAutoRunSummary(startedAt, expectedSources, stability = null) {
    const resultArticles = Array.from(document.querySelectorAll("#upload-results article"));
    const uploads = resultArticles.map((article) => {
      let payload = { ok: false, error: "응답 JSON을 읽지 못했습니다." };
      try {
        payload = JSON.parse(article.querySelector("pre")?.textContent || "{}");
      } catch (_error) {
        // The failure is represented in the summary below.
      }
      return { isError: article.classList.contains("error"), payload };
    });
    const receivedSources = new Set(uploads.map(({ payload }) => payload.source).filter(Boolean));
    const waitingForUploads = expectedSources.some((source) => !receivedSources.has(source));
    const now = performance.now();
    const activitySignature = [
      resultArticles.length,
      document.querySelectorAll("#event-log-body tr").length,
      receivedFrameEvents.length,
      customTransferEvents.length,
      formdataProbeChecks.length
    ].join(":");
    const stableState = stability || { signature: activitySignature, since: now };
    if (stableState.signature !== activitySignature) {
      stableState.signature = activitySignature;
      stableState.since = now;
    }
    const elapsed = now - startedAt;
    const waitingWithinDeadline =
      waitingForUploads && elapsed < AUTO_RUN_UPLOAD_TIMEOUT_MS;
    const settlingAfterCompletion =
      !waitingForUploads &&
      now - stableState.since < AUTO_RUN_QUIESCENCE_MS &&
      elapsed < AUTO_RUN_HARD_TIMEOUT_MS;
    if (waitingWithinDeadline || settlingAfterCompletion) {
      window.setTimeout(
        () => renderAutoRunSummary(startedAt, expectedSources, stableState),
        100
      );
      return;
    }

    const inputChecks = [
      summarizeInput("standard", document.getElementById("standard-input")),
      summarizeInput("multiple", document.getElementById("multiple-input")),
      summarizeInput("native-form", document.getElementById("native-form-input")),
      summarizeInput("programmatic", document.getElementById("programmatic-input")),
      summarizeInput("dynamic", document.getElementById("dynamic-input")),
      summarizeInput("open-shadow", autoRunInputs.get("open-shadow")),
      summarizeInput("closed-shadow", autoRunInputs.get("closed-shadow"))
    ];
    const folderInput = document.getElementById("folder-input");
    const folderFiles = Array.from(folderInput?.files || []);
    const actualFolderFiles = folderFiles.map(describeFile);
    const expectedFolderFiles = folderInput ? (expectedSelections.get(folderInput) || []) : [];
    const folderCounts = folderInput ? (eventCounts.get(folderInput) || {}) : {};
    const folderObservations = folderInput ? (eventObservations.get(folderInput) || []) : [];
    const folderSkipped =
      folderFiles.length > 0 &&
      folderFiles.some((file) => file.name.normalize("NFC") !== file.name) &&
      folderFiles.every((file) => Boolean(file.webkitRelativePath));
    const folderMetadataPreserved =
      actualFolderFiles.length === expectedFolderFiles.length &&
      actualFolderFiles.every((file, index) =>
        file.name === expectedFolderFiles[index].name &&
        file.size === expectedFolderFiles[index].size &&
        file.type === expectedFolderFiles[index].type &&
        file.lastModified === expectedFolderFiles[index].lastModified &&
        file.relativePath === expectedFolderFiles[index].relativePath
      );

    const eventRows = Array.from(document.querySelectorAll("#event-log-body tr"));
    const frameReadyKinds = new Set(
      eventRows
        .filter((row) => row.cells[2]?.textContent === "frame-ready")
        .map((row) => row.cells[1]?.textContent)
    );
    const frameFileEvents = eventRows.filter((row) =>
      row.cells[1]?.textContent.includes("›") &&
      (row.cells[2]?.textContent === "input" || row.cells[2]?.textContent === "change")
    );
    const expectedFrameFiles = {
      "frame 표준 input": [
        { name: NFC_NAME, size: 19, type: "text/plain" }
      ],
      "frame multiple input": [
        { name: NFC_NAME, size: 19, type: "text/plain" },
        { name: NFC_NAME, size: 19, type: "text/plain" },
        { name: `  ${NFC_NAME}  `, size: 32, type: "text/plain" }
      ]
    };
    const frameChecks = FRAME_KINDS.map((kind) => {
      const events = receivedFrameEvents.filter((event) => event.frameKind === kind);
      const checks = [];
      for (const location of Object.keys(expectedFrameFiles)) {
        for (const eventType of ["input", "change"]) {
          const matching = events.filter((event) =>
            event.location === location && event.eventType === eventType
          );
          const event = matching[0];
          const expectedFiles = expectedFrameFiles[location];
          const filesMatch =
            Array.isArray(event?.files) &&
            event.files.length === expectedFiles.length &&
            event.files.every((file, index) =>
              file.name === expectedFiles[index].name &&
              file.size === expectedFiles[index].size &&
              file.type === expectedFiles[index].type &&
              file.isNFC === true
            );
          checks.push({
            location,
            eventType,
            count: matching.length,
            passed:
              matching.length === 1 &&
              event.fixtureOriginalEvent === true &&
              event.defaultPreventedAtArrival === false &&
              filesMatch
          });
        }
      }
      return {
        kind,
        eventCount: events.length,
        passed: events.length === 4 && checks.every((check) => check.passed),
        checks
      };
    });
    const uploadFiles = uploads.flatMap(({ payload }) => Array.isArray(payload.files) ? payload.files : []);
    const expectedMultipartFiles = [
      {
        filename: NFC_NAME,
        size: 19,
        sha256: "997f225b818ef1f05f287fd5e65f27df035788b22095cd0b4280e6c02ad2e892",
        type: "text/plain"
      },
      {
        filename: NFC_NAME,
        size: 19,
        sha256: "6ba21dd1e4f78c336b54e80c2f134b64e1c3152de580e7ccb79638a917bdc40c",
        type: "text/plain"
      },
      {
        filename: `  ${NFC_NAME}  `,
        size: 32,
        sha256: "dfaa6eab170e6514d23665c7ce1a1c3af2541ef4f2823815ae64a691a4687259",
        type: "text/plain"
      }
    ];
    function expectedMultipartFields(source) {
      if (source === "new-FormData-form" || source === "native-form") {
        return ["attachments", "attachments", "attachments"];
      }
      if (source === "autorun-formdata-event-only") {
        return ["formdata-event-only", "formdata-event-only", "formdata-event-only"];
      }
      if (source?.startsWith("shadow-")) {
        return [
          "shadow-formdata-event-only",
          "shadow-formdata-event-only",
          "shadow-formdata-event-only"
        ];
      }
      if (source?.includes("-set-")) return ["file-0", "file-1", "file-2"];
      return ["files", "files", "files"];
    }
    const multipartMetadataAndOrderPreserved = uploads.every(({ payload }) =>
      payload.fileCount === expectedMultipartFiles.length &&
      Array.isArray(payload.files) &&
      payload.files.length === expectedMultipartFiles.length &&
      payload.files.every((file, index) => {
        const expected = expectedMultipartFiles[index];
        const expectedFields = expectedMultipartFields(payload.source);
        return file.filename === expected.filename &&
          file.field === expectedFields[index] &&
          file.size === expected.size &&
          file.sha256 === expected.sha256 &&
          file.type === expected.type;
      })
    );
    const apiCompatibility = inspectPatchedApiCompatibility();

    const assertions = {
      standardInputsNormalized:
        inputChecks.every((check) => check.allNFC && check.metadataAndOrderPreserved),
      originalEventsPreservedOnce: inputChecks.every(
        (check) =>
          check.inputEvents === 1 &&
          check.changeEvents === 1 &&
          check.originalEventsObserved
      ),
      directoryUploadFailedOpen:
        folderSkipped &&
        folderMetadataPreserved &&
        folderCounts.input === 1 &&
        folderCounts.change === 1 &&
        folderObservations.length === 2 &&
        folderObservations.every((event) =>
          event.fixtureOriginalEvent === true && event.defaultPreventedAtArrival === false
        ),
      allFrameTypesReady: frameReadyKinds.size === 6,
      allFrameFileEventsObserved: frameChecks.every((check) => check.passed),
      allExpectedUploadsReceived: !waitingForUploads,
      uploadResponsesSuccessful:
        uploads.length === expectedSources.length && uploads.every(({ isError, payload }) => !isError && payload.ok === true),
      multipartFilenamesNormalized:
        uploadFiles.length > 0 && uploadFiles.every((file) => file.isNFC === true),
      multipartMetadataAndOrderPreserved,
      customDropPasteEventsPreserved:
        customTransferEvents.length === 2 &&
        customTransferEvents.every((event) =>
          event.defaultPreventedAtArrival === false &&
          event.isTrusted === false &&
          event.files.length === 3 &&
          event.files.every((file, index) => {
            const expectedNames = [NFD_NAME, NFC_NAME, `  ${NFD_NAME}  `];
            const expectedSizes = [19, 19, 32];
            return file.name === expectedNames[index] &&
              file.size === expectedSizes[index] &&
              file.type === "text/plain";
          })
        ),
      patchedApiCompatibility: apiCompatibility.passed,
      formdataTextDuplicatesAndOrderPreserved:
        formdataProbeChecks.length === 3 && formdataProbeChecks.every((check) => check.passed)
    };
    const failedAssertions = Object.entries(assertions)
      .filter(([, passed]) => !passed)
      .map(([name]) => name);
    const summary = {
      status: failedAssertions.length ? "FAIL" : "PASS",
      assertions,
      failedAssertions,
      inputChecks,
      folderCheck: {
        fileCount: folderFiles.length,
        skipped: folderSkipped,
        metadataAndOrderPreserved: folderMetadataPreserved,
        filenames: folderFiles.map((file) => file.name),
        relativePaths: folderFiles.map((file) => file.webkitRelativePath)
      },
      apiCompatibility,
      formdataProbeChecks,
      frameReadyKinds: Array.from(frameReadyKinds).sort(),
      frameFileEventCount: frameFileEvents.length,
      frameChecks,
      expectedUploadCount: expectedSources.length,
      receivedUploadCount: uploads.length,
      receivedSources: Array.from(receivedSources).sort(),
      uploadedFileCount: uploadFiles.length
    };
    let output = document.getElementById("autorun-summary");
    if (!output) {
      output = document.createElement("pre");
      output.id = "autorun-summary";
      document.body.prepend(output);
    }
    output.textContent = JSON.stringify(summary, null, 2);
    document.documentElement.dataset.autorunResult = summary.status;
    document.body.dataset.autorunState = "complete";
  }

  function runSyntheticTransferTests() {
    const dropTransfer = new DataTransfer();
    makeSyntheticFiles("multiple").forEach((file) => dropTransfer.items.add(file));
    const dropEvent = new DragEvent("drop", {
      bubbles: true,
      cancelable: true,
      composed: true,
      dataTransfer: dropTransfer
    });
    if (!dropEvent.dataTransfer) {
      Object.defineProperty(dropEvent, "dataTransfer", { value: dropTransfer });
    }
    document.getElementById("drop-zone").dispatchEvent(dropEvent);
    document.getElementById("upload-dropped-files").click();

    const pasteTransfer = new DataTransfer();
    makeSyntheticFiles("multiple").forEach((file) => pasteTransfer.items.add(file));
    let pasteEvent;
    try {
      pasteEvent = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        composed: true,
        clipboardData: pasteTransfer
      });
    } catch (_error) {
      pasteEvent = new Event("paste", { bubbles: true, cancelable: true, composed: true });
    }
    if (!pasteEvent.clipboardData) {
      Object.defineProperty(pasteEvent, "clipboardData", { value: pasteTransfer });
    }
    document.getElementById("paste-zone").dispatchEvent(pasteEvent);
    document.getElementById("upload-pasted-files").click();
  }

  function runTopAutoTests() {
    const expectedSources = [
      "new-FormData-form",
      "native-form",
      "autorun-formdata-event-only",
      "index-top-append-selected",
      "index-top-set-selected",
      "index-top-append-synthetic",
      "index-top-set-synthetic",
      "index-top-append-explicit-synthetic",
      "index-top-set-explicit-synthetic",
      "shadow-open-formdata-event-only",
      "shadow-closed-formdata-event-only",
      "custom-drop-captured-files",
      "custom-paste-captured-files",
      ...FRAME_KINDS.map((kind) => `frame-${kind}-direct-append`)
    ];
    document.body.dataset.autorunState = "running";
    document.querySelectorAll("button[data-seed-target]").forEach((button) => button.click());
    document.getElementById("create-dynamic-input").click();
    document.getElementById("formdata-from-form").click();
    document.getElementById("native-form").requestSubmit();
    document.querySelectorAll("button[data-programmatic-upload]").forEach((button) => button.click());
    runSyntheticTransferTests();
    runFormdataEventProbe();
    renderAutoRunSummary(performance.now(), expectedSources);
  }

  function initializeIndex() {
    frameKind = "top";
    installInputObservers(document, "top document");
    installAllSeedButtons();
    document.getElementById("create-dynamic-input").addEventListener("click", createDynamicInput);
    document.querySelectorAll("button[data-programmatic-upload]").forEach((button) => {
      button.addEventListener("click", () => {
        runProgrammaticUpload(button.dataset.programmaticUpload, document.getElementById("programmatic-input"));
      });
    });
    createShadowFixture("open-shadow-host", "open");
    createShadowFixture("closed-shadow-host", "closed");
    installDropPasteFixtures();
    installNativeFormFixtures();
    installMessageReceiver();
    document.getElementById("clear-results").addEventListener("click", clearResults);
    initializeFrameMatrix();
    if (AUTO_RUN) window.setTimeout(runTopAutoTests, 0);
  }

  function renderFrameFixture() {
    const query = new URLSearchParams(location.search);
    frameKind = document.body.dataset.frameKind || query.get("kind") || "iframe";
    parentTargetOrigin = safeParentOrigin();
    const root = document.getElementById("frame-root");
    root.innerHTML = `
      <h1>${frameKind}</h1>
      <p class="frame-origin">URL=${location.href}<br>origin=${location.origin}<br>asset=${ASSET_ORIGIN}</p>
      <label>표준 파일 <input id="frame-standard-input" data-fixture-label="frame 표준 input" type="file"></label>
      <div class="actions"><button type="button" data-seed-target="frame-standard-input">합성 NFD 파일 넣기</button></div>
      <pre class="status" data-status-for="frame-standard-input">아직 이벤트 없음</pre>
      <label>multiple <input id="frame-multiple-input" data-fixture-label="frame multiple input" type="file" multiple></label>
      <div class="actions">
        <button type="button" data-seed-target="frame-multiple-input" data-seed-mode="multiple">합성 여러 파일 넣기</button>
        <button type="button" id="frame-direct-upload">직접 NFD FormData.append</button>
      </div>
      <pre class="status" data-status-for="frame-multiple-input">아직 이벤트 없음</pre>
      <pre id="frame-log" class="status frame-log">아직 이벤트 없음</pre>
      <pre id="frame-upload-result" class="status">아직 업로드 결과 없음</pre>`;

    installInputObservers(document, frameKind);
    installAllSeedButtons();
    document.getElementById("frame-direct-upload").addEventListener("click", () => {
      const formData = new FormData();
      appendFiles(formData, makeSyntheticFiles("multiple"), "append");
      uploadFormData(formData, `frame-${frameKind}-direct-append`);
    });
    if (AUTO_RUN) {
      document.querySelectorAll("button[data-seed-target]").forEach((button) => button.click());
      document.getElementById("frame-direct-upload").click();
    }
    postToFixtureParent("ready", {
      href: location.href,
      origin: location.origin,
      assetOrigin: ASSET_ORIGIN,
      parentMessagingEnabled: Boolean(parentTargetOrigin)
    });
  }

  if (PAGE_KIND === "index") {
    initializeIndex();
  } else {
    renderFrameFixture();
  }
})();

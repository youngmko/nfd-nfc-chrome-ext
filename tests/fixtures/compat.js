(() => {
  'use strict';

  const QUERY = new URLSearchParams(location.search);
  const AUTO_RUN = QUERY.get('autorun') === '1';
  const SITE_COMPAT = QUERY.get('siteCompat') === 'chat' ? 'chat' : 'gmail';
  const FRAME_COMPAT_NAME = `nfc-${SITE_COMPAT}-compat-fixture`;
  const NFD_NAME = '\u1112\u1161\u11ab\u1100\u1173\u11af-\u1110\u1166\u1109\u1173\u1110\u1173.txt';
  const NFC_NAME = NFD_NAME.normalize('NFC');
  const FIXED_LAST_MODIFIED = 1700000100000;
  const eventRecords = new Map();
  const dispatchOutcomes = new Map();
  const originalEvents = new WeakSet();
  const eventIds = new WeakMap();
  const fileIds = new WeakMap();
  let nextEventId = 0;
  let nextFileId = 0;
  let runSequence = 0;

  const INPUT_KEYS = Object.freeze({
    'change-input': 'change',
    'change-only-input': 'change-only',
    'drop-input': 'drop',
    'paste-input': 'paste',
    'other-compose-input': 'other-compose-input',
    'nfc-input': 'nfc-input',
    'nfc-picker-input': 'nfc-picker',
    'non-file-input': 'non-file-input',
    'text-paste-input': 'text-paste-input',
    'directory-input': 'directory-input',
    'ambiguous-input-a': 'ambiguous-input-a',
    'ambiguous-input-b': 'ambiguous-input-b'
  });
  const DROP_KEYS = Object.freeze({
    'drop-zone': 'raw-drop',
    'nfc-zone': 'nfc-drop',
    'non-file-zone': 'non-file-drop',
    'directory-zone': 'directory-drop',
    'ambiguous-zone': 'ambiguous-drop'
  });
  const PASTE_KEYS = Object.freeze({
    'paste-zone': 'raw-paste',
    'text-paste-zone': 'text-paste'
  });

  function eventId(event) {
    if (!eventIds.has(event)) eventIds.set(event, ++nextEventId);
    return eventIds.get(event);
  }

  function fileId(file) {
    if (!fileIds.has(file)) fileIds.set(file, ++nextFileId);
    return fileIds.get(file);
  }

  function makeFiles({ normalized = false } = {}) {
    const firstName = normalized ? NFC_NAME : NFD_NAME;
    return [
      new File(['gmail ingress NFD\n'], firstName, {
        type: 'text/plain',
        lastModified: FIXED_LAST_MODIFIED + 1
      }),
      new File(['gmail ingress NFC\n'], NFC_NAME, {
        type: 'text/plain',
        lastModified: FIXED_LAST_MODIFIED + 2
      }),
      new File(['gmail ingress spaces\n'], `  ${firstName}  `, {
        type: 'text/plain',
        lastModified: FIXED_LAST_MODIFIED + 3
      })
    ];
  }

  function describe(files) {
    return Array.from(files || [], (file) => ({
      id: fileId(file),
      name: file.name,
      size: file.size,
      type: file.type,
      lastModified: file.lastModified,
      relativePath: file.webkitRelativePath || ''
    }));
  }

  function normalizedDescription(files) {
    return describe(files).map((file) => ({
      ...file,
      name: file.name.normalize('NFC'),
      relativePath: ''
    }));
  }

  function metadataMatches(actual, expected) {
    return actual.length === expected.length && actual.every((file, index) =>
      file.name === expected[index].name &&
      file.size === expected[index].size &&
      file.type === expected[index].type &&
      file.lastModified === expected[index].lastModified &&
      file.relativePath === expected[index].relativePath
    );
  }

  function identityAndMetadataMatch(actual, expected) {
    return metadataMatches(actual, expected) && actual.every(
      (file, index) => file.id === expected[index].id
    );
  }

  function transferText(event) {
    try {
      if (event.dataTransfer) return event.dataTransfer.getData('text/plain');
      if (event.clipboardData) return event.clipboardData.getData('text/plain');
    } catch (_) {
      // Missing text is represented as an empty string.
    }
    return '';
  }

  function record(key, event, files = []) {
    const records = eventRecords.get(key) || [];
    records.push({
      eventId: eventId(event),
      type: event.type,
      original: originalEvents.has(event),
      defaultPrevented: event.defaultPrevented,
      text: transferText(event),
      files: describe(files)
    });
    eventRecords.set(key, records);
  }

  function snapshotBufferedRecords(entries, targetId) {
    return Array.from(entries || [])
      .filter((entry) => entry.targetId === targetId)
      .map((entry) => ({
        eventId: eventId(entry.event),
        type: entry.type,
        original: originalEvents.has(entry.event),
        defaultPrevented: entry.defaultPrevented,
        text: entry.text || '',
        files: describe(entry.files)
      }));
  }

  function earlyTopRecords(targetId) {
    return snapshotBufferedRecords(
      globalThis.__NFC_COMPAT_EARLY_EVENTS__,
      targetId
    );
  }

  function exactRecordSequence(actual, expected) {
    return actual.length === expected.length && actual.every((entry, index) => {
      const expectedEntry = expected[index];
      return entry.eventId === expectedEntry.eventId &&
        entry.type === expectedEntry.type &&
        entry.original === expectedEntry.original &&
        entry.defaultPrevented === expectedEntry.defaultPrevented &&
        entry.text === expectedEntry.text &&
        identityAndMetadataMatch(entry.files, expectedEntry.files);
    });
  }

  function observeAtWindowCapture(event) {
    const target = event.target;
    if ((event.type === 'input' || event.type === 'change') && target instanceof HTMLInputElement) {
      const key = INPUT_KEYS[target.id];
      if (key) record(key, event, target.files);
      return;
    }
    if (event.type === 'drop' && target instanceof Element) {
      const key = DROP_KEYS[target.id];
      if (key) record(key, event, event.dataTransfer?.files || []);
      return;
    }
    if (event.type === 'paste' && target instanceof Element) {
      const key = PASTE_KEYS[target.id];
      if (key) record(key, event, event.clipboardData?.files || []);
    }
  }

  function dataTransfer(files = []) {
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    return transfer;
  }

  function directoryDataTransfer() {
    const transfer = dataTransfer(makeFiles());
    const paths = [
      `\u1111\u1169\u11af\u1103\u1165/${NFD_NAME}`,
      `\u1111\u1169\u11af\u1103\u1165/${NFC_NAME}`,
      `\u1111\u1169\u11af\u1103\u1165/  ${NFD_NAME}  `
    ];
    Array.from(transfer.files).forEach((file, index) => {
      Object.defineProperty(file, 'webkitRelativePath', {
        configurable: true,
        value: paths[index]
      });
    });
    return transfer;
  }

  function assign(input, files) {
    input.files = dataTransfer(files).files;
  }

  function dragEvent(transfer) {
    const event = new DragEvent('drop', {
      bubbles: true,
      cancelable: true,
      composed: true,
      dataTransfer: transfer
    });
    if (!event.dataTransfer) {
      Object.defineProperty(event, 'dataTransfer', { value: transfer });
    }
    return event;
  }

  function pasteEvent(transfer) {
    let event;
    try {
      event = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        composed: true,
        clipboardData: transfer
      });
    } catch (_) {
      event = new Event('paste', { bubbles: true, cancelable: true, composed: true });
    }
    if (!event.clipboardData) {
      Object.defineProperty(event, 'clipboardData', { value: transfer });
    }
    return event;
  }

  function dispatchOriginal(key, target, event) {
    originalEvents.add(event);
    const returned = target.dispatchEvent(event);
    dispatchOutcomes.set(key, {
      eventId: eventId(event),
      returned,
      defaultPrevented: event.defaultPrevented
    });
    return event;
  }

  function exactReplay(records, expectedFiles, finalFiles) {
    return records.length === 2 &&
      records[0].type === 'input' &&
      records[1].type === 'change' &&
      records.every((entry) =>
        entry.original === false &&
        entry.defaultPrevented === false &&
        metadataMatches(entry.files, expectedFiles)
      ) &&
      identityAndMetadataMatch(records[1].files, records[0].files) &&
      identityAndMetadataMatch(finalFiles, records[0].files);
  }

  function exactPickerDelivery(
    records,
    expectedFiles,
    inputOutcome,
    changeOutcome,
    finalFiles
  ) {
    return Boolean(inputOutcome) &&
      Boolean(changeOutcome) &&
      records.length === 2 &&
      records[0].type === 'input' &&
      records[0].eventId === inputOutcome.eventId &&
      records[0].original === true &&
      records[1].type === 'change' &&
      records[1].eventId !== changeOutcome.eventId &&
      records[1].original === false &&
      records.every((entry) =>
        entry.defaultPrevented === false &&
        metadataMatches(entry.files, expectedFiles)
      ) &&
      identityAndMetadataMatch(records[1].files, records[0].files) &&
      identityAndMetadataMatch(finalFiles, records[0].files) &&
      inputOutcome.returned === true &&
      inputOutcome.defaultPrevented === false &&
      changeOutcome.returned === true &&
      changeOutcome.defaultPrevented === false;
  }

  function exactOriginalInputChange(
    records,
    expectedFiles,
    inputOutcome,
    changeOutcome,
    finalFiles
  ) {
    return Boolean(inputOutcome) &&
      Boolean(changeOutcome) &&
      records.length === 2 &&
      records[0].type === 'input' &&
      records[0].eventId === inputOutcome.eventId &&
      records[1].type === 'change' &&
      records[1].eventId === changeOutcome.eventId &&
      records.every((entry) =>
        entry.original === true &&
        entry.defaultPrevented === false &&
        identityAndMetadataMatch(entry.files, expectedFiles)
      ) &&
      identityAndMetadataMatch(finalFiles, expectedFiles) &&
      inputOutcome.returned === true &&
      inputOutcome.defaultPrevented === false &&
      changeOutcome.returned === true &&
      changeOutcome.defaultPrevented === false;
  }

  function exactPassThrough(records, outcome, expectedFiles, expectedText = '') {
    return Boolean(outcome) &&
      records.length === 1 &&
      records[0].eventId === outcome.eventId &&
      records[0].original === true &&
      records[0].defaultPrevented === false &&
      records[0].text === expectedText &&
      identityAndMetadataMatch(records[0].files, expectedFiles) &&
      outcome.returned === true &&
      outcome.defaultPrevented === false;
  }

  function inputIsEmpty(id) {
    return document.getElementById(id).files.length === 0;
  }

  function waitForFrameLoad(frame) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('iframe load timeout')), 3000);
      frame.addEventListener('load', () => {
        clearTimeout(timeout);
        resolve();
      }, { once: true });
    });
  }

  function frameFiles(frameWindow) {
    return [
      new frameWindow.File(['gmail ingress NFD\n'], NFD_NAME, {
        type: 'text/plain',
        lastModified: FIXED_LAST_MODIFIED + 1
      }),
      new frameWindow.File(['gmail ingress NFC\n'], NFC_NAME, {
        type: 'text/plain',
        lastModified: FIXED_LAST_MODIFIED + 2
      }),
      new frameWindow.File(['gmail ingress spaces\n'], `  ${NFD_NAME}  `, {
        type: 'text/plain',
        lastModified: FIXED_LAST_MODIFIED + 3
      })
    ];
  }

  function inheritedFrameMarkup() {
    return [
      '<!doctype html><meta charset="utf-8">',
      '<script>',
      'window.__NFC_COMPAT_FRAME_EARLY_EVENTS__ = [];',
      "for (const type of ['input', 'change']) {",
      '  window.addEventListener(type, (event) => {',
      '    window.__NFC_COMPAT_FRAME_EARLY_EVENTS__.push({',
      '      event,',
      '      type: event.type,',
      "      targetId: event.target instanceof Element ? event.target.id : '',",
      '      defaultPrevented: event.defaultPrevented,',
      '      files: event.target instanceof HTMLInputElement',
      '        ? Array.from(event.target.files || [])',
      '        : [],',
      "      text: ''",
      '    });',
      '  }, true);',
      '}',
      '<\/script>',
      '<input id="compat-frame-input" type="file" multiple>'
    ].join('');
  }

  async function runInheritedFrameCase(kind) {
    const host = document.getElementById('compat-frame-host');
    const frame = document.createElement('iframe');
    frame.name = FRAME_COMPAT_NAME;
    frame.title = `${kind} ${SITE_COMPAT} ingress fixture`;
    let blobUrl = null;

    if (kind === 'about-blank') {
      frame.src = 'about:blank';
    } else if (kind === 'srcdoc') {
      frame.srcdoc = inheritedFrameMarkup();
    } else {
      blobUrl = URL.createObjectURL(new Blob([inheritedFrameMarkup()], {
        type: 'text/html'
      }));
      frame.src = blobUrl;
    }

    try {
      const loaded = waitForFrameLoad(frame);
      host.append(frame);
      await loaded;

      const frameWindow = frame.contentWindow;
      const frameDocument = frame.contentDocument;
      if (!frameWindow || !frameDocument) throw new Error('iframe is inaccessible');

      let input = frameDocument.getElementById('compat-frame-input');
      if (!input) {
        input = frameDocument.createElement('input');
        input.id = 'compat-frame-input';
        input.type = 'file';
        input.multiple = true;
        (frameDocument.body || frameDocument.documentElement).append(input);
      }

      const key = `frame-${kind}`;
      frameWindow.addEventListener('input', (event) => record(key, event, input.files), true);
      frameWindow.addEventListener('change', (event) => record(key, event, input.files), true);

      const files = frameFiles(frameWindow);
      const expectedFiles = normalizedDescription(files);
      const transfer = new frameWindow.DataTransfer();
      for (const file of files) transfer.items.add(file);
      input.files = transfer.files;

      dispatchOriginal(
        `${key}-native-input`,
        input,
        new frameWindow.Event('input', { bubbles: true })
      );
      dispatchOriginal(
        `${key}-native-change`,
        input,
        new frameWindow.Event('change', { bubbles: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 50));

      const records = eventRecords.get(key) || [];
      const earlyRecords = snapshotBufferedRecords(
        frameWindow.__NFC_COMPAT_FRAME_EARLY_EVENTS__,
        'compat-frame-input'
      );
      const finalFiles = describe(input.files);
      const latePassed = exactPickerDelivery(
        records,
        expectedFiles,
        dispatchOutcomes.get(`${key}-native-input`),
        dispatchOutcomes.get(`${key}-native-change`),
        finalFiles
      );
      const earlyPassed = kind === 'about-blank' || (
        exactPickerDelivery(
          earlyRecords,
          expectedFiles,
          dispatchOutcomes.get(`${key}-native-input`),
          dispatchOutcomes.get(`${key}-native-change`),
          finalFiles
        ) && exactRecordSequence(earlyRecords, records)
      );
      return {
        kind,
        passed: latePassed && earlyPassed,
        latePassed,
        earlyPassed,
        records,
        earlyRecords
      };
    } catch (error) {
      return {
        kind,
        passed: false,
        error: String(error)
      };
    } finally {
      frame.remove();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    }
  }

  async function runInheritedFrameTests() {
    const checks = [];
    for (const kind of ['about-blank', 'srcdoc', 'blob']) {
      checks.push(await runInheritedFrameCase(kind));
    }
    return checks;
  }

  async function runScopedNoInputCase() {
    const host = document.getElementById('compat-frame-host');
    const frame = document.createElement('iframe');
    frame.name = FRAME_COMPAT_NAME;
    frame.title = 'scoped no-input fail-open fixture';
    frame.srcdoc = [
      '<!doctype html><meta charset="utf-8">',
      '<main id="thread-container" role="dialog">',
      '  <section role="dialog"><div id="target">drop target without input</div></section>',
      '  <section role="dialog"><input id="other-input" type="file" multiple></section>',
      '</main>'
    ].join('');
    const key = 'scoped-no-input-drop';

    try {
      const loaded = waitForFrameLoad(frame);
      host.append(frame);
      await loaded;

      const frameWindow = frame.contentWindow;
      const frameDocument = frame.contentDocument;
      if (!frameWindow || !frameDocument) throw new Error('iframe is inaccessible');

      const target = frameDocument.getElementById('target');
      const otherInput = frameDocument.getElementById('other-input');
      if (!target || !otherInput) throw new Error('fixture elements are missing');

      frameWindow.addEventListener('drop', (event) => {
        record(key, event, event.dataTransfer?.files || []);
      }, true);

      const files = frameFiles(frameWindow);
      const transfer = new frameWindow.DataTransfer();
      for (const file of files) transfer.items.add(file);
      const expectedFiles = describe(transfer.files);
      const event = new frameWindow.DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        composed: true,
        dataTransfer: transfer
      });
      if (!event.dataTransfer) {
        Object.defineProperty(event, 'dataTransfer', { value: transfer });
      }
      dispatchOriginal(key, target, event);
      await new Promise((resolve) => setTimeout(resolve, 50));

      const records = eventRecords.get(key) || [];
      return {
        passed:
          exactPassThrough(
            records,
            dispatchOutcomes.get(key),
            expectedFiles
          ) && otherInput.files.length === 0,
        records,
        outcome: dispatchOutcomes.get(key),
        otherInputFiles: describe(otherInput.files)
      };
    } catch (error) {
      return {
        passed: false,
        error: String(error)
      };
    } finally {
      frame.remove();
    }
  }

  async function runChatSiblingInputCase() {
    if (SITE_COMPAT !== 'chat') return { passed: true, skipped: true };

    const host = document.getElementById('compat-frame-host');
    const frame = document.createElement('iframe');
    frame.name = FRAME_COMPAT_NAME;
    frame.title = 'Chat sibling file input fixture';
    frame.srcdoc = [
      '<!doctype html><meta charset="utf-8">',
      '<section id="chat-pane">',
      '  <div aria-label="Message"><div id="chat-target" role="textbox"></div></div>',
      '  <input id="chat-file-input" type="file" multiple>',
      '</section>'
    ].join('');
    const inputKey = 'chat-sibling-input';
    const dropKey = 'chat-sibling-drop';
    const rawDropKey = 'chat-sibling-raw-drop';

    try {
      const loaded = waitForFrameLoad(frame);
      host.append(frame);
      await loaded;

      const frameWindow = frame.contentWindow;
      const frameDocument = frame.contentDocument;
      if (!frameWindow || !frameDocument) throw new Error('iframe is inaccessible');

      const target = frameDocument.getElementById('chat-target');
      const input = frameDocument.getElementById('chat-file-input');
      if (!target || !input) throw new Error('fixture elements are missing');

      frameWindow.addEventListener('input', (event) => {
        if (event.target === input) record(inputKey, event, input.files);
      }, true);
      frameWindow.addEventListener('change', (event) => {
        if (event.target === input) record(inputKey, event, input.files);
      }, true);
      frameWindow.addEventListener('drop', (event) => {
        if (event.target === target) {
          record(rawDropKey, event, event.dataTransfer?.files || []);
        }
      }, true);

      const files = frameFiles(frameWindow);
      const expectedFiles = normalizedDescription(files);
      const transfer = new frameWindow.DataTransfer();
      for (const file of files) transfer.items.add(file);
      const event = new frameWindow.DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        composed: true,
        dataTransfer: transfer
      });
      if (!event.dataTransfer) {
        Object.defineProperty(event, 'dataTransfer', { value: transfer });
      }
      dispatchOriginal(dropKey, target, event);
      await new Promise((resolve) => setTimeout(resolve, 50));

      const inputRecords = eventRecords.get(inputKey) || [];
      const rawDropRecords = eventRecords.get(rawDropKey) || [];
      const outcome = dispatchOutcomes.get(dropKey);
      return {
        passed:
          exactReplay(inputRecords, expectedFiles, describe(input.files)) &&
          outcome?.returned === false &&
          outcome?.defaultPrevented === true &&
          rawDropRecords.length === 0,
        inputRecords,
        rawDropRecords,
        outcome
      };
    } catch (error) {
      return {
        passed: false,
        error: String(error)
      };
    } finally {
      frame.remove();
    }
  }

  function reset() {
    eventRecords.clear();
    dispatchOutcomes.clear();
    if (Array.isArray(globalThis.__NFC_COMPAT_EARLY_EVENTS__)) {
      globalThis.__NFC_COMPAT_EARLY_EVENTS__.length = 0;
    }
    for (const input of document.querySelectorAll('input[type="file"]')) {
      input.value = '';
    }
    document.documentElement.removeAttribute('data-autorun-result');
    document.body.dataset.autorunState = 'running';
  }

  async function run() {
    runSequence += 1;
    const currentRun = runSequence;
    reset();

    const changeInput = document.getElementById('change-input');
    const changeSource = makeFiles();
    const expectedChangeFiles = normalizedDescription(changeSource);
    assign(changeInput, changeSource);
    dispatchOriginal('native-input', changeInput, new Event('input', { bubbles: true }));
    dispatchOriginal('native-change', changeInput, new Event('change', { bubbles: true }));

    const changeOnlyInput = document.getElementById('change-only-input');
    const changeOnlySource = makeFiles();
    const expectedChangeOnlyFiles = normalizedDescription(changeOnlySource);
    assign(changeOnlyInput, changeOnlySource);
    dispatchOriginal(
      'native-change-only',
      changeOnlyInput,
      new Event('change', { bubbles: true })
    );

    const dropTransfer = dataTransfer(makeFiles());
    const expectedDropFiles = normalizedDescription(dropTransfer.files);
    dispatchOriginal(
      'nfd-drop',
      document.getElementById('drop-zone'),
      dragEvent(dropTransfer)
    );

    const pasteTransfer = dataTransfer(makeFiles());
    const expectedPasteFiles = normalizedDescription(pasteTransfer.files);
    dispatchOriginal(
      'nfd-paste',
      document.getElementById('paste-zone'),
      pasteEvent(pasteTransfer)
    );

    const nfcTransfer = dataTransfer(makeFiles({ normalized: true }));
    const expectedNfcPassThrough = describe(nfcTransfer.files);
    dispatchOriginal(
      'nfc-drop',
      document.getElementById('nfc-zone'),
      dragEvent(nfcTransfer)
    );

    const nfcPickerInput = document.getElementById('nfc-picker-input');
    const nfcPickerSource = makeFiles({ normalized: true });
    assign(nfcPickerInput, nfcPickerSource);
    const expectedNfcPickerFiles = describe(nfcPickerInput.files);
    dispatchOriginal(
      'nfc-picker-input',
      nfcPickerInput,
      new Event('input', { bubbles: true })
    );
    dispatchOriginal(
      'nfc-picker-change',
      nfcPickerInput,
      new Event('change', { bubbles: true })
    );

    const textTransfer = new DataTransfer();
    textTransfer.setData('text/plain', 'recipient-chip');
    dispatchOriginal(
      'non-file-drop',
      document.getElementById('non-file-zone'),
      dragEvent(textTransfer)
    );

    const textPasteTransfer = new DataTransfer();
    textPasteTransfer.setData('text/plain', 'ordinary pasted text');
    dispatchOriginal(
      'text-paste',
      document.getElementById('text-paste-zone'),
      pasteEvent(textPasteTransfer)
    );

    const directoryTransfer = directoryDataTransfer();
    const expectedDirectoryFiles = describe(directoryTransfer.files);
    dispatchOriginal(
      'directory-drop',
      document.getElementById('directory-zone'),
      dragEvent(directoryTransfer)
    );
    const directoryInput = document.getElementById('directory-input');
    assign(directoryInput, Array.from(directoryTransfer.files));
    const expectedDirectoryPickerFiles = describe(directoryInput.files);
    dispatchOriginal(
      'directory-picker-input',
      directoryInput,
      new Event('input', { bubbles: true })
    );
    dispatchOriginal(
      'directory-picker-change',
      directoryInput,
      new Event('change', { bubbles: true })
    );

    const ambiguousTransfer = dataTransfer(makeFiles());
    const expectedAmbiguousFiles = describe(ambiguousTransfer.files);
    dispatchOriginal(
      'ambiguous-drop',
      document.getElementById('ambiguous-zone'),
      dragEvent(ambiguousTransfer)
    );

    const frameChecks = await runInheritedFrameTests();
    const scopedNoInputCheck = await runScopedNoInputCase();
    const chatSiblingInputCheck = await runChatSiblingInputCase();

    await new Promise((resolve) => setTimeout(resolve, 300));
    if (currentRun !== runSequence) return;

    const changeRecords = eventRecords.get('change') || [];
    const changeOnlyRecords = eventRecords.get('change-only') || [];
    const dropRecords = eventRecords.get('drop') || [];
    const pasteRecords = eventRecords.get('paste') || [];
    const cleanupDropRecords = eventRecords.get('raw-drop') || [];
    const rawPasteRecords = eventRecords.get('raw-paste') || [];
    const nfcDropRecords = eventRecords.get('nfc-drop') || [];
    const nfcPickerRecords = eventRecords.get('nfc-picker') || [];
    const nonFileRecords = eventRecords.get('non-file-drop') || [];
    const textPasteRecords = eventRecords.get('text-paste') || [];
    const directoryRecords = eventRecords.get('directory-drop') || [];
    const directoryInputRecords = eventRecords.get('directory-input') || [];
    const ambiguousRecords = eventRecords.get('ambiguous-drop') || [];
    const earlyChangeRecords = earlyTopRecords('change-input');
    const earlyChangeOnlyRecords = earlyTopRecords('change-only-input');
    const earlyDropRecords = earlyTopRecords('drop-input');
    const earlyPasteRecords = earlyTopRecords('paste-input');
    const earlyRawDropRecords = earlyTopRecords('drop-zone');
    const earlyRawPasteRecords = earlyTopRecords('paste-zone');

    const assertions = {
      nativeInputPreservedChangeReplayedOnce: exactPickerDelivery(
        changeRecords,
        expectedChangeFiles,
        dispatchOutcomes.get('native-input'),
        dispatchOutcomes.get('native-change'),
        describe(changeInput.files)
      ),
      changeOnlyReplayedInputAndChange:
        exactReplay(
          changeOnlyRecords,
          expectedChangeOnlyFiles,
          describe(changeOnlyInput.files)
        ) &&
        dispatchOutcomes.get('native-change-only')?.returned === true &&
        dispatchOutcomes.get('native-change-only')?.defaultPrevented === false,
      dropReplayedThroughNearestInput: exactReplay(
        dropRecords,
        expectedDropFiles,
        describe(document.getElementById('drop-input').files)
      ),
      pasteReplayedThroughNearestInput: exactReplay(
        pasteRecords,
        expectedPasteFiles,
        describe(document.getElementById('paste-input').files)
      ),
      earliestWindowCaptureSeesSameIngress:
        exactRecordSequence(earlyChangeRecords, changeRecords) &&
        exactRecordSequence(earlyChangeOnlyRecords, changeOnlyRecords) &&
        exactRecordSequence(earlyDropRecords, dropRecords) &&
        exactRecordSequence(earlyPasteRecords, pasteRecords) &&
        exactRecordSequence(earlyRawDropRecords, cleanupDropRecords) &&
        exactRecordSequence(earlyRawPasteRecords, rawPasteRecords),
      originalIngressEventsBlocked:
        (dispatchOutcomes.get('nfd-drop')?.returned === false) &&
        (dispatchOutcomes.get('nfd-drop')?.defaultPrevented === true) &&
        (dispatchOutcomes.get('nfd-paste')?.returned === false) &&
        (dispatchOutcomes.get('nfd-paste')?.defaultPrevented === true) &&
        rawPasteRecords.length === 0,
      siteDropOverlayBehavior:
        SITE_COMPAT === 'gmail'
          ? cleanupDropRecords.length === 1 &&
            cleanupDropRecords[0].original === false &&
            cleanupDropRecords[0].files.length === 0
          : cleanupDropRecords.length === 0,
      nearestComposeOnly:
        inputIsEmpty('other-compose-input') &&
        filesMatchInput('drop-input', expectedDropFiles) &&
        filesMatchInput('paste-input', expectedPasteFiles),
      nfcDropPassedThrough: exactPassThrough(
        nfcDropRecords,
        dispatchOutcomes.get('nfc-drop'),
        expectedNfcPassThrough
      ) && inputIsEmpty('nfc-input') &&
        (eventRecords.get('nfc-input') || []).length === 0,
      nfcPickerPassedThrough: exactOriginalInputChange(
        nfcPickerRecords,
        expectedNfcPickerFiles,
        dispatchOutcomes.get('nfc-picker-input'),
        dispatchOutcomes.get('nfc-picker-change'),
        describe(nfcPickerInput.files)
      ),
      nonFileDropPassedThrough:
        exactPassThrough(
          nonFileRecords,
          dispatchOutcomes.get('non-file-drop'),
          [],
          'recipient-chip'
        ) && inputIsEmpty('non-file-input') &&
        (eventRecords.get('non-file-input') || []).length === 0,
      textPastePassedThrough:
        exactPassThrough(
          textPasteRecords,
          dispatchOutcomes.get('text-paste'),
          [],
          'ordinary pasted text'
        ) && inputIsEmpty('text-paste-input') &&
        (eventRecords.get('text-paste-input') || []).length === 0,
      directorySelectionFailedOpen:
        expectedDirectoryFiles.every((file) => file.relativePath.length > 0) &&
        exactPassThrough(
          directoryRecords,
          dispatchOutcomes.get('directory-drop'),
          expectedDirectoryFiles
        ) &&
        expectedDirectoryPickerFiles.every((file) => file.relativePath.length > 0) &&
        exactOriginalInputChange(
          directoryInputRecords,
          expectedDirectoryPickerFiles,
          dispatchOutcomes.get('directory-picker-input'),
          dispatchOutcomes.get('directory-picker-change'),
          describe(directoryInput.files)
        ),
      ambiguousInputFailedOpen:
        exactPassThrough(
          ambiguousRecords,
          dispatchOutcomes.get('ambiguous-drop'),
          expectedAmbiguousFiles
        ) &&
        inputIsEmpty('ambiguous-input-a') &&
        inputIsEmpty('ambiguous-input-b') &&
        (eventRecords.get('ambiguous-input-a') || []).length === 0 &&
        (eventRecords.get('ambiguous-input-b') || []).length === 0,
      scopedInputDoesNotCrossCompose: scopedNoInputCheck.passed,
      chatSiblingInputTopology: chatSiblingInputCheck.passed,
      inheritedFrameIngress:
        frameChecks.length === 3 && frameChecks.every((check) => check.passed)
    };
    const failedAssertions = Object.entries(assertions)
      .filter(([, passed]) => !passed)
      .map(([name]) => name);
    const summary = {
      status: failedAssertions.length === 0 ? 'PASS' : 'FAIL',
      siteCompat: SITE_COMPAT,
      assertions,
      failedAssertions,
      frameChecks,
      scopedNoInputCheck,
      chatSiblingInputCheck,
      outcomes: Object.fromEntries(dispatchOutcomes),
      records: Object.fromEntries(eventRecords)
    };

    document.getElementById('compat-summary').textContent = JSON.stringify(summary, null, 2);
    document.documentElement.dataset.autorunResult = summary.status;
    document.body.dataset.autorunState = 'complete';
  }

  function filesMatchInput(id, expectedFiles) {
    return metadataMatches(describe(document.getElementById(id).files), expectedFiles);
  }

  for (const type of ['input', 'change', 'drop', 'paste']) {
    window.addEventListener(type, observeAtWindowCapture, true);
  }
  document.getElementById('run-tests').addEventListener('click', run);
  if (AUTO_RUN) setTimeout(run, 0);
})();

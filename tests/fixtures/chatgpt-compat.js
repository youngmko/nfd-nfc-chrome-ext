(() => {
  'use strict';

  const AUTO_RUN = new URLSearchParams(location.search).get('autorun') === '1';
  const NFD_NAME = '\u1112\u1161\u11ab\u1100\u1173\u11af-\u1110\u1166\u1109\u1173\u1110\u1173.txt';
  const NFC_NAME = NFD_NAME.normalize('NFC');
  const PADDED_NFD_NAME = `  ${NFD_NAME}  `;
  const EARLY_RECORDS = globalThis.__NFC_CHATGPT_EARLY_DROPS__;
  const nativeDataTransferGetter = Object.getOwnPropertyDescriptor(
    DragEvent.prototype,
    'dataTransfer'
  ).get;
  const originalEvents = new WeakSet();
  const objectIds = new WeakMap();
  const targetRecords = new Map();
  const dispatchOutcomes = new Map();
  let nextObjectId = 1;
  let pendingConsumers = [];
  let runSequence = 0;

  function objectId(value) {
    if (!value || (typeof value !== 'object' && typeof value !== 'function')) {
      return null;
    }
    let id = objectIds.get(value);
    if (!id) {
      id = nextObjectId;
      nextObjectId += 1;
      objectIds.set(value, id);
    }
    return id;
  }

  function makeFiles({ normalized = false } = {}) {
    const firstName = normalized ? NFC_NAME : NFD_NAME;
    const thirdName = normalized ? `  ${NFC_NAME}  ` : PADDED_NFD_NAME;
    return [
      new File(['first-payload'], firstName, {
        type: 'text/plain',
        lastModified: 1700000000101
      }),
      new File(['second-payload'], NFC_NAME, {
        type: 'application/octet-stream',
        lastModified: 1700000000202
      }),
      new File(['third-payload'], thirdName, {
        type: 'text/plain',
        lastModified: 1700000000303
      })
    ];
  }

  function mixedTransfer(files) {
    const transfer = new DataTransfer();
    transfer.items.add(files[0]);
    transfer.items.add('chatgpt-drop-text', 'text/plain');
    transfer.items.add(files[1]);
    transfer.items.add('https://chatgpt.com/', 'text/uri-list');
    transfer.items.add(files[2]);
    // Constructed DataTransfer native setters ignore these values in Chromium,
    // so own values model the non-default state of a trusted OS drop.
    Object.defineProperty(transfer, 'dropEffect', {
      value: 'copy',
      configurable: true,
      enumerable: true,
      writable: true
    });
    Object.defineProperty(transfer, 'effectAllowed', {
      value: 'copy',
      configurable: true,
      enumerable: true,
      writable: true
    });
    return transfer;
  }

  function dragEvent(transfer) {
    const event = new DragEvent('drop', {
      bubbles: true,
      cancelable: true,
      composed: true,
      dataTransfer: transfer
    });
    if (!event.dataTransfer) {
      Object.defineProperty(event, 'dataTransfer', {
        value: transfer,
        configurable: true,
        enumerable: true
      });
    }
    return event;
  }

  function synchronousRecord(event) {
    const transfer = event.dataTransfer;
    return {
      event,
      defaultPrevented: event.defaultPrevented,
      transfer,
      files: Array.from(transfer?.files || []),
      items: Array.from(transfer?.items || []).map((item) => ({
        item,
        kind: item.kind,
        type: item.type,
        file: item.kind === 'file' ? item.getAsFile() : null
      }))
    };
  }

  async function fileSelectorLike(items) {
    const files = [];
    for (const item of items) {
      if (item.kind !== 'file') continue;

      const entry = typeof item.webkitGetAsEntry === 'function'
        ? item.webkitGetAsEntry()
        : null;
      if (entry?.isDirectory) throw new Error('Unexpected directory facade');

      let file = null;
      if (
        globalThis.isSecureContext &&
        typeof item.getAsFileSystemHandle === 'function'
      ) {
        const handle = await item.getAsFileSystemHandle();
        if (handle !== undefined) {
          if (!handle) throw new Error('DataTransferItem is not a file');
          file = await handle.getFile();
        }
      }

      if (!file) file = item.getAsFile();
      if (!file) throw new Error('DataTransferItem is not a file');
      files.push(file);
    }
    return files;
  }

  function consumeDrop(event) {
    const targetId = event.target instanceof Element ? event.target.id : '';
    const record = synchronousRecord(event);
    targetRecords.set(targetId, record);

    const consumer = fileSelectorLike(record.items.map((item) => item.item))
      .then((files) => {
        record.selectedFiles = files;
      })
      .catch((error) => {
        record.consumerError = String(error);
        record.selectedFiles = [];
      });
    pendingConsumers.push(consumer);

    // ChatGPT-style drop handlers prevent browser navigation after capturing
    // the files. Other cases stay untouched so fail-open is observable.
    if (targetId === 'nfd-zone') event.preventDefault();
  }

  function dispatch(key, targetId, event) {
    originalEvents.add(event);
    const trustedBefore = event.isTrusted;
    const returned = document.getElementById(targetId).dispatchEvent(event);
    dispatchOutcomes.set(key, {
      event,
      returned,
      defaultPrevented: event.defaultPrevented,
      trustedBefore
    });
  }

  function earlyRecord(targetId) {
    return EARLY_RECORDS.find((record) => record.targetId === targetId) || null;
  }

  async function describeFiles(files) {
    return Promise.all(Array.from(files || []).map(async (file) => ({
      id: objectId(file),
      name: file.name,
      size: file.size,
      type: file.type,
      lastModified: file.lastModified,
      relativePath: file.webkitRelativePath || '',
      content: await file.text()
    })));
  }

  async function describeItems(record) {
    if (!record) return [];
    return Promise.all(record.items.map(async (entry) => ({
      itemId: objectId(entry.item),
      kind: entry.kind,
      type: entry.type,
      file: entry.file
        ? (await describeFiles([entry.file]))[0]
        : null
    })));
  }

  function metadataMatches(actual, expected) {
    return (
      actual.length === expected.length &&
      actual.every((file, index) => {
        const other = expected[index];
        return (
          file.name === other.name &&
          file.size === other.size &&
          file.type === other.type &&
          file.lastModified === other.lastModified &&
          file.relativePath === other.relativePath &&
          file.content === other.content
        );
      })
    );
  }

  function identitiesMatch(actual, expected) {
    return (
      actual.length === expected.length &&
      actual.every((file, index) => file.id === expected[index].id)
    );
  }

  function itemShape(items) {
    return items.map((item) => ({
      kind: item.kind,
      type: item.type,
      fileName: item.file?.name || null,
      fileId: item.file?.id || null
    }));
  }

  function captureTransfer(transfer) {
    const files = Array.from(transfer.files || []).map((file) => ({
      file,
      id: objectId(file),
      name: file.name,
      size: file.size,
      type: file.type,
      lastModified: file.lastModified,
      relativePath: file.webkitRelativePath || ''
    }));
    const items = Array.from(transfer.items || []).map((item) => {
      const file = item.kind === 'file' ? item.getAsFile() : null;
      return {
        item,
        id: objectId(item),
        kind: item.kind,
        type: item.type,
        file,
        fileId: objectId(file),
        data: item.kind === 'string' ? transfer.getData(item.type) : null
      };
    });
    return {
      files,
      items,
      types: Array.from(transfer.types || []),
      dropEffect: transfer.dropEffect,
      effectAllowed: transfer.effectAllowed
    };
  }

  function transferCaptureMatches(actual, expected) {
    if (
      actual.files.length !== expected.files.length ||
      actual.items.length !== expected.items.length ||
      actual.types.length !== expected.types.length ||
      actual.dropEffect !== expected.dropEffect ||
      actual.effectAllowed !== expected.effectAllowed
    ) {
      return false;
    }

    for (let index = 0; index < expected.files.length; index += 1) {
      const file = actual.files[index];
      const other = expected.files[index];
      if (
        file.file !== other.file ||
        file.id !== other.id ||
        file.name !== other.name ||
        file.size !== other.size ||
        file.type !== other.type ||
        file.lastModified !== other.lastModified ||
        file.relativePath !== other.relativePath
      ) {
        return false;
      }
    }

    for (let index = 0; index < expected.items.length; index += 1) {
      const item = actual.items[index];
      const other = expected.items[index];
      if (
        item.kind !== other.kind ||
        item.type !== other.type ||
        item.file !== other.file ||
        item.fileId !== other.fileId ||
        item.data !== other.data
      ) {
        return false;
      }
    }

    return actual.types.every((type, index) => type === expected.types[index]);
  }

  function exactPassThrough({
    targetId,
    event,
    transfer,
    sourceFiles,
    early,
    target,
    finalFiles,
    outcome
  }) {
    const descriptor = Object.getOwnPropertyDescriptor(event, 'dataTransfer');
    return Boolean(
      early &&
      target &&
      early.event === event &&
      target.event === event &&
      originalEvents.has(early.event) &&
      early.transfer === transfer &&
      target.transfer === transfer &&
      Reflect.apply(nativeDataTransferGetter, event, []) === transfer &&
      !descriptor &&
      early.defaultPrevented === false &&
      target.defaultPrevented === false &&
      outcome.returned === true &&
      outcome.defaultPrevented === false &&
      event.isTrusted === outcome.trustedBefore &&
      identitiesMatch(sourceFiles, finalFiles) &&
      targetId.length > 0
    );
  }

  async function runFileHandlePickerCheck() {
    const marker = Symbol.for(
      'nfd-nfc-chrome-ext.chatgpt-file-handle-normalizer'
    );
    const payload = 'chatgpt-picker-payload';
    let root = null;
    let nativeFrame = null;

    try {
      if (
        !globalThis.isSecureContext ||
        typeof FileSystemFileHandle !== 'function' ||
        typeof navigator.storage?.getDirectory !== 'function'
      ) {
        return {
          passed: false,
          reason: 'File System Access API is unavailable'
        };
      }

      root = await navigator.storage.getDirectory();
      try {
        await root.removeEntry(NFD_NAME);
      } catch (_) {
        // A previous interrupted fixture run may not have left an entry.
      }

      const handle = await root.getFileHandle(NFD_NAME, { create: true });
      const writable = await handle.createWritable();
      await writable.write(new Blob([payload], { type: 'text/plain' }));
      await writable.close();

      nativeFrame = document.createElement('iframe');
      nativeFrame.hidden = true;
      await new Promise((resolve, reject) => {
        nativeFrame.addEventListener('load', resolve, { once: true });
        nativeFrame.addEventListener('error', reject, { once: true });
        nativeFrame.srcdoc = '<!doctype html><title>native handle realm</title>';
        document.body.append(nativeFrame);
      });

      const nativeWindow = nativeFrame.contentWindow;
      const nativeGetFile = nativeWindow && Object.getOwnPropertyDescriptor(
        nativeWindow.FileSystemFileHandle.prototype,
        'getFile'
      )?.value;
      const nativeFileNameGetter = nativeWindow && Object.getOwnPropertyDescriptor(
        nativeWindow.File.prototype,
        'name'
      )?.get;
      if (
        typeof nativeGetFile !== 'function' ||
        typeof nativeFileNameGetter !== 'function'
      ) {
        throw new TypeError('Native file methods are unavailable');
      }

      const rawFile = await Reflect.apply(nativeGetFile, handle, []);
      const file = await handle.getFile();
      const rawFileName = Reflect.apply(nativeFileNameGetter, rawFile, []);
      const fileInternalName = Reflect.apply(nativeFileNameGetter, file, []);
      const rawDescription = (await describeFiles([rawFile]))[0];
      const description = (await describeFiles([file]))[0];
      const passed = Boolean(
        globalThis[marker] &&
        FileSystemFileHandle.prototype.getFile[marker] &&
        !nativeWindow[marker] &&
        handle.name === NFD_NAME &&
        rawFileName === NFD_NAME &&
        fileInternalName === NFC_NAME &&
        rawDescription.name === NFC_NAME &&
        description.name === NFC_NAME &&
        rawDescription.size === payload.length &&
        rawDescription.type === 'text/plain' &&
        rawDescription.relativePath === '' &&
        rawDescription.content === payload &&
        rawDescription.lastModified > 0 &&
        description.size === rawDescription.size &&
        description.type === rawDescription.type &&
        description.lastModified === rawDescription.lastModified &&
        description.relativePath === rawDescription.relativePath &&
        description.content === rawDescription.content
      );

      return {
        passed,
        handleName: handle.name,
        rawFileName,
        fileInternalName,
        nativeFile: rawDescription,
        file: description
      };
    } catch (error) {
      return {
        passed: false,
        reason: String(error)
      };
    } finally {
      if (nativeFrame) nativeFrame.remove();
      if (root) {
        try {
          await root.removeEntry(NFD_NAME);
        } catch (_) {
          // Origin-private fixture data is best-effort cleanup only.
        }
      }
    }
  }

  async function runFileNameFacadeCheck(sourceFiles) {
    const marker = Symbol.for(
      'nfd-nfc-chrome-ext.chatgpt-file-name-normalizer'
    );
    let nativeFrame = null;

    try {
      nativeFrame = document.createElement('iframe');
      nativeFrame.hidden = true;
      await new Promise((resolve, reject) => {
        nativeFrame.addEventListener('load', resolve, { once: true });
        nativeFrame.addEventListener('error', reject, { once: true });
        nativeFrame.srcdoc = '<!doctype html><title>native File.name realm</title>';
        document.body.append(nativeFrame);
      });

      const nativeWindow = nativeFrame.contentWindow;
      const nativeDescriptor = nativeWindow && Object.getOwnPropertyDescriptor(
        nativeWindow.File.prototype,
        'name'
      );
      const descriptor = Object.getOwnPropertyDescriptor(File.prototype, 'name');
      if (
        typeof nativeDescriptor?.get !== 'function' ||
        typeof descriptor?.get !== 'function'
      ) {
        throw new TypeError('File.name getter is unavailable');
      }

      const source = new File(['file-name-facade-payload'], NFD_NAME, {
        type: 'text/plain',
        lastModified: 1700000000404
      });
      const sourceRawName = Reflect.apply(nativeDescriptor.get, source, []);
      const sourceVisibleName = source.name;
      const sourceTransferRawNames = sourceFiles.map((file) => (
        Reflect.apply(nativeDescriptor.get, file, [])
      ));

      const formData = new FormData();
      formData.append('file', source);
      const stored = formData.get('file');
      const storedRawName = Reflect.apply(nativeDescriptor.get, stored, []);
      const multipart = await new Response(formData).text();
      const multipartHasNfcFilename = multipart.includes(
        `filename="${NFC_NAME}"`
      );
      const multipartHasNfdFilename = multipart.includes(
        `filename="${NFD_NAME}"`
      );

      const directory = new File(['directory-payload'], NFD_NAME, {
        type: 'text/plain',
        lastModified: 1700000000505
      });
      Object.defineProperty(directory, 'webkitRelativePath', {
        configurable: true,
        value: `\u1111\u1169\u11af\u1103\u1165/${NFD_NAME}`
      });

      let illegalReceiverThrows = false;
      try {
        Reflect.apply(descriptor.get, {}, []);
      } catch (error) {
        illegalReceiverThrows = error instanceof TypeError;
      }

      const passed = Boolean(
        globalThis[marker] &&
        descriptor.get[marker] &&
        !nativeWindow[marker] &&
        descriptor.enumerable === nativeDescriptor.enumerable &&
        descriptor.configurable === nativeDescriptor.configurable &&
        descriptor.set === nativeDescriptor.set &&
        descriptor.get.name === 'get name' &&
        descriptor.get.length === 0 &&
        sourceRawName === NFD_NAME &&
        sourceVisibleName === NFC_NAME &&
        JSON.stringify(sourceTransferRawNames) === JSON.stringify([
          NFD_NAME,
          NFC_NAME,
          PADDED_NFD_NAME
        ]) &&
        stored instanceof File &&
        stored !== source &&
        storedRawName === NFC_NAME &&
        stored.name === NFC_NAME &&
        multipartHasNfcFilename &&
        !multipartHasNfdFilename &&
        directory.name === NFD_NAME &&
        illegalReceiverThrows
      );

      return {
        passed,
        sourceRawName,
        sourceVisibleName,
        sourceTransferRawNames,
        storedRawName,
        storedVisibleName: stored?.name || null,
        multipartHasNfcFilename,
        multipartHasNfdFilename,
        directoryVisibleName: directory.name,
        illegalReceiverThrows
      };
    } catch (error) {
      return {
        passed: false,
        reason: String(error)
      };
    } finally {
      if (nativeFrame) nativeFrame.remove();
    }
  }

  async function runUploadResponseCheck() {
    const marker = Symbol.for(
      'nfd-nfc-chrome-ext.chatgpt-upload-response-normalizer'
    );
    let nativeFrame = null;

    try {
      nativeFrame = document.createElement('iframe');
      nativeFrame.hidden = true;
      await new Promise((resolve, reject) => {
        nativeFrame.addEventListener('load', resolve, { once: true });
        nativeFrame.addEventListener('error', reject, { once: true });
        nativeFrame.srcdoc = '<!doctype html><title>native JSON.parse realm</title>';
        document.body.append(nativeFrame);
      });

      const nativeWindow = nativeFrame.contentWindow;
      const nativeDescriptor = nativeWindow && Object.getOwnPropertyDescriptor(
        nativeWindow.JSON,
        'parse'
      );
      const descriptor = Object.getOwnPropertyDescriptor(JSON, 'parse');
      if (
        typeof nativeDescriptor?.value !== 'function' ||
        typeof descriptor?.value !== 'function'
      ) {
        throw new TypeError('JSON.parse is unavailable');
      }

      const payload = JSON.stringify({
        event: 'file.processing.completed',
        progress: 100,
        extra: {
          library_file_name: PADDED_NFD_NAME,
          total_tokens: 321
        }
      });
      const raw = Reflect.apply(nativeDescriptor.value, nativeWindow.JSON, [
        payload
      ]);
      const parsed = JSON.parse(payload);
      const reviverKeys = [];
      let reviverRoot = null;
      let reviverExtra = null;
      let reviverSawNfd = false;
      const revived = JSON.parse(payload, function reviver(key, value) {
        reviverKeys.push(key);
        if (key === 'library_file_name') {
          reviverSawNfd = value === PADDED_NFD_NAME;
        } else if (key === 'extra') {
          reviverExtra = value;
        } else if (key === '') {
          reviverRoot = value;
        }
        return value;
      });
      const externalRoot = Object.freeze({
        extra: Object.freeze({ library_file_name: PADDED_NFD_NAME })
      });
      const replacedByReviver = JSON.parse(payload, (key, value) => (
        key === '' ? externalRoot : value
      ));
      const reviverSentinel = new Error('reviver-sentinel');
      let reviverThrowIdentityPreserved = false;
      try {
        JSON.parse(payload, () => {
          throw reviverSentinel;
        });
      } catch (error) {
        reviverThrowIdentityPreserved = error === reviverSentinel;
      }
      const unrelatedPayload = '{"extra":{"other":"value"},"items":[1,2,3]}';
      const unrelated = JSON.parse(unrelatedPayload);
      const unrelatedName = JSON.parse(JSON.stringify({
        file_name: NFD_NAME,
        extra: {
          library_file_name: 42
        }
      }));
      const nestedName = JSON.parse(JSON.stringify({
        wrapper: {
          extra: {
            library_file_name: NFD_NAME
          }
        }
      }));
      const nfcPayload = JSON.stringify({
        extra: {
          library_file_name: NFC_NAME
        }
      });
      const nfcParsed = JSON.parse(nfcPayload);
      const rawNameDescriptor = Object.getOwnPropertyDescriptor(
        raw.extra,
        'library_file_name'
      );
      const parsedNameDescriptor = Object.getOwnPropertyDescriptor(
        parsed.extra,
        'library_file_name'
      );
      const readyAttachment = {
        status: 'uploading',
        fileSpec: {
          name: NFC_NAME
        }
      };
      const serverMetadata = {
        libraryFileName: parsed.extra.library_file_name
      };
      readyAttachment.status = 'ready';
      readyAttachment.fileSpec.name =
        serverMetadata.libraryFileName ?? readyAttachment.fileSpec.name;
      const readyChip = document.createElement('span');
      readyChip.textContent = readyAttachment.fileSpec.name;

      let invalidJsonThrows = false;
      let invalidJsonNameMatches = false;
      try {
        JSON.parse('{');
      } catch (error) {
        invalidJsonThrows = error instanceof SyntaxError;
        try {
          Reflect.apply(nativeDescriptor.value, nativeWindow.JSON, ['{']);
        } catch (nativeError) {
          invalidJsonNameMatches = error.name === nativeError.name;
        }
      }

      let nativeConstructThrows = false;
      let wrappedConstructThrows = false;
      try {
        Reflect.construct(nativeDescriptor.value, []);
      } catch (error) {
        nativeConstructThrows = error instanceof TypeError;
      }
      try {
        Reflect.construct(descriptor.value, []);
      } catch (error) {
        wrappedConstructThrows = error instanceof TypeError;
      }

      const expectedName = `  ${NFC_NAME}  `;
      const passed = Boolean(
        globalThis[marker] &&
        descriptor.value[marker] &&
        !nativeWindow[marker] &&
        descriptor.enumerable === nativeDescriptor.enumerable &&
        descriptor.configurable === nativeDescriptor.configurable &&
        descriptor.writable === nativeDescriptor.writable &&
        descriptor.value.name === 'parse' &&
        descriptor.value.length === 2 &&
        !Object.prototype.hasOwnProperty.call(descriptor.value, 'prototype') &&
        raw.extra.library_file_name === PADDED_NFD_NAME &&
        parsed.extra.library_file_name === expectedName &&
        parsed.extra.total_tokens === raw.extra.total_tokens &&
        readyAttachment.fileSpec.name === expectedName &&
        readyAttachment.status === 'ready' &&
        readyChip.textContent === expectedName &&
        rawNameDescriptor &&
        parsedNameDescriptor &&
        rawNameDescriptor.enumerable === parsedNameDescriptor.enumerable &&
        rawNameDescriptor.configurable === parsedNameDescriptor.configurable &&
        rawNameDescriptor.writable === parsedNameDescriptor.writable &&
        revived.extra.library_file_name === PADDED_NFD_NAME &&
        revived === reviverRoot &&
        revived.extra === reviverExtra &&
        reviverSawNfd &&
        reviverKeys.at(-1) === '' &&
        reviverKeys.includes('library_file_name') &&
        replacedByReviver === externalRoot &&
        replacedByReviver.extra.library_file_name === PADDED_NFD_NAME &&
        reviverThrowIdentityPreserved &&
        JSON.stringify(unrelated) === unrelatedPayload &&
        unrelatedName.file_name === NFD_NAME &&
        unrelatedName.extra.library_file_name === 42 &&
        nestedName.wrapper.extra.library_file_name === NFD_NAME &&
        nfcParsed.extra.library_file_name === NFC_NAME &&
        JSON.parse('null') === null &&
        invalidJsonThrows &&
        invalidJsonNameMatches &&
        nativeConstructThrows &&
        wrappedConstructThrows
      );

      return {
        passed,
        rawWasNfd: raw.extra.library_file_name === PADDED_NFD_NAME,
        parsedWasNfc: parsed.extra.library_file_name === expectedName,
        readyChipWasNfc: readyChip.textContent === expectedName,
        reviverPassedThrough: revived.extra.library_file_name === PADDED_NFD_NAME,
        reviverThrowIdentityPreserved,
        invalidJsonThrows,
        invalidJsonNameMatches,
        nativeConstructThrows,
        wrappedConstructThrows
      };
    } catch (error) {
      return {
        passed: false,
        reason: String(error)
      };
    } finally {
      if (nativeFrame) nativeFrame.remove();
    }
  }

  async function runLibraryReuseCheck() {
    const marker = Symbol.for(
      'nfd-nfc-chrome-ext.chatgpt-library-reuse-normalizer'
    );
    let nativeFrame = null;

    async function request(fixture) {
      return fetch(
        `/backend-api/files/library/reuse?fixture=${encodeURIComponent(fixture)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}'
        }
      );
    }

    async function errorName(method, receiver) {
      try {
        await Reflect.apply(method, receiver, []);
        return null;
      } catch (error) {
        return error?.name || null;
      }
    }

    try {
      nativeFrame = document.createElement('iframe');
      nativeFrame.hidden = true;
      await new Promise((resolve, reject) => {
        nativeFrame.addEventListener('load', resolve, { once: true });
        nativeFrame.addEventListener('error', reject, { once: true });
        nativeFrame.srcdoc = '<!doctype html><title>native Response.json realm</title>';
        document.body.append(nativeFrame);
      });

      const nativeWindow = nativeFrame.contentWindow;
      const nativeDescriptor = nativeWindow && Object.getOwnPropertyDescriptor(
        nativeWindow.Response.prototype,
        'json'
      );
      const descriptor = Object.getOwnPropertyDescriptor(
        Response.prototype,
        'json'
      );
      if (
        typeof nativeDescriptor?.value !== 'function' ||
        typeof descriptor?.value !== 'function'
      ) {
        throw new TypeError('Response.json is unavailable');
      }

      const rawResponse = await request('nfd');
      const raw = await Reflect.apply(
        nativeDescriptor.value,
        rawResponse,
        []
      );
      const wrappedResponse = await request('nfd');
      const wrapped = await wrappedResponse.json();
      const nfcResponse = await request('nfc');
      const nfc = await nfcResponse.json();
      const incompleteResponse = await request('incomplete');
      const incomplete = await incompleteResponse.json();
      const missResponse = await request('miss');
      const miss = await missResponse.json();
      const lookalikeResponse = new Response(JSON.stringify({
        reusable_library_file: {
          file_id: 'lookalike-file-id',
          library_file_id: 'lookalike-library-file-id',
          file_name: NFD_NAME
        }
      }), {
        headers: { 'Content-Type': 'application/json' }
      });
      const lookalike = await lookalikeResponse.json();
      const nearMissResponse = await fetch('/files/library/reuse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      });
      const nearMiss = await nearMissResponse.json();

      const rawReusableDescriptor = Object.getOwnPropertyDescriptor(
        raw,
        'reusable_library_file'
      );
      const wrappedReusableDescriptor = Object.getOwnPropertyDescriptor(
        wrapped,
        'reusable_library_file'
      );
      const wrappedMeansMiss =
        (wrapped.reusable_library_file ?? undefined) === undefined;

      const invalidResponse = await request('invalid');
      const invalidJsonErrorName = await errorName(
        descriptor.value,
        invalidResponse
      );
      const nativeIllegalReceiverErrorName = await errorName(
        nativeDescriptor.value,
        {}
      );
      const wrappedIllegalReceiverErrorName = await errorName(
        descriptor.value,
        {}
      );

      let nativeConstructThrows = false;
      let wrappedConstructThrows = false;
      try {
        Reflect.construct(nativeDescriptor.value, []);
      } catch (error) {
        nativeConstructThrows = error instanceof TypeError;
      }
      try {
        Reflect.construct(descriptor.value, []);
      } catch (error) {
        wrappedConstructThrows = error instanceof TypeError;
      }

      const passed = Boolean(
        globalThis[marker] &&
        descriptor.value[marker] &&
        !nativeWindow[marker] &&
        descriptor.enumerable === nativeDescriptor.enumerable &&
        descriptor.configurable === nativeDescriptor.configurable &&
        descriptor.writable === nativeDescriptor.writable &&
        descriptor.value.name === 'json' &&
        descriptor.value.length === 0 &&
        !Object.prototype.hasOwnProperty.call(descriptor.value, 'prototype') &&
        rawReusableDescriptor &&
        rawReusableDescriptor.value.file_name === NFD_NAME &&
        wrappedReusableDescriptor &&
        wrappedReusableDescriptor.value === undefined &&
        wrappedReusableDescriptor.enumerable === rawReusableDescriptor.enumerable &&
        wrappedReusableDescriptor.configurable === rawReusableDescriptor.configurable &&
        wrappedReusableDescriptor.writable === rawReusableDescriptor.writable &&
        wrappedMeansMiss &&
        wrapped.fixture_sentinel === true &&
        wrappedResponse.bodyUsed &&
        nfc.reusable_library_file.file_name === NFC_NAME &&
        incomplete.reusable_library_file.file_name === NFD_NAME &&
        miss.reusable_library_file === null &&
        lookalike.reusable_library_file.file_name === NFD_NAME &&
        nearMissResponse.status === 200 &&
        nearMiss.reusable_library_file.file_name === NFD_NAME &&
        invalidJsonErrorName === 'SyntaxError' &&
        nativeIllegalReceiverErrorName === wrappedIllegalReceiverErrorName &&
        nativeIllegalReceiverErrorName === 'TypeError' &&
        nativeConstructThrows &&
        wrappedConstructThrows
      );

      return {
        passed,
        rawHitWasNfd: rawReusableDescriptor?.value?.file_name === NFD_NAME,
        nfdHitBecameMiss: wrappedMeansMiss,
        nfcHitPassedThrough:
          nfc.reusable_library_file?.file_name === NFC_NAME,
        incompleteHitPassedThrough:
          incomplete.reusable_library_file?.file_name === NFD_NAME,
        lookalikePassedThrough:
          lookalike.reusable_library_file?.file_name === NFD_NAME,
        nearMissEndpointPassedThrough:
          nearMissResponse.status === 200 &&
          nearMiss.reusable_library_file?.file_name === NFD_NAME,
        invalidJsonErrorNamePreserved: invalidJsonErrorName === 'SyntaxError',
        illegalReceiverErrorPreserved:
          nativeIllegalReceiverErrorName === wrappedIllegalReceiverErrorName,
        nativeConstructThrows,
        wrappedConstructThrows
      };
    } catch (error) {
      return {
        passed: false,
        reason: String(error)
      };
    } finally {
      if (nativeFrame) nativeFrame.remove();
    }
  }

  function reset() {
    EARLY_RECORDS.length = 0;
    targetRecords.clear();
    dispatchOutcomes.clear();
    pendingConsumers = [];
    document.documentElement.removeAttribute('data-autorun-result');
    document.body.dataset.autorunState = 'running';
  }

  async function run() {
    runSequence += 1;
    const currentRun = runSequence;
    reset();

    const nfdFiles = makeFiles();
    const nfdTransfer = mixedTransfer(nfdFiles);
    const nfdTransferBefore = captureTransfer(nfdTransfer);
    const nfdEvent = dragEvent(nfdTransfer);
    dispatch('nfd', 'nfd-zone', nfdEvent);

    const nfcFiles = makeFiles({ normalized: true });
    const nfcTransfer = mixedTransfer(nfcFiles);
    const nfcEvent = dragEvent(nfcTransfer);
    dispatch('nfc', 'nfc-zone', nfcEvent);

    const textTransfer = new DataTransfer();
    textTransfer.items.add('ordinary dragged text', 'text/plain');
    const textEvent = dragEvent(textTransfer);
    dispatch('text', 'text-zone', textEvent);

    const directoryFiles = makeFiles();
    Object.defineProperty(directoryFiles[0], 'webkitRelativePath', {
      configurable: true,
      value: `\u1111\u1169\u11af\u1103\u1165/${NFD_NAME}`
    });
    const directoryTransfer = mixedTransfer(directoryFiles);
    const directoryEvent = dragEvent(directoryTransfer);
    dispatch('directory', 'directory-zone', directoryEvent);

    const sealedFiles = makeFiles();
    const sealedTransfer = mixedTransfer(sealedFiles);
    const sealedEvent = dragEvent(sealedTransfer);
    Object.preventExtensions(sealedEvent);
    dispatch('sealed', 'sealed-zone', sealedEvent);

    const [
      fileHandlePickerCheck,
      fileNameFacadeCheck,
      uploadResponseCheck,
      libraryReuseCheck
    ] = await Promise.all([
      runFileHandlePickerCheck(),
      runFileNameFacadeCheck(nfdTransferBefore.files.map((entry) => entry.file)),
      runUploadResponseCheck(),
      runLibraryReuseCheck()
    ]);
    await Promise.all(pendingConsumers);
    if (currentRun !== runSequence) return;

    const nfdEarly = earlyRecord('nfd-zone');
    const nfdTarget = targetRecords.get('nfd-zone');
    const nfcEarly = earlyRecord('nfc-zone');
    const nfcTarget = targetRecords.get('nfc-zone');
    const textEarly = earlyRecord('text-zone');
    const textTarget = targetRecords.get('text-zone');
    const directoryEarly = earlyRecord('directory-zone');
    const directoryTarget = targetRecords.get('directory-zone');
    const sealedEarly = earlyRecord('sealed-zone');
    const sealedTarget = targetRecords.get('sealed-zone');

    const [
      originalNfd,
      normalizedNfd,
      earlyNfd,
      targetNfd,
      itemNfd,
      selectedNfd,
      originalNfc,
      finalNfc,
      originalDirectory,
      finalDirectory,
      originalSealed,
      finalSealed
    ] = await Promise.all([
      describeFiles(nfdTransferBefore.files.map((entry) => entry.file)),
      describeFiles(nfdFiles.map((file) => new File(
        [file],
        file.name.normalize('NFC'),
        { type: file.type, lastModified: file.lastModified }
      ))),
      describeFiles(nfdEarly?.files),
      describeFiles(nfdTarget?.files),
      describeItems(nfdTarget),
      describeFiles(nfdTarget?.selectedFiles),
      describeFiles(nfcFiles),
      describeFiles(nfcTarget?.files),
      describeFiles(directoryFiles),
      describeFiles(directoryTarget?.files),
      describeFiles(sealedFiles),
      describeFiles(sealedTarget?.files)
    ]);

    const nfdDescriptor = Object.getOwnPropertyDescriptor(
      nfdEvent,
      'dataTransfer'
    );
    const nfdTransferAfter = captureTransfer(nfdTransfer);
    const sourceItemShape = itemShape(await describeItems({
      items: nfdTransferBefore.items
    }));
    const targetItemShape = itemShape(itemNfd);
    const nfdOutcome = dispatchOutcomes.get('nfd');

    const assertions = {
      originalEventIdentityAndStatePreserved: Boolean(
        nfdEarly &&
        nfdTarget &&
        nfdEarly.event === nfdEvent &&
        nfdTarget.event === nfdEvent &&
        originalEvents.has(nfdEvent) &&
        nfdEarly.defaultPrevented === false &&
        nfdTarget.defaultPrevented === false &&
        nfdOutcome.returned === false &&
        nfdOutcome.defaultPrevented === true &&
        nfdEvent.isTrusted === nfdOutcome.trustedBefore
      ),
      pageSeesVerifiedNfcDataTransfer: Boolean(
        nfdEarly &&
        nfdTarget &&
        nfdEarly.transfer === nfdTarget.transfer &&
        nfdTarget.transfer !== nfdTransfer &&
        Reflect.apply(nativeDataTransferGetter, nfdEvent, []) === nfdTransfer &&
        nfdDescriptor &&
        nfdDescriptor.value === nfdTarget.transfer &&
        nfdDescriptor.enumerable === true &&
        nfdDescriptor.configurable === true &&
        nfdDescriptor.writable === false &&
        metadataMatches(earlyNfd, normalizedNfd) &&
        metadataMatches(targetNfd, normalizedNfd) &&
        metadataMatches(selectedNfd, normalizedNfd)
      ),
      fileOrderMetadataContentAndIdentityPreserved: Boolean(
        metadataMatches(originalNfd, await describeFiles(nfdFiles)) &&
        earlyNfd.length === originalNfd.length &&
        earlyNfd[0].id !== originalNfd[0].id &&
        earlyNfd[1].id === originalNfd[1].id &&
        earlyNfd[2].id !== originalNfd[2].id &&
        identitiesMatch(earlyNfd, targetNfd) &&
        JSON.stringify(
          targetItemShape
            .filter((item) => item.kind === 'file')
            .map((item) => item.fileId)
        ) === JSON.stringify(targetNfd.map((file) => file.id))
      ),
      itemOrderAndStringPayloadPreserved: Boolean(
        JSON.stringify(sourceItemShape.map(({ fileId, ...item }) => ({
          ...item,
          fileName: item.fileName?.normalize('NFC') || null
        }))) ===
          JSON.stringify(targetItemShape.map(({ fileId, ...item }) => item)) &&
        nfdTransfer.getData('text/plain') ===
          nfdTarget.transfer.getData('text/plain') &&
        nfdTransfer.getData('text/uri-list') ===
          nfdTarget.transfer.getData('text/uri-list') &&
        JSON.stringify(Array.from(nfdTransfer.types)) ===
          JSON.stringify(Array.from(nfdTarget.transfer.types)) &&
        nfdTransfer.dropEffect === nfdTarget.transfer.dropEffect &&
        nfdTransfer.effectAllowed === nfdTarget.transfer.effectAllowed
      ),
      originalDataTransferRemainsUntouched: Boolean(
        transferCaptureMatches(nfdTransferAfter, nfdTransferBefore) &&
        identitiesMatch(originalNfd, await describeFiles(nfdTransfer.files)) &&
        JSON.stringify(fileNameFacadeCheck.sourceTransferRawNames) ===
          JSON.stringify([NFD_NAME, NFC_NAME, PADDED_NFD_NAME]) &&
        originalNfd[0].name === NFC_NAME &&
        originalNfd[1].name === NFC_NAME &&
        originalNfd[2].name === `  ${NFC_NAME}  `
      ),
      nfcDropPassesThrough: exactPassThrough({
        targetId: 'nfc-zone',
        event: nfcEvent,
        transfer: nfcTransfer,
        sourceFiles: originalNfc,
        early: nfcEarly,
        target: nfcTarget,
        finalFiles: finalNfc,
        outcome: dispatchOutcomes.get('nfc')
      }) && metadataMatches(originalNfc, finalNfc),
      nonFileDropPassesThrough: exactPassThrough({
        targetId: 'text-zone',
        event: textEvent,
        transfer: textTransfer,
        sourceFiles: [],
        early: textEarly,
        target: textTarget,
        finalFiles: [],
        outcome: dispatchOutcomes.get('text')
      }) && textTarget.transfer.getData('text/plain') === 'ordinary dragged text',
      directoryDropFailsOpen: exactPassThrough({
        targetId: 'directory-zone',
        event: directoryEvent,
        transfer: directoryTransfer,
        sourceFiles: originalDirectory,
        early: directoryEarly,
        target: directoryTarget,
        finalFiles: finalDirectory,
        outcome: dispatchOutcomes.get('directory')
      }) && metadataMatches(originalDirectory, finalDirectory) &&
        finalDirectory[0].relativePath.length > 0 &&
        finalDirectory[0].name === NFD_NAME,
      unavailableEventShadowKeepsIdentityAndExposesNfcName: exactPassThrough({
        targetId: 'sealed-zone',
        event: sealedEvent,
        transfer: sealedTransfer,
        sourceFiles: originalSealed,
        early: sealedEarly,
        target: sealedTarget,
        finalFiles: finalSealed,
        outcome: dispatchOutcomes.get('sealed')
      }) && metadataMatches(originalSealed, finalSealed) &&
        finalSealed[0].name === NFC_NAME,
      fileSystemPickerReturnsNfcFile: fileHandlePickerCheck.passed,
      fileNameReadsAndImplicitMultipartUseNfc: fileNameFacadeCheck.passed,
      uploadCompletionMetadataUsesNfc: uploadResponseCheck.passed,
      nfdLibraryReuseHitForcesFreshUpload: libraryReuseCheck.passed
    };

    const failedAssertions = Object.entries(assertions)
      .filter(([, passed]) => !passed)
      .map(([name]) => name);
    const summary = {
      status: failedAssertions.length === 0 ? 'PASS' : 'FAIL',
      assertions,
      failedAssertions,
      nfd: {
        sourceFiles: originalNfd,
        pageFiles: targetNfd,
        selectedFiles: selectedNfd,
        sourceItems: sourceItemShape,
        pageItems: targetItemShape
      },
      fileSystemPicker: fileHandlePickerCheck,
      fileNameFacade: fileNameFacadeCheck,
      uploadResponse: uploadResponseCheck,
      libraryReuse: libraryReuseCheck
    };

    document.getElementById('chatgpt-compat-summary').textContent =
      JSON.stringify(summary, null, 2);
    document.documentElement.dataset.autorunResult = summary.status;
    document.body.dataset.autorunState = 'complete';
  }

  for (const zone of document.querySelectorAll('.drop-zone')) {
    zone.addEventListener('drop', consumeDrop);
  }
  document.getElementById('run-tests').addEventListener('click', run);
  if (AUTO_RUN) setTimeout(run, 0);
})();

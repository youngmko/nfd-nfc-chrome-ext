(() => {
  'use strict';

  const URLConstructor = globalThis.URL;
  const URLSearchParamsConstructor = globalThis.URLSearchParams;

  if (
    typeof URLConstructor !== 'function' ||
    typeof URLSearchParamsConstructor !== 'function'
  ) {
    return;
  }

  function isChatGptUrl(urlLike) {
    try {
      const url = new URLConstructor(urlLike);
      return (
        url.protocol === 'https:' &&
        (
          url.hostname === 'chatgpt.com' ||
          url.hostname === 'www.chatgpt.com' ||
          url.hostname === 'chat.openai.com'
        )
      );
    } catch (_) {
      return false;
    }
  }

  function isLoopbackOrigin(originLike) {
    try {
      const url = new URLConstructor(originLike);
      return url.protocol === 'http:' && url.hostname === '127.0.0.1';
    } catch (_) {
      return false;
    }
  }

  function isChatGptDocument() {
    if (isChatGptUrl(location.href) || isChatGptUrl(location.origin)) return true;

    // This opt-in exists only for the loopback regression fixture.
    if (
      location.protocol === 'http:' &&
      location.hostname === '127.0.0.1'
    ) {
      try {
        return new URLSearchParamsConstructor(location.search)
          .get('siteCompat') === 'chatgpt';
      } catch (_) {
        return false;
      }
    }

    if (
      location.protocol !== 'about:' &&
      location.protocol !== 'blob:' &&
      location.protocol !== 'data:'
    ) {
      return false;
    }

    try {
      const ancestors = location.ancestorOrigins;
      for (let index = 0; index < ancestors.length; index += 1) {
        if (isChatGptUrl(ancestors[index])) return true;
        if (
          globalThis.name === 'nfc-chatgpt-compat-fixture' &&
          isLoopbackOrigin(ancestors[index])
        ) {
          return true;
        }
      }
    } catch (_) {
      // Without a verifiable ChatGPT ancestor the generic path is safer.
    }
    return false;
  }

  if (!isChatGptDocument()) return;

  function installFileHandleNormalizer() {
    const BlobConstructor = globalThis.Blob;
    const FileConstructor = globalThis.File;
    const FileSystemFileHandleConstructor = globalThis.FileSystemFileHandle;
    const PromiseConstructor = globalThis.Promise;

    if (
      typeof BlobConstructor !== 'function' ||
      typeof FileConstructor !== 'function' ||
      typeof FileSystemFileHandleConstructor !== 'function' ||
      typeof PromiseConstructor !== 'function'
    ) {
      return;
    }

    const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
    const defineProperty = Object.defineProperty;
    const reflectApply = Reflect.apply;
    const normalizeString = String.prototype.normalize;
    const marker = Symbol.for(
      'nfd-nfc-chrome-ext.chatgpt-file-handle-normalizer'
    );
    const prototype = FileSystemFileHandleConstructor.prototype;
    const getFileDescriptor = getOwnPropertyDescriptor(prototype, 'getFile');
    const promiseThenDescriptor = getOwnPropertyDescriptor(
      PromiseConstructor.prototype,
      'then'
    );
    const fileNameGetter = getOwnPropertyDescriptor(
      FileConstructor.prototype,
      'name'
    )?.get;
    const fileLastModifiedGetter = getOwnPropertyDescriptor(
      FileConstructor.prototype,
      'lastModified'
    )?.get;
    const fileRelativePathGetter = getOwnPropertyDescriptor(
      FileConstructor.prototype,
      'webkitRelativePath'
    )?.get;
    const blobSizeGetter = getOwnPropertyDescriptor(
      BlobConstructor.prototype,
      'size'
    )?.get;
    const blobTypeGetter = getOwnPropertyDescriptor(
      BlobConstructor.prototype,
      'type'
    )?.get;

    if (
      typeof normalizeString !== 'function' ||
      !getFileDescriptor ||
      typeof getFileDescriptor.value !== 'function' ||
      (!getFileDescriptor.configurable && !getFileDescriptor.writable) ||
      !promiseThenDescriptor ||
      typeof promiseThenDescriptor.value !== 'function' ||
      typeof fileNameGetter !== 'function' ||
      typeof fileLastModifiedGetter !== 'function' ||
      typeof blobSizeGetter !== 'function' ||
      typeof blobTypeGetter !== 'function'
    ) {
      return;
    }

    const nativeGetFile = getFileDescriptor.value;
    const nativePromiseThen = promiseThenDescriptor.value;
    try {
      if (nativeGetFile[marker]) return;
    } catch (_) {
      return;
    }

    function normalizeFile(file) {
      try {
        const name = reflectApply(fileNameGetter, file, []);
        const normalizedName = reflectApply(normalizeString, name, ['NFC']);
        if (normalizedName === name) return file;

        const relativePath = typeof fileRelativePathGetter === 'function'
          ? reflectApply(fileRelativePathGetter, file, [])
          : '';
        if (relativePath) return file;

        const size = reflectApply(blobSizeGetter, file, []);
        const type = reflectApply(blobTypeGetter, file, []);
        const lastModified = reflectApply(fileLastModifiedGetter, file, []);
        const normalized = new FileConstructor([file], normalizedName, {
          type,
          lastModified
        });

        if (
          reflectApply(fileNameGetter, normalized, []) !== normalizedName ||
          reflectApply(blobSizeGetter, normalized, []) !== size ||
          reflectApply(blobTypeGetter, normalized, []) !== type ||
          reflectApply(fileLastModifiedGetter, normalized, []) !== lastModified ||
          (
            typeof fileRelativePathGetter === 'function' &&
            reflectApply(fileRelativePathGetter, normalized, [])
          )
        ) {
          return file;
        }
        return normalized;
      } catch (_) {
        // A fulfilled native getFile() must stay fulfilled if inspection or
        // rebuilding is unavailable. ChatGPT receives the untouched File.
        return file;
      }
    }

    const wrappers = {
      getFile() {
        const promise = reflectApply(nativeGetFile, this, arguments);
        try {
          return reflectApply(nativePromiseThen, promise, [normalizeFile]);
        } catch (_) {
          return promise;
        }
      }
    };
    const getFile = wrappers.getFile;

    try {
      defineProperty(getFile, marker, { value: true });
      defineProperty(prototype, 'getFile', {
        value: getFile,
        configurable: getFileDescriptor.configurable,
        enumerable: getFileDescriptor.enumerable,
        writable: getFileDescriptor.writable
      });
      if (getOwnPropertyDescriptor(prototype, 'getFile')?.value !== getFile) {
        throw new TypeError('FileSystemFileHandle.getFile wrapper mismatch');
      }
      defineProperty(globalThis, marker, {
        value: true,
        configurable: false,
        enumerable: false,
        writable: false
      });
    } catch (_) {
      try {
        if (getOwnPropertyDescriptor(prototype, 'getFile')?.value === getFile) {
          defineProperty(prototype, 'getFile', getFileDescriptor);
        }
      } catch (_) {
        // Leave the native method intact whenever installation cannot finish.
      }
    }
  }

  // ChatGPT enables the File System Access picker on Chromium. That path does
  // not create a file input event, so normalize the File fulfilled by the
  // native handle before the application stores it.
  installFileHandleNormalizer();

  const BlobConstructor = globalThis.Blob;
  const DataTransferConstructor = globalThis.DataTransfer;
  const DataTransferItemConstructor = globalThis.DataTransferItem;
  const DataTransferItemListConstructor = globalThis.DataTransferItemList;
  const DragEventConstructor = globalThis.DragEvent;
  const EventTargetConstructor = globalThis.EventTarget;
  const FileConstructor = globalThis.File;

  if (
    typeof BlobConstructor !== 'function' ||
    typeof DataTransferConstructor !== 'function' ||
    typeof DataTransferItemConstructor !== 'function' ||
    typeof DataTransferItemListConstructor !== 'function' ||
    typeof DragEventConstructor !== 'function' ||
    typeof EventTargetConstructor !== 'function' ||
    typeof FileConstructor !== 'function'
  ) {
    return;
  }

  const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  const defineProperty = Object.defineProperty;
  const reflectApply = Reflect.apply;
  const reflectDeleteProperty = Reflect.deleteProperty;
  const normalizeString = String.prototype.normalize;
  const hasOwnProperty = Object.prototype.hasOwnProperty;
  const arrayFrom = Array.from;
  const marker = Symbol.for('nfd-nfc-chrome-ext.chatgpt-drop-listener');

  const addEventListenerDescriptor = getOwnPropertyDescriptor(
    EventTargetConstructor.prototype,
    'addEventListener'
  );
  const removeEventListenerDescriptor = getOwnPropertyDescriptor(
    EventTargetConstructor.prototype,
    'removeEventListener'
  );
  const dragEventDataTransferDescriptor = getOwnPropertyDescriptor(
    DragEventConstructor.prototype,
    'dataTransfer'
  );
  const dataTransferFilesDescriptor = getOwnPropertyDescriptor(
    DataTransferConstructor.prototype,
    'files'
  );
  const dataTransferItemsDescriptor = getOwnPropertyDescriptor(
    DataTransferConstructor.prototype,
    'items'
  );
  const dataTransferTypesDescriptor = getOwnPropertyDescriptor(
    DataTransferConstructor.prototype,
    'types'
  );
  const dataTransferGetDataDescriptor = getOwnPropertyDescriptor(
    DataTransferConstructor.prototype,
    'getData'
  );
  const dataTransferDropEffectDescriptor = getOwnPropertyDescriptor(
    DataTransferConstructor.prototype,
    'dropEffect'
  );
  const dataTransferEffectAllowedDescriptor = getOwnPropertyDescriptor(
    DataTransferConstructor.prototype,
    'effectAllowed'
  );
  const dataTransferItemAddDescriptor = getOwnPropertyDescriptor(
    DataTransferItemListConstructor.prototype,
    'add'
  );
  const dataTransferItemKindDescriptor = getOwnPropertyDescriptor(
    DataTransferItemConstructor.prototype,
    'kind'
  );
  const dataTransferItemTypeDescriptor = getOwnPropertyDescriptor(
    DataTransferItemConstructor.prototype,
    'type'
  );
  const dataTransferItemGetAsFileDescriptor = getOwnPropertyDescriptor(
    DataTransferItemConstructor.prototype,
    'getAsFile'
  );
  const dataTransferItemGetAsEntryDescriptor = getOwnPropertyDescriptor(
    DataTransferItemConstructor.prototype,
    'webkitGetAsEntry'
  );
  const fileNameGetter = getOwnPropertyDescriptor(
    FileConstructor.prototype,
    'name'
  )?.get;
  const fileLastModifiedGetter = getOwnPropertyDescriptor(
    FileConstructor.prototype,
    'lastModified'
  )?.get;
  const fileRelativePathGetter = getOwnPropertyDescriptor(
    FileConstructor.prototype,
    'webkitRelativePath'
  )?.get;
  const blobSizeGetter = getOwnPropertyDescriptor(
    BlobConstructor.prototype,
    'size'
  )?.get;
  const blobTypeGetter = getOwnPropertyDescriptor(
    BlobConstructor.prototype,
    'type'
  )?.get;

  if (
    typeof normalizeString !== 'function' ||
    !addEventListenerDescriptor ||
    typeof addEventListenerDescriptor.value !== 'function' ||
    !removeEventListenerDescriptor ||
    typeof removeEventListenerDescriptor.value !== 'function' ||
    !dragEventDataTransferDescriptor ||
    typeof dragEventDataTransferDescriptor.get !== 'function' ||
    !dataTransferFilesDescriptor ||
    typeof dataTransferFilesDescriptor.get !== 'function' ||
    !dataTransferItemsDescriptor ||
    typeof dataTransferItemsDescriptor.get !== 'function' ||
    !dataTransferTypesDescriptor ||
    typeof dataTransferTypesDescriptor.get !== 'function' ||
    !dataTransferGetDataDescriptor ||
    typeof dataTransferGetDataDescriptor.value !== 'function' ||
    !dataTransferDropEffectDescriptor ||
    typeof dataTransferDropEffectDescriptor.get !== 'function' ||
    typeof dataTransferDropEffectDescriptor.set !== 'function' ||
    !dataTransferEffectAllowedDescriptor ||
    typeof dataTransferEffectAllowedDescriptor.get !== 'function' ||
    typeof dataTransferEffectAllowedDescriptor.set !== 'function' ||
    !dataTransferItemAddDescriptor ||
    typeof dataTransferItemAddDescriptor.value !== 'function' ||
    !dataTransferItemKindDescriptor ||
    typeof dataTransferItemKindDescriptor.get !== 'function' ||
    !dataTransferItemTypeDescriptor ||
    typeof dataTransferItemTypeDescriptor.get !== 'function' ||
    !dataTransferItemGetAsFileDescriptor ||
    typeof dataTransferItemGetAsFileDescriptor.value !== 'function' ||
    !dataTransferItemGetAsEntryDescriptor ||
    typeof dataTransferItemGetAsEntryDescriptor.value !== 'function' ||
    typeof fileNameGetter !== 'function' ||
    typeof fileLastModifiedGetter !== 'function' ||
    typeof blobSizeGetter !== 'function' ||
    typeof blobTypeGetter !== 'function'
  ) {
    return;
  }

  const nativeAddEventListener = addEventListenerDescriptor.value;
  const nativeRemoveEventListener = removeEventListenerDescriptor.value;
  const nativeDragEventDataTransfer = dragEventDataTransferDescriptor.get;
  const nativeDataTransferFiles = dataTransferFilesDescriptor.get;
  const nativeDataTransferItems = dataTransferItemsDescriptor.get;
  const nativeDataTransferTypes = dataTransferTypesDescriptor.get;
  const nativeDataTransferGetData = dataTransferGetDataDescriptor.value;
  const nativeDataTransferDropEffect = dataTransferDropEffectDescriptor.get;
  const nativeDataTransferDropEffectSetter = dataTransferDropEffectDescriptor.set;
  const nativeDataTransferEffectAllowed = dataTransferEffectAllowedDescriptor.get;
  const nativeDataTransferEffectAllowedSetter =
    dataTransferEffectAllowedDescriptor.set;
  const nativeDataTransferItemAdd = dataTransferItemAddDescriptor.value;
  const nativeDataTransferItemKind = dataTransferItemKindDescriptor.get;
  const nativeDataTransferItemType = dataTransferItemTypeDescriptor.get;
  const nativeDataTransferItemGetAsFile = dataTransferItemGetAsFileDescriptor.value;
  const nativeDataTransferItemGetAsEntry =
    dataTransferItemGetAsEntryDescriptor.value;

  try {
    if (globalThis[marker]) return;
  } catch (_) {
    return;
  }

  function fileMetadata(file) {
    try {
      let relativePath = typeof fileRelativePathGetter === 'function'
        ? reflectApply(fileRelativePathGetter, file, [])
        : '';

      // Synthetic regression files cannot set the browser-managed internal
      // relative path, but an own value still signals that rebuilding is unsafe.
      if (!relativePath) {
        const ownRelativePath = getOwnPropertyDescriptor(
          file,
          'webkitRelativePath'
        );
        if (
          ownRelativePath &&
          reflectApply(hasOwnProperty, ownRelativePath, ['value']) &&
          typeof ownRelativePath.value === 'string'
        ) {
          relativePath = ownRelativePath.value;
        }
      }

      return {
        name: reflectApply(fileNameGetter, file, []),
        lastModified: reflectApply(fileLastModifiedGetter, file, []),
        relativePath,
        size: reflectApply(blobSizeGetter, file, []),
        type: reflectApply(blobTypeGetter, file, [])
      };
    } catch (_) {
      return null;
    }
  }

  function metadataMatches(actual, expected) {
    return Boolean(
      actual &&
      expected &&
      actual.name === expected.name &&
      actual.lastModified === expected.lastModified &&
      actual.relativePath === expected.relativePath &&
      actual.size === expected.size &&
      actual.type === expected.type
    );
  }

  function readEffect(getter, transfer, propertyName) {
    try {
      const nativeValue = reflectApply(getter, transfer, []);
      const ownValue = getOwnPropertyDescriptor(transfer, propertyName);
      const value = ownValue &&
        reflectApply(hasOwnProperty, ownValue, ['value']) &&
        typeof ownValue.value === 'string'
        ? ownValue.value
        : nativeValue;
      return typeof value === 'string' ? value : null;
    } catch (_) {
      return null;
    }
  }

  function snapshotTransfer(transfer) {
    let files;
    let items;
    let types;
    try {
      files = arrayFrom(reflectApply(nativeDataTransferFiles, transfer, []));
      items = reflectApply(nativeDataTransferItems, transfer, []);
      types = arrayFrom(reflectApply(nativeDataTransferTypes, transfer, []));
    } catch (_) {
      return null;
    }

    if (files.length === 0 || !items) return null;
    for (const type of types) {
      if (typeof type !== 'string') return null;
    }

    const metadata = [];
    for (const file of files) {
      const details = fileMetadata(file);
      if (!details) return null;
      metadata.push(details);
    }

    const itemSnapshots = [];
    let fileIndex = 0;
    try {
      for (let index = 0; index < items.length; index += 1) {
        const item = items[index];
        const kind = reflectApply(nativeDataTransferItemKind, item, []);
        const type = reflectApply(nativeDataTransferItemType, item, []);
        if (typeof kind !== 'string' || typeof type !== 'string') return null;

        if (kind === 'file') {
          const entry = reflectApply(nativeDataTransferItemGetAsEntry, item, []);
          if (entry) {
            const isDirectory = entry.isDirectory;
            const isFile = entry.isFile;
            if (
              typeof isDirectory !== 'boolean' ||
              typeof isFile !== 'boolean' ||
              isDirectory === isFile ||
              isDirectory
            ) {
              return { skipped: true };
            }
          }

          const itemFile = reflectApply(nativeDataTransferItemGetAsFile, item, []);
          if (!itemFile || fileIndex >= files.length) return null;

          const itemMetadata = fileMetadata(itemFile);
          if (!metadataMatches(itemMetadata, metadata[fileIndex])) return null;

          itemSnapshots.push({ kind, type, fileIndex });
          fileIndex += 1;
          continue;
        }

        if (kind !== 'string') return null;
        const data = reflectApply(nativeDataTransferGetData, transfer, [type]);
        if (typeof data !== 'string') return null;
        itemSnapshots.push({ kind, type, data });
      }
    } catch (_) {
      return null;
    }

    if (fileIndex !== files.length) return null;
    for (const details of metadata) {
      if (details.relativePath.length > 0) return { skipped: true };
    }

    const dropEffect = readEffect(
      nativeDataTransferDropEffect,
      transfer,
      'dropEffect'
    );
    const effectAllowed = readEffect(
      nativeDataTransferEffectAllowed,
      transfer,
      'effectAllowed'
    );
    if (dropEffect === null || effectAllowed === null) return null;

    return {
      skipped: false,
      files,
      metadata,
      items: itemSnapshots,
      types,
      dropEffect,
      effectAllowed
    };
  }

  function normalizeFiles(snapshot) {
    const files = [];
    const metadata = [];
    let changed = false;

    try {
      for (let index = 0; index < snapshot.files.length; index += 1) {
        const original = snapshot.files[index];
        const originalMetadata = snapshot.metadata[index];
        const normalizedName = reflectApply(
          normalizeString,
          originalMetadata.name,
          ['NFC']
        );

        let file = original;
        if (normalizedName !== originalMetadata.name) {
          file = new FileConstructor([original], normalizedName, {
            type: originalMetadata.type,
            lastModified: originalMetadata.lastModified
          });
          changed = true;
        }

        const details = fileMetadata(file);
        if (
          !details ||
          details.name !== normalizedName ||
          details.size !== originalMetadata.size ||
          details.type !== originalMetadata.type ||
          details.lastModified !== originalMetadata.lastModified ||
          details.relativePath
        ) {
          return null;
        }

        files.push(file);
        metadata.push(details);
      }
    } catch (_) {
      return null;
    }

    return changed ? { files, metadata } : null;
  }

  function itemSnapshotsMatch(actual, expected) {
    if (
      !actual ||
      actual.skipped ||
      actual.items.length !== expected.items.length ||
      actual.metadata.length !== expected.metadata.length ||
      actual.types.length !== expected.types.length
    ) {
      return false;
    }

    for (let index = 0; index < expected.metadata.length; index += 1) {
      if (!metadataMatches(actual.metadata[index], expected.metadata[index])) {
        return false;
      }
    }

    for (let index = 0; index < expected.items.length; index += 1) {
      const actualItem = actual.items[index];
      const expectedItem = expected.items[index];
      if (
        actualItem.kind !== expectedItem.kind ||
        actualItem.type !== expectedItem.type
      ) {
        return false;
      }
      if (expectedItem.kind === 'file') {
        if (actualItem.fileIndex !== expectedItem.fileIndex) return false;
      } else if (actualItem.data !== expectedItem.data) {
        return false;
      }
    }

    for (let index = 0; index < expected.types.length; index += 1) {
      if (actual.types[index] !== expected.types[index]) return false;
    }
    return true;
  }

  function buildReplacement(snapshot, normalized) {
    let replacement;
    try {
      replacement = new DataTransferConstructor();
      const items = reflectApply(nativeDataTransferItems, replacement, []);

      for (const item of snapshot.items) {
        if (item.kind === 'file') {
          reflectApply(nativeDataTransferItemAdd, items, [
            normalized.files[item.fileIndex]
          ]);
        } else {
          reflectApply(nativeDataTransferItemAdd, items, [item.data, item.type]);
        }
      }
    } catch (_) {
      return null;
    }

    const expected = {
      items: snapshot.items,
      metadata: normalized.metadata,
      types: snapshot.types
    };
    const rebuilt = snapshotTransfer(replacement);
    if (!itemSnapshotsMatch(rebuilt, expected)) return null;

    if (
      !setEffect(
        replacement,
        'dropEffect',
        snapshot.dropEffect,
        nativeDataTransferDropEffect,
        nativeDataTransferDropEffectSetter
      ) ||
      !setEffect(
        replacement,
        'effectAllowed',
        snapshot.effectAllowed,
        nativeDataTransferEffectAllowed,
        nativeDataTransferEffectAllowedSetter
      )
    ) {
      return null;
    }

    return replacement;
  }

  function setEffect(transfer, propertyName, value, getter, setter) {
    try {
      reflectApply(setter, transfer, [value]);
      if (reflectApply(getter, transfer, []) === value) return true;
    } catch (_) {
      // Chromium can ignore these setters on a constructed DataTransfer.
    }

    try {
      // Preserve the value ordinary page code reads when the native slot cannot
      // represent the trusted source event's drag state.
      defineProperty(transfer, propertyName, {
        value,
        configurable: true,
        enumerable: true,
        writable: true
      });
      return readEffect(getter, transfer, propertyName) === value;
    } catch (_) {
      return false;
    }
  }

  function normalizeChatGptDrop(event) {
    let transfer;
    try {
      // Do not overwrite a page-created synthetic event facade.
      if (getOwnPropertyDescriptor(event, 'dataTransfer')) return;
      transfer = reflectApply(nativeDragEventDataTransfer, event, []);
    } catch (_) {
      return;
    }
    if (!transfer) return;

    const snapshot = snapshotTransfer(transfer);
    if (!snapshot || snapshot.skipped) return;

    const normalized = normalizeFiles(snapshot);
    if (!normalized) return;

    const replacement = buildReplacement(snapshot, normalized);
    if (!replacement) return;

    try {
      // MAIN-world shadowing keeps the original trusted DragEvent, propagation,
      // timestamp and target while ChatGPT reads the verified NFC File objects.
      defineProperty(event, 'dataTransfer', {
        value: replacement,
        configurable: true,
        enumerable: true
      });
      const installed = getOwnPropertyDescriptor(event, 'dataTransfer');
      if (installed && installed.value === replacement) return;
    } catch (_) {
      // Roll back below if a partial definition somehow became visible.
    }

    try {
      reflectDeleteProperty(event, 'dataTransfer');
    } catch (_) {
      // The original browser event continues whenever shadowing is unavailable.
    }
  }

  try {
    reflectApply(nativeAddEventListener, globalThis, [
      'drop',
      normalizeChatGptDrop,
      true
    ]);
    defineProperty(globalThis, marker, {
      value: true,
      configurable: false,
      enumerable: false,
      writable: false
    });
  } catch (_) {
    try {
      reflectApply(nativeRemoveEventListener, globalThis, [
        'drop',
        normalizeChatGptDrop,
        true
      ]);
    } catch (_) {
      // Leave the page untouched if listener installation cannot be verified.
    }
  }
})();

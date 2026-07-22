(() => {
  'use strict';

  const ElementConstructor = globalThis.Element;
  const EventConstructor = globalThis.Event;
  const EventTargetConstructor = globalThis.EventTarget;
  const HTMLInputConstructor = globalThis.HTMLInputElement;
  const FileConstructor = globalThis.File;
  const BlobConstructor = globalThis.Blob;
  const DataTransferConstructor = globalThis.DataTransfer;
  const FormDataConstructor = globalThis.FormData;
  const SetConstructor = globalThis.Set;

  if (
    typeof ElementConstructor !== 'function' ||
    typeof EventConstructor !== 'function' ||
    typeof EventTargetConstructor !== 'function' ||
    typeof HTMLInputConstructor !== 'function' ||
    typeof FileConstructor !== 'function' ||
    typeof BlobConstructor !== 'function' ||
    typeof DataTransferConstructor !== 'function' ||
    typeof FormDataConstructor !== 'function' ||
    typeof SetConstructor !== 'function'
  ) {
    return;
  }

  const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  const defineProperty = Object.defineProperty;
  const reflectApply = Reflect.apply;
  const normalizeString = String.prototype.normalize;
  const arrayFrom = Array.from;
  const attachShadowDescriptor = getOwnPropertyDescriptor(
    ElementConstructor.prototype,
    'attachShadow'
  );
  const hasAttributeDescriptor = getOwnPropertyDescriptor(
    ElementConstructor.prototype,
    'hasAttribute'
  );
  const composedPathDescriptor = getOwnPropertyDescriptor(
    EventConstructor.prototype,
    'composedPath'
  );
  const addEventListenerDescriptor = getOwnPropertyDescriptor(
    EventTargetConstructor.prototype,
    'addEventListener'
  );
  const inputFilesDescriptor = getOwnPropertyDescriptor(
    HTMLInputConstructor.prototype,
    'files'
  );
  const formDataAppendDescriptor = getOwnPropertyDescriptor(
    FormDataConstructor.prototype,
    'append'
  );
  const formDataDeleteDescriptor = getOwnPropertyDescriptor(
    FormDataConstructor.prototype,
    'delete'
  );
  const formDataEntriesDescriptor = getOwnPropertyDescriptor(
    FormDataConstructor.prototype,
    'entries'
  );
  const fileNameGetter = getOwnPropertyDescriptor(FileConstructor.prototype, 'name')?.get;
  const fileLastModifiedGetter = getOwnPropertyDescriptor(
    FileConstructor.prototype,
    'lastModified'
  )?.get;
  const fileRelativePathGetter = getOwnPropertyDescriptor(
    FileConstructor.prototype,
    'webkitRelativePath'
  )?.get;
  const blobSizeGetter = getOwnPropertyDescriptor(BlobConstructor.prototype, 'size')?.get;
  const blobTypeGetter = getOwnPropertyDescriptor(BlobConstructor.prototype, 'type')?.get;
  const marker = Symbol.for('nfd-nfc-chrome-ext.attach-shadow-wrapper');

  if (
    typeof normalizeString !== 'function' ||
    !attachShadowDescriptor ||
    typeof attachShadowDescriptor.value !== 'function' ||
    !hasAttributeDescriptor ||
    typeof hasAttributeDescriptor.value !== 'function' ||
    !composedPathDescriptor ||
    typeof composedPathDescriptor.value !== 'function' ||
    !addEventListenerDescriptor ||
    typeof addEventListenerDescriptor.value !== 'function' ||
    !inputFilesDescriptor ||
    typeof inputFilesDescriptor.get !== 'function' ||
    typeof inputFilesDescriptor.set !== 'function' ||
    !formDataAppendDescriptor ||
    typeof formDataAppendDescriptor.value !== 'function' ||
    !formDataDeleteDescriptor ||
    typeof formDataDeleteDescriptor.value !== 'function' ||
    !formDataEntriesDescriptor ||
    typeof formDataEntriesDescriptor.value !== 'function' ||
    typeof fileNameGetter !== 'function' ||
    typeof fileLastModifiedGetter !== 'function' ||
    typeof blobSizeGetter !== 'function' ||
    typeof blobTypeGetter !== 'function'
  ) {
    return;
  }

  const nativeAttachShadow = attachShadowDescriptor.value;
  const nativeHasAttribute = hasAttributeDescriptor.value;
  const nativeComposedPath = composedPathDescriptor.value;
  const nativeAddEventListener = addEventListenerDescriptor.value;
  try {
    if (nativeAttachShadow[marker]) return;
  } catch (_) {
    return;
  }

  function fileMetadata(file) {
    try {
      return {
        name: reflectApply(fileNameGetter, file, []),
        lastModified: reflectApply(fileLastModifiedGetter, file, []),
        relativePath: typeof fileRelativePathGetter === 'function'
          ? reflectApply(fileRelativePathGetter, file, [])
          : '',
        size: reflectApply(blobSizeGetter, file, []),
        type: reflectApply(blobTypeGetter, file, [])
      };
    } catch (_) {
      return null;
    }
  }

  function matches(actualFileList, expectedMetadata) {
    if (!actualFileList || actualFileList.length !== expectedMetadata.length) return false;
    for (let index = 0; index < expectedMetadata.length; index += 1) {
      const actual = fileMetadata(actualFileList[index]);
      const expected = expectedMetadata[index];
      if (
        !actual ||
        actual.name !== expected.name ||
        actual.size !== expected.size ||
        actual.type !== expected.type ||
        actual.lastModified !== expected.lastModified
      ) {
        return false;
      }
    }
    return true;
  }

  function findFileInput(event) {
    let path;
    try {
      path = reflectApply(nativeComposedPath, event, []);
    } catch (_) {
      path = [event.target];
    }
    for (const value of path) {
      if (value instanceof HTMLInputConstructor && value.type === 'file') {
        return value;
      }
    }
    return null;
  }

  function isDirectorySelection(input, metadata) {
    try {
      if (
        reflectApply(nativeHasAttribute, input, ['webkitdirectory']) ||
        reflectApply(nativeHasAttribute, input, ['directory'])
      ) {
        return true;
      }
    } catch (_) {
      return true;
    }
    for (const file of metadata) {
      if (file.relativePath) return true;
    }
    return false;
  }

  function normalizeShadowInput(event) {
    const input = findFileInput(event);
    if (!input) return;

    let originalFileList;
    let originalFiles;
    try {
      originalFileList = reflectApply(inputFilesDescriptor.get, input, []);
      originalFiles = arrayFrom(originalFileList || []);
    } catch (_) {
      return;
    }
    if (originalFiles.length === 0) return;

    const originalMetadata = [];
    for (const file of originalFiles) {
      const metadata = fileMetadata(file);
      if (!metadata) return;
      originalMetadata.push(metadata);
    }
    if (isDirectorySelection(input, originalMetadata)) return;

    let changed = false;
    let normalizedFiles;
    let expectedMetadata;
    try {
      normalizedFiles = [];
      for (let index = 0; index < originalFiles.length; index += 1) {
        const file = originalFiles[index];
        const metadata = originalMetadata[index];
        const normalizedName = reflectApply(normalizeString, metadata.name, ['NFC']);
        if (normalizedName === metadata.name) {
          normalizedFiles.push(file);
        } else {
          changed = true;
          normalizedFiles.push(new FileConstructor([file], normalizedName, {
            type: metadata.type,
            lastModified: metadata.lastModified
          }));
        }
      }
      if (!changed) return;
      expectedMetadata = [];
      for (const file of normalizedFiles) {
        const metadata = fileMetadata(file);
        if (!metadata) return;
        expectedMetadata.push(metadata);
      }
    } catch (_) {
      return;
    }

    let normalizedFileList;
    try {
      const transfer = new DataTransferConstructor();
      for (const file of normalizedFiles) transfer.items.add(file);
      normalizedFileList = transfer.files;
      if (!matches(normalizedFileList, expectedMetadata)) return;
      reflectApply(inputFilesDescriptor.set, input, [normalizedFileList]);
      const assigned = reflectApply(inputFilesDescriptor.get, input, []);
      if (matches(assigned, expectedMetadata)) return;
    } catch (_) {
      // Restore below. The page's original input/change event is never stopped.
    }

    try {
      reflectApply(inputFilesDescriptor.set, input, [originalFileList]);
    } catch (_) {
      // Fail open if the browser or page rejects restoration.
    }
  }

  function snapshotFormData(formData) {
    const entries = [];
    try {
      const iterator = reflectApply(formDataEntriesDescriptor.value, formData, []);
      for (const pair of iterator) {
        const name = pair[0];
        const value = pair[1];
        if (typeof name !== 'string') return null;
        if (typeof value === 'string') {
          entries.push({ name, value, file: false, metadata: null });
          continue;
        }
        const metadata = fileMetadata(value);
        if (!metadata) return null;
        entries.push({ name, value, file: true, metadata });
      }
      return entries;
    } catch (_) {
      return null;
    }
  }

  function normalizeFormDataEntries(entries) {
    const normalizedEntries = [];
    let changed = false;
    try {
      for (const entry of entries) {
        if (!entry.file) {
          normalizedEntries.push(entry);
          continue;
        }
        if (entry.metadata.relativePath) {
          return { ok: true, changed: false, skipped: true, entries };
        }
        const normalizedName = reflectApply(
          normalizeString,
          entry.metadata.name,
          ['NFC']
        );
        if (normalizedName === entry.metadata.name) {
          normalizedEntries.push(entry);
          continue;
        }
        const value = new FileConstructor([entry.value], normalizedName, {
          type: entry.metadata.type,
          lastModified: entry.metadata.lastModified
        });
        const metadata = fileMetadata(value);
        if (
          !metadata ||
          metadata.name !== normalizedName ||
          metadata.size !== entry.metadata.size ||
          metadata.type !== entry.metadata.type ||
          metadata.lastModified !== entry.metadata.lastModified
        ) {
          return { ok: false, changed: false, skipped: false, entries };
        }
        normalizedEntries.push({
          name: entry.name,
          value,
          file: true,
          metadata
        });
        changed = true;
      }
    } catch (_) {
      return { ok: false, changed: false, skipped: false, entries };
    }
    return { ok: true, changed, skipped: false, entries: normalizedEntries };
  }

  function formDataEntriesMatch(actual, expected) {
    if (!actual || actual.length !== expected.length) return false;
    for (let index = 0; index < expected.length; index += 1) {
      const actualEntry = actual[index];
      const expectedEntry = expected[index];
      if (
        actualEntry.name !== expectedEntry.name ||
        actualEntry.file !== expectedEntry.file
      ) {
        return false;
      }
      if (!expectedEntry.file) {
        if (actualEntry.value !== expectedEntry.value) return false;
        continue;
      }
      const actualMetadata = actualEntry.metadata;
      const expectedMetadata = expectedEntry.metadata;
      if (
        !actualMetadata ||
        actualMetadata.name !== expectedMetadata.name ||
        actualMetadata.size !== expectedMetadata.size ||
        actualMetadata.type !== expectedMetadata.type ||
        actualMetadata.lastModified !== expectedMetadata.lastModified
      ) {
        return false;
      }
    }
    return true;
  }

  function appendFormDataEntries(formData, entries) {
    for (const entry of entries) {
      reflectApply(formDataAppendDescriptor.value, formData, [entry.name, entry.value]);
    }
  }

  function replaceFormDataEntries(formData, entries) {
    try {
      const current = snapshotFormData(formData);
      if (!current) return false;
      const names = new SetConstructor();
      for (const entry of current) names.add(entry.name);
      for (const name of names) {
        reflectApply(formDataDeleteDescriptor.value, formData, [name]);
      }
      appendFormDataEntries(formData, entries);
      return formDataEntriesMatch(snapshotFormData(formData), entries);
    } catch (_) {
      return false;
    }
  }

  function normalizeShadowFormData(event) {
    const formData = event && event.formData;
    if (!formData) return;
    const originalEntries = snapshotFormData(formData);
    if (!originalEntries) return;
    const normalized = normalizeFormDataEntries(originalEntries);
    if (!normalized.ok || normalized.skipped || !normalized.changed) return;

    try {
      const rebuilt = new FormDataConstructor();
      appendFormDataEntries(rebuilt, normalized.entries);
      if (!formDataEntriesMatch(snapshotFormData(rebuilt), normalized.entries)) return;
    } catch (_) {
      return;
    }

    if (replaceFormDataEntries(formData, normalized.entries)) return;
    replaceFormDataEntries(formData, originalEntries);
  }

  function observeShadowRoot(root) {
    try {
      reflectApply(nativeAddEventListener, root, ['input', normalizeShadowInput, true]);
      reflectApply(nativeAddEventListener, root, ['change', normalizeShadowInput, true]);
      reflectApply(nativeAddEventListener, root, ['formdata', normalizeShadowFormData, true]);
    } catch (_) {
      // A non-standard root must behave exactly as it did before this extension.
    }
  }

  const wrappers = {
    attachShadow(init) {
      const root = reflectApply(nativeAttachShadow, this, arguments);
      observeShadowRoot(root);
      return root;
    }
  };
  const attachShadow = wrappers.attachShadow;

  try {
    defineProperty(attachShadow, marker, { value: true });
    defineProperty(ElementConstructor.prototype, 'attachShadow', {
      ...attachShadowDescriptor,
      value: attachShadow
    });
  } catch (_) {
    // Descriptor conflicts are fail-open; FormData normalization remains active.
  }
})();

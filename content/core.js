(() => {
  'use strict';

  const API_KEY = '__NFC_FILENAME_NORMALIZER__';

  // Content scripts can be injected again when an extension is reloaded while a
  // document is still alive. Keep the first, internally consistent API instance.
  if (Object.prototype.hasOwnProperty.call(globalThis, API_KEY)) return;

  function normalizeName(name) {
    return typeof name === 'string' ? name.normalize('NFC') : name;
  }

  function isDirectoryFile(file) {
    return Boolean(
      file &&
      typeof file.webkitRelativePath === 'string' &&
      file.webkitRelativePath.length > 0
    );
  }

  function cloneFile(file, newName) {
    return new File([file], newName, {
      type: file.type,
      lastModified: file.lastModified
    });
  }

  function matchesFileSequence(actual, expected) {
    if (!actual || !expected) return false;

    let expectedFiles;
    try {
      expectedFiles = Array.from(expected);
    } catch (_) {
      return false;
    }

    if (actual.length !== expectedFiles.length) return false;

    for (let index = 0; index < expectedFiles.length; index += 1) {
      const actualFile = actual[index];
      const expectedFile = expectedFiles[index];

      if (!actualFile || !expectedFile) return false;
      if (actualFile.name !== expectedFile.name) return false;
      if (actualFile.size !== expectedFile.size) return false;
      if (actualFile.type !== expectedFile.type) return false;
      if (actualFile.lastModified !== expectedFile.lastModified) return false;
    }

    return true;
  }

  function result({
    originalFiles,
    normalizedFiles,
    files = null,
    ok,
    changed,
    skipped,
    reason = null
  }) {
    return {
      originalFiles,
      normalizedFiles,
      files,
      ok,
      changed,
      skipped,
      reason
    };
  }

  function normalizeFileArray(fileListLike) {
    let originalFiles;

    try {
      originalFiles = Array.from(fileListLike || []);
    } catch (_) {
      return result({
        originalFiles: [],
        normalizedFiles: [],
        ok: false,
        changed: false,
        skipped: false,
        reason: 'invalid-file-list'
      });
    }

    // Rebuilding a directory selection loses webkitRelativePath. Skip the
    // entire selection so that the website receives the untouched FileList.
    if (originalFiles.some(isDirectoryFile)) {
      return result({
        originalFiles,
        normalizedFiles: originalFiles.slice(),
        ok: true,
        changed: false,
        skipped: true,
        reason: 'directory-upload'
      });
    }

    let normalizedFiles;
    let changed = false;

    try {
      normalizedFiles = originalFiles.map((file) => {
        const normalizedName = normalizeName(file.name);
        if (normalizedName === file.name) return file;

        changed = true;
        return cloneFile(file, normalizedName);
      });
    } catch (_) {
      return result({
        originalFiles,
        normalizedFiles: originalFiles.slice(),
        ok: false,
        changed: false,
        skipped: false,
        reason: 'normalization-failed'
      });
    }

    let files;
    try {
      const transfer = new DataTransfer();
      for (const file of normalizedFiles) transfer.items.add(file);
      files = transfer.files;
    } catch (_) {
      return result({
        originalFiles,
        normalizedFiles,
        ok: false,
        changed,
        skipped: false,
        reason: 'file-list-build-failed'
      });
    }

    if (!matchesFileSequence(files, normalizedFiles)) {
      return result({
        originalFiles,
        normalizedFiles,
        ok: false,
        changed,
        skipped: false,
        reason: 'file-list-mismatch'
      });
    }

    return result({
      originalFiles,
      normalizedFiles,
      files,
      ok: true,
      changed,
      skipped: false
    });
  }

  const api = Object.freeze({
    normalizeName,
    isDirectoryFile,
    cloneFile,
    normalizeFileArray,
    matchesFileSequence
  });

  Object.defineProperty(globalThis, API_KEY, {
    value: api,
    configurable: false,
    enumerable: false,
    writable: false
  });
})();

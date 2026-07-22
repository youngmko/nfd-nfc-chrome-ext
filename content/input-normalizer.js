(() => {
  'use strict';

  const INSTALL_KEY = '__NFC_FILENAME_INPUT_NORMALIZER_INSTALLED__';
  if (globalThis[INSTALL_KEY]) return;

  const normalizer = globalThis.__NFC_FILENAME_NORMALIZER__;
  if (!normalizer) return;

  // Gmail/Chat need an ingress barrier because their uploader can retain the
  // File from the original event. Their site adapter owns file-input changes.
  if (globalThis.__NFC_FILENAME_SITE_COMPAT__?.handlesFileInputChange === true) {
    return;
  }

  Object.defineProperty(globalThis, INSTALL_KEY, {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false
  });

  function isFileInput(value) {
    return (
      typeof HTMLInputElement !== 'undefined' &&
      value instanceof HTMLInputElement &&
      value.type === 'file'
    );
  }

  function findFileInput(event) {
    let path = [];
    try {
      path = event.composedPath();
    } catch (_) {
      // Older event implementations may not expose composedPath().
    }

    const input = path.find(isFileInput);
    if (input) return input;

    return isFileInput(event.target) ? event.target : null;
  }

  function restoreOriginalFiles(input, originalFileList, originalFiles) {
    try {
      input.files = originalFileList;
      return normalizer.matchesFileSequence(input.files, originalFiles);
    } catch (_) {
      return false;
    }
  }

  function normalizeInputFiles(event) {
    const input = findFileInput(event);
    if (!input) return;

    let originalFileList;
    try {
      originalFileList = input.files;
    } catch (_) {
      return;
    }

    if (!originalFileList || originalFileList.length === 0) return;

    // Synthetic DataTransfer objects can hide a page-world webkitRelativePath
    // expando from the isolated world. The input attribute is also authoritative
    // for real directory pickers, so fail open before rebuilding their FileList.
    try {
      if (input.hasAttribute('webkitdirectory') || input.hasAttribute('directory')) {
        return;
      }
    } catch (_) {
      return;
    }

    const normalized = normalizer.normalizeFileArray(originalFileList);
    if (!normalized.ok || normalized.skipped || !normalized.changed || !normalized.files) {
      return;
    }

    let assignmentVerified = false;
    try {
      input.files = normalized.files;
      assignmentVerified = normalizer.matchesFileSequence(
        input.files,
        normalized.normalizedFiles
      );
    } catch (_) {
      // Verification and restoration below deliberately fail open.
    }

    if (!assignmentVerified) {
      restoreOriginalFiles(input, originalFileList, normalized.originalFiles);
    }

    // The trusted input/change event continues unchanged. Do not cancel it or
    // dispatch a synthetic replacement; downstream handlers should see it once.
  }

  window.addEventListener('input', normalizeInputFiles, true);
  window.addEventListener('change', normalizeInputFiles, true);
})();

(() => {
  'use strict';

  const INSTALL_KEY = '__NFC_FILENAME_FORMDATA_NORMALIZER_INSTALLED__';
  if (globalThis[INSTALL_KEY]) return;

  const normalizer = globalThis.__NFC_FILENAME_NORMALIZER__;
  if (
    !normalizer ||
    typeof File !== 'function' ||
    typeof normalizer.normalizeName !== 'function' ||
    typeof normalizer.isDirectoryFile !== 'function' ||
    typeof normalizer.cloneFile !== 'function' ||
    typeof normalizer.matchesFileSequence !== 'function'
  ) {
    return;
  }

  Object.defineProperty(globalThis, INSTALL_KEY, {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false
  });

  const fileNameGetter = Object.getOwnPropertyDescriptor(File.prototype, 'name')?.get;

  function isFile(value) {
    try {
      if (typeof fileNameGetter !== 'function') return false;
      // A native Web IDL getter is a reliable File brand check across realms.
      Reflect.apply(fileNameGetter, value, []);
      return true;
    } catch (_) {
      return false;
    }
  }

  function snapshotEntries(formData) {
    const entries = [];

    try {
      for (const [name, value] of formData.entries()) {
        if (typeof name !== 'string') return null;

        const file = isFile(value);
        if (!file && typeof value !== 'string') return null;

        entries.push({ name, value, file });
      }
    } catch (_) {
      return null;
    }

    return entries;
  }

  function normalizeEntries(entries) {
    const normalizedEntries = [];
    let changed = false;

    try {
      for (const entry of entries) {
        if (!entry.file) {
          normalizedEntries.push(entry);
          continue;
        }

        // Rebuilding any directory entry drops webkitRelativePath. Preserve the
        // whole FormData object untouched when one is present.
        if (normalizer.isDirectoryFile(entry.value)) {
          return { ok: true, changed: false, skipped: true, entries };
        }

        const normalizedName = normalizer.normalizeName(entry.value.name);
        if (typeof normalizedName !== 'string') {
          return { ok: false, changed: false, skipped: false, entries };
        }

        if (normalizedName === entry.value.name) {
          normalizedEntries.push(entry);
          continue;
        }

        const normalizedFile = normalizer.cloneFile(entry.value, normalizedName);
        const expectedFile = {
          name: normalizedName,
          size: entry.value.size,
          type: entry.value.type,
          lastModified: entry.value.lastModified
        };

        if (
          !isFile(normalizedFile) ||
          !normalizer.matchesFileSequence([normalizedFile], [expectedFile])
        ) {
          return { ok: false, changed: false, skipped: false, entries };
        }

        normalizedEntries.push({
          name: entry.name,
          value: normalizedFile,
          file: true
        });
        changed = true;
      }
    } catch (_) {
      return { ok: false, changed: false, skipped: false, entries };
    }

    return {
      ok: true,
      changed,
      skipped: false,
      entries: normalizedEntries
    };
  }

  function entriesMatch(actualEntries, expectedEntries) {
    if (!actualEntries || actualEntries.length !== expectedEntries.length) {
      return false;
    }

    const actualFiles = [];
    const expectedFiles = [];

    for (let index = 0; index < expectedEntries.length; index += 1) {
      const actual = actualEntries[index];
      const expected = expectedEntries[index];

      if (actual.name !== expected.name || actual.file !== expected.file) {
        return false;
      }

      if (expected.file) {
        actualFiles.push(actual.value);
        expectedFiles.push(expected.value);
      } else if (actual.value !== expected.value) {
        return false;
      }
    }

    try {
      return normalizer.matchesFileSequence(actualFiles, expectedFiles);
    } catch (_) {
      return false;
    }
  }

  function appendEntries(formData, entries) {
    for (const entry of entries) {
      formData.append(entry.name, entry.value);
    }
  }

  function clearEntries(formData) {
    const names = new Set();

    for (const [name] of formData.entries()) names.add(name);
    for (const name of names) formData.delete(name);
  }

  function buildAndVerify(entries) {
    try {
      const rebuilt = new FormData();
      appendEntries(rebuilt, entries);
      return entriesMatch(snapshotEntries(rebuilt), entries);
    } catch (_) {
      return false;
    }
  }

  function replaceAndVerify(formData, entries) {
    try {
      clearEntries(formData);
      appendEntries(formData, entries);
      return entriesMatch(snapshotEntries(formData), entries);
    } catch (_) {
      return false;
    }
  }

  function normalizeFormData(event) {
    const formData = event && event.formData;
    if (!formData) return;

    const originalEntries = snapshotEntries(formData);
    if (!originalEntries) return;

    const normalized = normalizeEntries(originalEntries);
    if (!normalized.ok || normalized.skipped || !normalized.changed) return;

    // Validate a complete reconstruction before touching the submitted data.
    if (!buildAndVerify(normalized.entries)) return;

    if (replaceAndVerify(formData, normalized.entries)) return;

    // Best-effort rollback. The event must always continue without cancellation.
    replaceAndVerify(formData, originalEntries);
  }

  window.addEventListener('formdata', normalizeFormData, true);
})();

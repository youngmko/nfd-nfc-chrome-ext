(() => {
  'use strict';

  const INSTALL_KEY = '__NFC_FILENAME_GMAIL_CHAT_INGRESS_INSTALLED__';
  const COMPAT_KEY = '__NFC_FILENAME_SITE_COMPAT__';
  if (globalThis[INSTALL_KEY]) return;

  const normalizer = globalThis.__NFC_FILENAME_NORMALIZER__;
  if (!normalizer || typeof HTMLInputElement !== 'function') return;

  function isMailChatRoute(url) {
    if (url.hostname !== 'mail.google.com') return false;
    if (url.pathname === '/chat' || url.pathname.startsWith('/chat/')) return true;

    const hashRoute = url.hash.replace(/^#/, '');
    return /^(?:chat|spaces?)(?:\/|$)/i.test(hashRoute);
  }

  function siteFromUrl(urlLike) {
    try {
      const url = new URL(urlLike);
      if (url.protocol !== 'https:') return null;
      if (url.hostname === 'chat.google.com') return 'chat';
      if (url.hostname === 'mail.google.com') {
        return isMailChatRoute(url) ? 'chat' : 'gmail';
      }
    } catch (_) {
      // about:blank and opaque documents are checked through ancestorOrigins.
    }
    return null;
  }

  function isLoopbackOrigin(origin) {
    try {
      const url = new URL(origin);
      return url.protocol === 'http:' && url.hostname === '127.0.0.1';
    } catch (_) {
      return false;
    }
  }

  function detectSite() {
    const directSite = siteFromUrl(location.href);
    if (directSite) return directSite;

    // This opt-in exists only for the loopback regression fixture. It does not
    // activate the adapter on ordinary web origins.
    if (location.hostname === '127.0.0.1') {
      const fixtureSite = new URLSearchParams(location.search).get('siteCompat');
      if (fixtureSite === 'gmail' || fixtureSite === 'chat') return fixtureSite;
      if (fixtureSite === 'integrated-space') return 'gmail';
    }

    if (!['about:', 'blob:', 'data:'].includes(location.protocol)) return null;

    try {
      const ancestors = location.ancestorOrigins;
      for (let index = 0; index < ancestors.length; index += 1) {
        const inheritedSite = siteFromUrl(ancestors[index]);
        if (inheritedSite) return inheritedSite;
        if (isLoopbackOrigin(ancestors[index])) {
          if (globalThis.name === 'nfc-gmail-compat-fixture') return 'gmail';
          if (globalThis.name === 'nfc-chat-compat-fixture') return 'chat';
        }
      }
    } catch (_) {
      // Without a verifiable Gmail/Chat ancestor the generic path is safer.
    }
    return null;
  }

  const site = detectSite();
  if (!site) return;

  const replayingInputs = new WeakSet();
  const pendingChanges = new WeakMap();

  function isFileInput(value) {
    return value instanceof HTMLInputElement && value.type === 'file';
  }

  function inputFromEvent(event) {
    if (isFileInput(event.target)) return event.target;
    try {
      for (const value of event.composedPath()) {
        if (isFileInput(value)) return value;
      }
    } catch (_) {
      // A regular Gmail/Chat file input is exposed as event.target.
    }
    return null;
  }

  function eventElement(event) {
    try {
      for (const value of event.composedPath()) {
        if (value instanceof Element) return value;
      }
    } catch (_) {
      // Fall back to target below.
    }
    return event.target instanceof Element ? event.target : null;
  }

  const CHAT_MESSAGE_SELECTOR = [
    '[aria-label="Message"]',
    '[aria-label="Message body"]',
    '[aria-label="Type a message"]',
    '[data-topic-id]',
    '[role="textbox"]'
  ].join(',');
  const CHAT_SCOPE_SELECTOR = `[role="dialog"],${CHAT_MESSAGE_SELECTOR}`;

  function eligibleFileInputs(root) {
    try {
      return Array.from(root.querySelectorAll('input[type="file"]'))
        .filter((input) => !inputIsDirectoryPicker(input));
    } catch (_) {
      return [];
    }
  }

  function uniqueFileInput(inputs) {
    const multipleInputs = inputs.filter((input) => input.multiple);
    if (multipleInputs.length === 1) return multipleInputs[0];
    if (inputs.length === 1) return inputs[0];
    return null;
  }

  function hasForeignChatScope(container, anchor) {
    let matches;
    try {
      matches = Array.from(container.querySelectorAll(CHAT_SCOPE_SELECTOR));
      if (container.matches(CHAT_SCOPE_SELECTOR)) matches.unshift(container);
    } catch (_) {
      return true;
    }

    // Nested markers on the anchor's own ancestor/descendant chain describe
    // one composer. Any disjoint marker means this container has crossed into
    // another thread, even when the common container is itself a marker.
    return matches.some((candidate) =>
      !candidate.contains(anchor) && !anchor.contains(candidate)
    );
  }

  function findNearestChatFileInput(fromElement) {
    let anchor = null;
    try {
      anchor = fromElement?.closest(CHAT_SCOPE_SELECTOR) || null;
    } catch (_) {
      return null;
    }

    if (!anchor) {
      const documentInputs = eligibleFileInputs(document);
      return documentInputs.length === 1 ? documentInputs[0] : null;
    }

    // Chat commonly keeps its hidden file input beside, rather than inside,
    // the message textbox. Walk only through its ancestors, accepting the
    // first unique candidate before another composer/thread enters the scope.
    for (
      let container = anchor;
      container && container !== document.body && container !== document.documentElement;
      container = container.parentElement
    ) {
      if (hasForeignChatScope(container, anchor)) break;
      const inputs = eligibleFileInputs(container);
      if (inputs.length > 0) return uniqueFileInput(inputs);
    }

    // In the production Chat/Space DOM the shared hidden upload input can live
    // outside the message/thread subtree. Historical messages therefore enter
    // the ancestor tree before the input does. v1.3 handled that layout with a
    // document fallback. Keep the fallback safe by accepting it only when the
    // upload input is unambiguous (including one `multiple` upload input among
    // unrelated single-file pickers such as avatar inputs).
    return uniqueFileInput(eligibleFileInputs(document));
  }

  function eventUsesChatTopology(fromElement) {
    // A mail.google.com document can switch between Mail and Chat surfaces as
    // a single-page app. Re-evaluate that host below instead of freezing the
    // document_start route. Standalone/inherited Chat remains unambiguous.
    if (site === 'chat' && location.hostname !== 'mail.google.com') return true;

    if (fromElement) {
      try {
        // A Gmail compose dialog can remain open while the mail.google.com
        // document is on a Chat route. It remains the stronger ownership
        // boundary for that event and still needs Gmail's drop cleanup.
        if (fromElement.closest('[role="dialog"]')) return false;
      } catch (_) {
        return false;
      }
    }

    // Gmail and Chat can switch routes without replacing the document. Check
    // the current URL at event time instead of relying only on document_start.
    try {
      if (siteFromUrl(location.href) === 'chat') return true;
    } catch (_) {
      // Fall through to the DOM topology check.
    }

    if (!fromElement) return false;
    try {
      // Outside a Gmail compose dialog, Chat/Space message markers use the
      // sibling-aware ancestor search.
      return Boolean(fromElement.closest(CHAT_MESSAGE_SELECTOR));
    } catch (_) {
      return false;
    }
  }

  function resolveFileInput(event) {
    const fromElement = eventElement(event);
    if (eventUsesChatTopology(fromElement)) {
      const input = findNearestChatFileInput(fromElement);
      return input ? { input, surface: 'chat' } : null;
    }

    let scope = null;
    try {
      scope = fromElement?.closest('[role="dialog"]') || null;
    } catch (_) {
      return null;
    }

    if (scope) {
      const scopedInputs = eligibleFileInputs(scope);
      const input = uniqueFileInput(scopedInputs);
      if (input) return { input, surface: 'gmail' };
      // Never escape a recognized Gmail compose scope. A document-level input
      // can belong to another draft, and choosing it would misroute the file.
      return null;
    }

    // Falling back to the first input can attach a file to another draft when
    // several compose windows are open. Ambiguity must remain fail-open.
    const documentInputs = eligibleFileInputs(document);
    return documentInputs.length === 1
      ? { input: documentInputs[0], surface: 'gmail' }
      : null;
  }

  function inputIsDirectoryPicker(input) {
    try {
      return input.hasAttribute('webkitdirectory') || input.hasAttribute('directory');
    } catch (_) {
      return true;
    }
  }

  function assignNormalizedFiles(input, fileListLike) {
    if (!isFileInput(input) || inputIsDirectoryPicker(input)) return null;

    const normalized = normalizer.normalizeFileArray(fileListLike);
    if (
      !normalized.ok ||
      normalized.skipped ||
      !normalized.changed ||
      !normalized.files
    ) {
      return null;
    }

    let previousFileList = null;
    let previousFiles = [];
    try {
      previousFileList = input.files;
      previousFiles = Array.from(previousFileList || []);
      input.files = normalized.files;
      if (
        normalizer.matchesFileSequence(input.files, normalized.normalizedFiles)
      ) {
        return normalized;
      }
    } catch (_) {
      // Restore below and leave the site's original event untouched.
    }

    try {
      input.files = previousFileList;
      normalizer.matchesFileSequence(input.files, previousFiles);
    } catch (_) {
      // Best-effort rollback; the original browser event still continues.
    }
    return null;
  }

  function createReplayEvents() {
    try {
      return {
        input: new Event('input', { bubbles: true }),
        change: new Event('change', { bubbles: true })
      };
    } catch (_) {
      return null;
    }
  }

  function replaySelection(input, events, { inputEvent = true, changeEvent = true } = {}) {
    replayingInputs.add(input);
    try {
      if (inputEvent) input.dispatchEvent(events.input);
      if (changeEvent) input.dispatchEvent(events.change);
    } finally {
      replayingInputs.delete(input);
    }
  }

  function clearPendingChange(input) {
    const pending = pendingChanges.get(input);
    if (!pending) return null;
    clearTimeout(pending.timeout);
    pendingChanges.delete(input);
    return pending;
  }

  function rememberPendingChange(input, expectedFiles) {
    clearPendingChange(input);
    const pending = {
      expectedFiles,
      timeout: 0
    };
    pending.timeout = setTimeout(() => {
      if (pendingChanges.get(input) === pending) pendingChanges.delete(input);
    }, 1000);
    pendingChanges.set(input, pending);
  }

  function stopOriginalEvent(event, { preventDefault = false } = {}) {
    if (preventDefault) event.preventDefault();
    event.stopImmediatePropagation();
    event.stopPropagation();
  }

  function handleInput(event) {
    const input = inputFromEvent(event);
    if (!input || replayingInputs.has(input)) return;

    let files;
    try {
      files = input.files;
    } catch (_) {
      return;
    }
    if (!files || files.length === 0) return;

    const normalized = assignNormalizedFiles(input, files);
    if (!normalized) return;

    rememberPendingChange(input, normalized.normalizedFiles);
    // Preserve the original input event, as v1.3 did. Page listeners receive a
    // trusted picker event when the browser supplied one, but target.files is
    // already the verified NFC FileList before propagation continues.
  }

  function handleChange(event) {
    const input = inputFromEvent(event);
    if (!input || replayingInputs.has(input)) return;

    let files;
    try {
      files = input.files;
    } catch (_) {
      return;
    }
    if (!files || files.length === 0) {
      clearPendingChange(input);
      return;
    }

    const replayEvents = createReplayEvents();
    if (!replayEvents) return;

    const pending = pendingChanges.get(input) || null;
    const normalized = assignNormalizedFiles(input, files);
    if (
      !normalized &&
      (!pending || !normalizer.matchesFileSequence(input.files, pending.expectedFiles))
    ) {
      clearPendingChange(input);
      return;
    }

    // Gmail can retain the File attached to the original event. Do not let that
    // event reach its uploader; deliver one replacement after NFC assignment.
    clearPendingChange(input);
    stopOriginalEvent(event);
    replaySelection(input, replayEvents, { inputEvent: !pending });
  }

  function handleDrop(event) {
    const transfer = event.dataTransfer;
    if (!transfer || !transfer.files || transfer.files.length === 0) return;

    const resolution = resolveFileInput(event);
    const replayEvents = createReplayEvents();
    if (
      !resolution ||
      !replayEvents ||
      !assignNormalizedFiles(resolution.input, transfer.files)
    ) {
      return;
    }

    stopOriginalEvent(event, { preventDefault: true });
    replaySelection(resolution.input, replayEvents);

    if (resolution.surface === 'gmail') {
      const target = eventElement(event) || document;
      setTimeout(() => {
        try {
          target.dispatchEvent(new DragEvent('drop', {
            bubbles: true,
            cancelable: true,
            dataTransfer: new DataTransfer()
          }));
          document.dispatchEvent(new DragEvent('dragleave', {
            bubbles: true,
            cancelable: true
          }));
          document.dispatchEvent(new DragEvent('dragend', {
            bubbles: true,
            cancelable: true
          }));
        } catch (_) {
          // Overlay cleanup is optional and must never affect the upload.
        }
      }, 0);
    }
  }

  function clipboardFiles(clipboardData) {
    const itemFiles = [];
    try {
      for (const item of Array.from(clipboardData.items || [])) {
        if (!item || item.kind !== 'file') continue;
        const file = item.getAsFile();
        if (file) itemFiles.push(file);
      }
    } catch (_) {
      return [];
    }
    if (itemFiles.length > 0) return itemFiles;
    try {
      return Array.from(clipboardData.files || []);
    } catch (_) {
      return [];
    }
  }

  function handlePaste(event) {
    const clipboardData = event.clipboardData;
    if (!clipboardData) return;

    const files = clipboardFiles(clipboardData);
    if (files.length === 0) return;

    const resolution = resolveFileInput(event);
    const replayEvents = createReplayEvents();
    if (
      !resolution ||
      !replayEvents ||
      !assignNormalizedFiles(resolution.input, files)
    ) {
      return;
    }

    stopOriginalEvent(event, { preventDefault: true });
    replaySelection(resolution.input, replayEvents);
  }

  try {
    window.addEventListener('input', handleInput, true);
    window.addEventListener('change', handleChange, true);
    window.addEventListener('drop', handleDrop, true);
    window.addEventListener('paste', handlePaste, true);
    Object.defineProperty(globalThis, INSTALL_KEY, {
      value: true,
      configurable: false,
      enumerable: false,
      writable: false
    });
    Object.defineProperty(globalThis, COMPAT_KEY, {
      value: Object.freeze({ handlesFileInputChange: true, site }),
      configurable: false,
      enumerable: false,
      writable: false
    });
  } catch (_) {
    try {
      window.removeEventListener('input', handleInput, true);
      window.removeEventListener('change', handleChange, true);
      window.removeEventListener('drop', handleDrop, true);
      window.removeEventListener('paste', handlePaste, true);
    } catch (_) {
      // Best-effort cleanup only.
    }
    // Without the compatibility marker input-normalizer.js remains the fallback.
  }
})();

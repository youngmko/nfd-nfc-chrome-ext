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

  const FileConstructor = globalThis.File;
  if (typeof FileConstructor !== 'function') return;

  const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  const defineProperty = Object.defineProperty;
  const reflectApply = Reflect.apply;
  const normalizeString = String.prototype.normalize;
  const hasOwnProperty = Object.prototype.hasOwnProperty;
  const marker = Symbol.for(
    'nfd-nfc-chrome-ext.chatgpt-file-name-normalizer'
  );
  const prototype = FileConstructor.prototype;
  const nameDescriptor = getOwnPropertyDescriptor(prototype, 'name');
  const relativePathGetter = getOwnPropertyDescriptor(
    prototype,
    'webkitRelativePath'
  )?.get;

  if (
    typeof normalizeString !== 'function' ||
    !nameDescriptor ||
    typeof nameDescriptor.get !== 'function' ||
    !nameDescriptor.configurable
  ) {
    return;
  }

  const nativeNameGetter = nameDescriptor.get;
  try {
    if (nativeNameGetter[marker]) return;
  } catch (_) {
    return;
  }

  function hasRelativePath(file) {
    try {
      if (
        typeof relativePathGetter === 'function' &&
        reflectApply(relativePathGetter, file, [])
      ) {
        return true;
      }

      // Synthetic regression Files cannot set Chromium's internal relative
      // path. An own primitive value still represents a directory upload.
      const ownRelativePath = getOwnPropertyDescriptor(
        file,
        'webkitRelativePath'
      );
      return Boolean(
        ownRelativePath &&
        reflectApply(hasOwnProperty, ownRelativePath, ['value']) &&
        typeof ownRelativePath.value === 'string' &&
        ownRelativePath.value.length > 0
      );
    } catch (_) {
      return true;
    }
  }

  const wrappers = {
    get name() {
      // Call the native getter first so its receiver validation and exception
      // behavior remain synchronous and unchanged.
      const name = reflectApply(nativeNameGetter, this, []);
      if (hasRelativePath(this)) return name;

      try {
        return reflectApply(normalizeString, name, ['NFC']);
      } catch (_) {
        return name;
      }
    }
  };
  const nameGetter = getOwnPropertyDescriptor(wrappers, 'name')?.get;
  if (typeof nameGetter !== 'function') return;

  try {
    defineProperty(nameGetter, marker, { value: true });
    defineProperty(prototype, 'name', {
      get: nameGetter,
      set: nameDescriptor.set,
      configurable: nameDescriptor.configurable,
      enumerable: nameDescriptor.enumerable
    });
    if (getOwnPropertyDescriptor(prototype, 'name')?.get !== nameGetter) {
      throw new TypeError('File.name getter wrapper mismatch');
    }
    defineProperty(globalThis, marker, {
      value: true,
      configurable: false,
      enumerable: false,
      writable: false
    });
  } catch (_) {
    try {
      if (getOwnPropertyDescriptor(prototype, 'name')?.get === nameGetter) {
        defineProperty(prototype, 'name', nameDescriptor);
      }
    } catch (_) {
      // Leave the native getter intact whenever installation cannot finish.
    }
  }
})();

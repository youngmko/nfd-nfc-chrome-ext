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

  function isLoopbackFixture() {
    if (
      location.protocol !== 'http:' ||
      location.hostname !== '127.0.0.1'
    ) {
      return false;
    }

    try {
      return new URLSearchParamsConstructor(location.search)
        .get('siteCompat') === 'chatgpt';
    } catch (_) {
      return false;
    }
  }

  function isChatGptDocument() {
    if (isChatGptUrl(location.href) || isChatGptUrl(location.origin)) return true;
    if (isLoopbackFixture()) return true;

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

  const ResponseConstructor = globalThis.Response;
  const PromiseConstructor = globalThis.Promise;
  if (
    typeof ResponseConstructor !== 'function' ||
    typeof PromiseConstructor !== 'function'
  ) {
    return;
  }

  const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  const defineProperty = Object.defineProperty;
  const reflectApply = Reflect.apply;
  const hasOwnProperty = Object.prototype.hasOwnProperty;
  const normalizeString = String.prototype.normalize;
  const marker = Symbol.for(
    'nfd-nfc-chrome-ext.chatgpt-library-reuse-normalizer'
  );
  const responsePrototype = ResponseConstructor.prototype;
  const jsonDescriptor = getOwnPropertyDescriptor(responsePrototype, 'json');
  const responseUrlGetter = getOwnPropertyDescriptor(
    responsePrototype,
    'url'
  )?.get;
  const promiseThen = getOwnPropertyDescriptor(
    PromiseConstructor.prototype,
    'then'
  )?.value;

  if (
    typeof normalizeString !== 'function' ||
    !jsonDescriptor ||
    typeof jsonDescriptor.value !== 'function' ||
    (!jsonDescriptor.configurable && !jsonDescriptor.writable) ||
    typeof responseUrlGetter !== 'function' ||
    typeof promiseThen !== 'function'
  ) {
    return;
  }

  const nativeJson = jsonDescriptor.value;
  try {
    if (nativeJson[marker]) return;
  } catch (_) {
    return;
  }

  function ownDataValue(object, propertyName) {
    if (!object || typeof object !== 'object') return null;

    const descriptor = getOwnPropertyDescriptor(object, propertyName);
    if (
      !descriptor ||
      !reflectApply(hasOwnProperty, descriptor, ['value'])
    ) {
      return null;
    }
    return descriptor;
  }

  function nonEmptyStringDescriptor(object, propertyName) {
    const descriptor = ownDataValue(object, propertyName);
    if (
      !descriptor ||
      typeof descriptor.value !== 'string' ||
      descriptor.value.length === 0
    ) {
      return null;
    }
    return descriptor;
  }

  function isLibraryReuseResponse(response) {
    try {
      const rawUrl = reflectApply(responseUrlGetter, response, []);
      const url = new URLConstructor(rawUrl);
      if (url.pathname !== '/backend-api/files/library/reuse') return false;
      if (isChatGptUrl(url)) {
        return url.search === '' && url.hash === '';
      }

      return (
        isLoopbackFixture() &&
        url.origin === location.origin
      );
    } catch (_) {
      return false;
    }
  }

  function suppressDecomposedLibraryHit(value) {
    let reusableDescriptor;
    let replacementInstalled = false;

    try {
      reusableDescriptor = ownDataValue(value, 'reusable_library_file');
      const reusable = reusableDescriptor?.value;
      const fileId = nonEmptyStringDescriptor(reusable, 'file_id');
      const libraryFileId = nonEmptyStringDescriptor(
        reusable,
        'library_file_id'
      );
      const fileName = nonEmptyStringDescriptor(reusable, 'file_name');
      if (!fileId || !libraryFileId || !fileName) return value;

      const normalizedName = reflectApply(
        normalizeString,
        fileName.value,
        ['NFC']
      );
      if (normalizedName === fileName.value) return value;

      defineProperty(value, 'reusable_library_file', {
        ...reusableDescriptor,
        value: undefined
      });
      replacementInstalled = true;

      const installed = ownDataValue(value, 'reusable_library_file');
      if (installed?.value === undefined) return value;
    } catch (_) {
      // Roll back below if a partially installed value became visible.
    }

    if (replacementInstalled) {
      try {
        defineProperty(value, 'reusable_library_file', reusableDescriptor);
      } catch (_) {
        // Response parsing must remain successful if rollback is unavailable.
      }
    }
    return value;
  }

  const wrappers = {
    json() {
      // Invoke the native body consumer first so receiver checks, bodyUsed and
      // synchronous exceptions remain native even for non-Response receivers.
      const promise = reflectApply(nativeJson, this, arguments);
      if (!isLibraryReuseResponse(this)) return promise;

      try {
        return reflectApply(promiseThen, promise, [
          suppressDecomposedLibraryHit
        ]);
      } catch (_) {
        return promise;
      }
    }
  };
  const json = wrappers.json;

  try {
    defineProperty(json, marker, { value: true });
    defineProperty(responsePrototype, 'json', {
      value: json,
      configurable: jsonDescriptor.configurable,
      enumerable: jsonDescriptor.enumerable,
      writable: jsonDescriptor.writable
    });
    if (getOwnPropertyDescriptor(responsePrototype, 'json')?.value !== json) {
      throw new TypeError('Response.json wrapper mismatch');
    }
    defineProperty(globalThis, marker, {
      value: true,
      configurable: false,
      enumerable: false,
      writable: false
    });
  } catch (_) {
    try {
      if (getOwnPropertyDescriptor(responsePrototype, 'json')?.value === json) {
        defineProperty(responsePrototype, 'json', jsonDescriptor);
      }
    } catch (_) {
      // Leave the native response method intact if installation cannot finish.
    }
  }
})();

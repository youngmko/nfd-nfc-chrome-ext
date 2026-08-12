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

  const JSONObject = globalThis.JSON;
  if (!JSONObject || typeof JSONObject !== 'object') return;

  const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  const defineProperty = Object.defineProperty;
  const reflectApply = Reflect.apply;
  const hasOwnProperty = Object.prototype.hasOwnProperty;
  const normalizeString = String.prototype.normalize;
  const marker = Symbol.for(
    'nfd-nfc-chrome-ext.chatgpt-upload-response-normalizer'
  );
  const parseDescriptor = getOwnPropertyDescriptor(JSONObject, 'parse');

  if (
    typeof normalizeString !== 'function' ||
    !parseDescriptor ||
    typeof parseDescriptor.value !== 'function' ||
    (!parseDescriptor.configurable && !parseDescriptor.writable)
  ) {
    return;
  }

  const nativeParse = parseDescriptor.value;
  try {
    if (nativeParse[marker]) return;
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

  function normalizeUploadMetadata(value) {
    let extraDescriptor;
    let nameDescriptor;
    let normalizedName;

    try {
      extraDescriptor = ownDataValue(value, 'extra');
      const extra = extraDescriptor?.value;
      nameDescriptor = ownDataValue(extra, 'library_file_name');
      if (!nameDescriptor || typeof nameDescriptor.value !== 'string') {
        return value;
      }

      normalizedName = reflectApply(
        normalizeString,
        nameDescriptor.value,
        ['NFC']
      );
      if (normalizedName === nameDescriptor.value) return value;

      defineProperty(extra, 'library_file_name', {
        ...nameDescriptor,
        value: normalizedName
      });
      const installed = getOwnPropertyDescriptor(extra, 'library_file_name');
      if (
        installed &&
        reflectApply(hasOwnProperty, installed, ['value']) &&
        installed.value === normalizedName
      ) {
        return value;
      }
    } catch (_) {
      // Roll back below if a partially installed value became visible.
    }

    try {
      const extra = extraDescriptor?.value;
      const installed = ownDataValue(extra, 'library_file_name');
      if (installed?.value === normalizedName) {
        defineProperty(extra, 'library_file_name', nameDescriptor);
      }
    } catch (_) {
      // JSON parsing must remain successful if metadata rewriting is unavailable.
    }
    return value;
  }

  const methods = {
    parse(text, reviver) {
      const value = reflectApply(nativeParse, this, arguments);

      // A reviver may intentionally create arbitrary objects or accessors.
      // ChatGPT's upload event parser does not use one, so preserve that API
      // surface exactly instead of inspecting a reviver-produced value.
      if (typeof reviver === 'function') return value;
      return normalizeUploadMetadata(value);
    }
  };
  const parse = methods.parse;

  try {
    defineProperty(parse, marker, { value: true });
    defineProperty(JSONObject, 'parse', {
      value: parse,
      configurable: parseDescriptor.configurable,
      enumerable: parseDescriptor.enumerable,
      writable: parseDescriptor.writable
    });
    if (getOwnPropertyDescriptor(JSONObject, 'parse')?.value !== parse) {
      throw new TypeError('JSON.parse wrapper mismatch');
    }
    defineProperty(globalThis, marker, {
      value: true,
      configurable: false,
      enumerable: false,
      writable: false
    });
  } catch (_) {
    try {
      if (getOwnPropertyDescriptor(JSONObject, 'parse')?.value === parse) {
        defineProperty(JSONObject, 'parse', parseDescriptor);
      }
    } catch (_) {
      // Leave the native parser intact whenever installation cannot finish.
    }
  }
})();

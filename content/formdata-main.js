(() => {
  'use strict';

  const FormDataConstructor = globalThis.FormData;
  const FileConstructor = globalThis.File;
  const BlobConstructor = globalThis.Blob;

  if (
    typeof FormDataConstructor !== 'function' ||
    typeof FileConstructor !== 'function' ||
    typeof BlobConstructor !== 'function'
  ) {
    return;
  }

  const formDataPrototype = FormDataConstructor.prototype;
  const filePrototype = FileConstructor.prototype;
  const blobPrototype = BlobConstructor.prototype;
  const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  const defineProperty = Object.defineProperty;
  const reflectApply = Reflect.apply;
  const normalizeString = String.prototype.normalize;
  const marker = Symbol.for('nfd-nfc-chrome-ext.formdata-method-wrapper');

  if (typeof normalizeString !== 'function') return;

  const appendDescriptor = getOwnPropertyDescriptor(formDataPrototype, 'append');
  const setDescriptor = getOwnPropertyDescriptor(formDataPrototype, 'set');
  const fileNameGetter = getOwnPropertyDescriptor(filePrototype, 'name')?.get;
  const fileLastModifiedGetter = getOwnPropertyDescriptor(
    filePrototype,
    'lastModified'
  )?.get;
  const fileRelativePathGetter = getOwnPropertyDescriptor(
    filePrototype,
    'webkitRelativePath'
  )?.get;
  const blobSizeGetter = getOwnPropertyDescriptor(blobPrototype, 'size')?.get;
  const blobTypeGetter = getOwnPropertyDescriptor(blobPrototype, 'type')?.get;

  if (
    !appendDescriptor ||
    typeof appendDescriptor.value !== 'function' ||
    !setDescriptor ||
    typeof setDescriptor.value !== 'function' ||
    typeof fileNameGetter !== 'function' ||
    typeof fileLastModifiedGetter !== 'function' ||
    typeof blobSizeGetter !== 'function' ||
    typeof blobTypeGetter !== 'function'
  ) {
    return;
  }

  function isWrapped(method) {
    try {
      return Boolean(method && method[marker]);
    } catch (_) {
      return false;
    }
  }

  if (isWrapped(appendDescriptor.value) && isWrapped(setDescriptor.value)) return;

  function readBlobMetadata(value) {
    try {
      return {
        size: reflectApply(blobSizeGetter, value, []),
        type: reflectApply(blobTypeGetter, value, [])
      };
    } catch (_) {
      return null;
    }
  }

  function readFileMetadata(value) {
    let name;
    try {
      // This native getter is also a cross-realm File brand check.
      name = reflectApply(fileNameGetter, value, []);
    } catch (_) {
      return null;
    }

    // Once the File brand check succeeds, let later inspection failures reach
    // invoke(), which will use the original arguments instead of treating a
    // partially inspectable File as a plain Blob.
    const lastModified = reflectApply(fileLastModifiedGetter, value, []);
    let relativePath = '';

    if (typeof fileRelativePathGetter === 'function') {
      relativePath = reflectApply(fileRelativePathGetter, value, []);
    } else {
      relativePath = value.webkitRelativePath;
    }

    const blob = readBlobMetadata(value);
    if (!blob) throw new TypeError('Unable to inspect File data');

    return {
      name,
      lastModified,
      relativePath,
      size: blob.size,
      type: blob.type
    };
  }

  function normalizeName(name) {
    if (typeof name !== 'string') return name;
    return reflectApply(normalizeString, name, ['NFC']);
  }

  function copyArguments(argsLike) {
    const args = new Array(argsLike.length);
    for (let index = 0; index < argsLike.length; index += 1) {
      args[index] = argsLike[index];
    }
    return args;
  }

  function transformedArguments(argsLike) {
    if (argsLike.length < 2) return null;

    const value = argsLike[1];
    const fileMetadata = readFileMetadata(value);

    // A directory File must retain its browser-managed relative path.
    if (fileMetadata && fileMetadata.relativePath) return null;

    const blobMetadata = fileMetadata ? fileMetadata : readBlobMetadata(value);
    if (!blobMetadata) return null;

    // A supplied filename overrides a File's own name. Only primitive strings
    // are normalized so Web IDL coercion order and side effects stay native.
    if (argsLike.length >= 3) {
      if (typeof argsLike[2] !== 'string') return null;

      const normalizedFilename = normalizeName(argsLike[2]);
      if (normalizedFilename === argsLike[2]) return null;

      const args = copyArguments(argsLike);
      args[2] = normalizedFilename;
      return args;
    }

    if (!fileMetadata) return null;

    const normalizedFilename = normalizeName(fileMetadata.name);
    if (normalizedFilename === fileMetadata.name) return null;

    const normalizedFile = new FileConstructor([value], normalizedFilename, {
      type: fileMetadata.type,
      lastModified: fileMetadata.lastModified
    });
    const normalizedMetadata = readFileMetadata(normalizedFile);

    if (
      !normalizedMetadata ||
      normalizedMetadata.name !== normalizedFilename ||
      normalizedMetadata.size !== fileMetadata.size ||
      normalizedMetadata.type !== fileMetadata.type ||
      normalizedMetadata.lastModified !== fileMetadata.lastModified
    ) {
      return null;
    }

    const args = copyArguments(argsLike);
    args[1] = normalizedFile;
    return args;
  }

  function invoke(nativeMethod, receiver, argsLike) {
    let args = null;

    try {
      args = transformedArguments(argsLike);
    } catch (_) {
      // Preparation failures fall through to the untouched native call.
    }

    return reflectApply(nativeMethod, receiver, args || argsLike);
  }

  const nativeAppend = appendDescriptor.value;
  const nativeSet = setDescriptor.value;

  // Concise methods are non-constructable and retain the native operations'
  // names and arity, in addition to forwarding their receiver and arguments.
  const wrappers = {
    append(name, value) {
      return invoke(nativeAppend, this, arguments);
    },
    set(name, value) {
      return invoke(nativeSet, this, arguments);
    }
  };
  const append = wrappers.append;
  const set = wrappers.set;

  try {
    defineProperty(append, marker, { value: true });
    defineProperty(set, marker, { value: true });
  } catch (_) {
    return;
  }

  const patches = [];
  if (!isWrapped(nativeAppend)) {
    patches.push(['append', appendDescriptor, { ...appendDescriptor, value: append }]);
  }
  if (!isWrapped(nativeSet)) {
    patches.push(['set', setDescriptor, { ...setDescriptor, value: set }]);
  }

  const applied = [];
  try {
    for (const [name, originalDescriptor, replacementDescriptor] of patches) {
      defineProperty(formDataPrototype, name, replacementDescriptor);
      applied.push([name, originalDescriptor]);
    }
  } catch (_) {
    for (let index = applied.length - 1; index >= 0; index -= 1) {
      try {
        defineProperty(formDataPrototype, applied[index][0], applied[index][1]);
      } catch (_) {
        // Leave the realm usable even when another script races descriptor edits.
      }
    }
  }
})();

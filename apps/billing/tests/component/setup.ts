import * as matchers from '@testing-library/jest-dom/matchers';
import { cleanup } from '@testing-library/react';
import { afterEach, expect } from 'vitest';

// Network egress is blocked by the shared no-network.setup.ts (wired in vitest.config).

function readBlob(read: (reader: FileReader) => void): Promise<string | ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string | ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    read(reader);
  });
}

// jsdom's Blob implements slice() and nothing else, so anything reading a File the way browser code
// does has to go through FileReader.
function polyfillBlobReaders(): void {
  const blobPrototype = Blob.prototype as Partial<Blob>;
  if (!blobPrototype.text) {
    blobPrototype.text = function (this: Blob): Promise<string> {
      return readBlob((reader) => reader.readAsText(this)) as Promise<string>;
    };
  }
  if (!blobPrototype.arrayBuffer) {
    blobPrototype.arrayBuffer = function (this: Blob): Promise<ArrayBuffer> {
      return readBlob((reader) => reader.readAsArrayBuffer(this)) as Promise<ArrayBuffer>;
    };
  }
}

// jsdom has no layout, so it leaves out the geometry calls ProseMirror makes on every click and edit. Its
// focus() also moves the caret to the start of the element, where a browser keeps the caret a click placed.
function polyfillEditableText(): void {
  document.elementFromPoint ??= () => null;
  Range.prototype.getClientRects ??= () => Object.assign([], { item: () => null });
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions): void {
    const selection = document.getSelection();
    const editable = this.getAttribute('contenteditable') === 'true' && this.contains(selection?.anchorNode ?? null);
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection ?? {};
    focus.call(this, options);
    if (editable && anchorNode && focusNode)
      selection?.setBaseAndExtent(anchorNode, anchorOffset ?? 0, focusNode, focusOffset ?? 0);
  };
}

expect.extend(matchers);
polyfillBlobReaders();
polyfillEditableText();

afterEach(() => {
  cleanup();
});

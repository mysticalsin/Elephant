# Bid Pipeline store

The staff section is labelled Bid Pipeline. The routes, tables and audit actions stay `knowledge`. This page is the store a later proposal step will read. It does not draft a proposal.

## What runs without a model

Parsing, deduplication, chunking, metadata, search and field extraction are rules and libraries.

- PDF, DOCX, XLSX, PPTX, TXT and MD are read with unpdf, mammoth and JSZip. The same file bytes do not add a version.
- A PDF page with a usable text layer keeps that text. The layer is the source.
- PNG, JPEG, and a PDF page with no usable text layer are read in the browser with Tesseract before the file is saved. The person sees the text and the confidence, and can correct the text. A page under 60 is stored with `low` set. It is not treated as settled text.
- The Worker does not run OCR. There is no OCR binding and no paid OCR API.
- Chunks are heading-sized pieces of the stored text. Search is FTS5 with BM25. A hit is the passage itself: the item, the chunk, the character span and the provenance.

No language-model call is added in this change.

## Where a model comes later

Two later steps need judgment, so they are the ones that should call a model:

- Drafting a proposal from passages this search already returned.
- Checking a claim against the exact span that was quoted.

Storing a file, reading its text, and finding a passage do not need that judgment. Those stay on the rules above. The model, when it is added, should quote a span this store can point at. It should not be the thing that extracts the text.

## OCR in the browser

Tesseract.js (Apache-2.0) runs in a same-origin Web Worker. The worker script, the LSTM wasm glue and `eng.traineddata.gz` are files under `/assets/tesseract`. Nothing is loaded from another host.

`script-src` includes `'wasm-unsafe-eval'` because that worker compiles its WebAssembly with `WebAssembly.instantiate`. The token does not allow JavaScript `eval`. The wasm and the language data never leave this origin, and the worker is not loaded until a scan or an image needs it.

The libraries under this design:

- [react-dropzone](https://github.com/react-dropzone/react-dropzone) (MIT) is the drop zone and the file picker. It was already in the app.
- [tesseract.js](https://github.com/naptha/tesseract.js) (Apache-2.0) is the OCR engine, with [tesseract.js-core](https://github.com/naptha/tesseract.js-core) (Apache-2.0).
- [pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0), through [unpdf](https://github.com/unjs/unpdf) (MIT), reads a PDF text layer and rasterises a page that has none.

Apache-2.0 and MIT can sit next to the rest of this repository.

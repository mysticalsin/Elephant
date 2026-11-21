# Knowledge upload state machine

The Knowledge upload and OCR flow is one file at a time. Today the phase is a handful of strings (`Reading`, `Recognising`, `Review`, `Uploading`) plus a review object and an error string, updated from several `async` functions. This note names that machine. The reducer is pure. The component performs the effects. Nothing here changes what a person sees.

The reader in `apps/web/src/lib/knowledge-ocr.ts` stays the authority for text-layer and recognition work. This machine does not reimplement it.

## States

| State       | On screen                                                                                                 | Meaning                                                                       |
| ----------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| idle        | Drop zone and paste box, no file row                                                                      | Nothing has been chosen                                                       |
| choosing    | Same screen. A drag lights the dashed border the way it does today. Opening the file dialog does not      | The pointer is over the drop zone, or the file dialog is open                 |
| sniffing    | `Reading`, progress 0                                                                                     | The file is in hand. The reader has not classified it yet                     |
| extracting  | `Reading`, progress 0                                                                                     | A PDF is in the reader, which is trying the text layer before any recognition |
| recognising | `Recognising`, progress `round(ratio × 80)`                                                               | OCR is running. The same label covers the first pass and the fallback pass    |
| review      | `Review`, the text box, confidence, and Save. Progress 80, unless a failed Save left it at 90             | A reading is waiting for a person. Low-confidence pages are this same state   |
| saving      | `Uploading`, progress 90. The text box stays up, and Save is disabled, when the reading is still attached | The file is going to the server                                               |
| saved       | `Uploaded`, or `That file is already here`, progress 100                                                  | The server accepted the file. The text box is gone                            |
| rejected    | The server's or the reader's sentence, in red                                                             | A known refusal: empty, too large, unsupported, or unreadable                 |
| error       | The sentence, in red                                                                                      | Any other failure, including `Could not upload`                               |
| cancelled   | Not reachable from the screen today                                                                       | In-flight work was dropped. A late result must not move the file              |

Low-confidence review is not a second status. A page is named when its confidence is under `LOW_OCR_CONFIDENCE` (80). A page at 80 is not named. The sentence is the one `lowPageSentence` already builds. The cutoff is that constant, not a second number.

There is no default confidentiality in the reducer. The form still opens on `internal`, which is the select's current first value. Save is illegal when the value is missing or blank. A direct file (text, a PDF whose text layer is usable, or a PDF whose text layer could not be read) is still uploaded as soon as preparation finishes. That path has no Save control today, and it keeps none. Only a reviewed reading waits for Save.

`.doc` and `.ppt` are not a separate refusal. They are not in the type list, so the server answers `That file type is not supported`. The sentence `Save it as .docx or .pptx and try again` is not used today and is not added.

## Events

| Event        | Who sends it                                                                   |
| ------------ | ------------------------------------------------------------------------------ |
| choose       | Drag enters the drop zone, or the file dialog opens                            |
| cancelChoose | Drag leaves, the dialog is dismissed, or a drop finished                       |
| accept       | A file was dropped, picked, or pasted                                          |
| extract      | The file is a PDF, so the reader will try the text layer                       |
| progress     | The reader reports a recognition ratio                                         |
| direct       | Preparation finished and the file does not need review                         |
| recognised   | Preparation or the fallback pass returned a reading                            |
| edit         | The person changes the text box                                                |
| save         | Save is pressed. The event carries the confidentiality value as it is          |
| uploaded     | The server returned created or already-there                                   |
| needsText    | The server said `That file needs text` for a PDF that was sent with no reading |
| fail         | Preparation, recognition, or the request failed                                |
| cancel       | The work should be dropped. No control sends this today                        |

`choose` while already choosing, and `cancelChoose` while idle, stay put. A second `cancel` after `cancelled` stays put and does not emit `abort` again.

## Transition table

Rows absent from this table are illegal. An illegal move is logged and the previous state is kept. The reducer does not throw.

| From        | Event        | Guard                                    | To                                                | Effects   |
| ----------- | ------------ | ---------------------------------------- | ------------------------------------------------- | --------- |
| idle        | choose       | —                                        | choosing                                          | —         |
| idle        | cancelChoose | —                                        | idle                                              | —         |
| idle        | accept       | —                                        | sniffing                                          | prepare   |
| choosing    | choose       | —                                        | choosing                                          | —         |
| choosing    | cancelChoose | —                                        | idle                                              | —         |
| choosing    | accept       | —                                        | sniffing                                          | prepare   |
| sniffing    | extract      | —                                        | extracting                                        | —         |
| sniffing    | progress     | —                                        | recognising                                       | —         |
| sniffing    | direct       | —                                        | saving                                            | upload    |
| sniffing    | recognised   | —                                        | review                                            | —         |
| sniffing    | fail         | known refusal sentence                   | rejected                                          | —         |
| sniffing    | fail         | any other sentence                       | error                                             | —         |
| sniffing    | cancel       | —                                        | cancelled                                         | abort     |
| extracting  | progress     | —                                        | recognising                                       | —         |
| extracting  | direct       | —                                        | saving                                            | upload    |
| extracting  | recognised   | —                                        | review                                            | —         |
| extracting  | fail         | known refusal sentence                   | rejected                                          | —         |
| extracting  | fail         | any other sentence                       | error                                             | —         |
| extracting  | cancel       | —                                        | cancelled                                         | abort     |
| recognising | progress     | —                                        | recognising                                       | —         |
| recognising | direct       | —                                        | saving                                            | upload    |
| recognising | recognised   | —                                        | review                                            | —         |
| recognising | fail         | known refusal sentence                   | rejected                                          | —         |
| recognising | fail         | any other sentence                       | error                                             | —         |
| recognising | cancel       | —                                        | cancelled                                         | abort     |
| review      | edit         | —                                        | review                                            | —         |
| review      | save         | confidentiality blank                    | rejected move, state unchanged                    | —         |
| review      | save         | text blank, confidentiality present      | review, error `That file needs text`              | —         |
| review      | save         | text present and confidentiality present | saving                                            | upload    |
| review      | cancel       | —                                        | cancelled                                         | abort     |
| saving      | save         | —                                        | rejected move (a second Save)                     | —         |
| saving      | uploaded     | server created the item                  | saved (`Uploaded`)                                | —         |
| saving      | uploaded     | server returned the existing item        | saved (`That file is already here`)               | —         |
| saving      | needsText    | no reading was attached                  | recognising                                       | recognise |
| saving      | fail         | a reading is on screen                   | review, error is the sentence, progress unchanged | —         |
| saving      | fail         | no reading, known refusal sentence       | rejected                                          | —         |
| saving      | fail         | no reading, any other sentence           | error                                             | —         |
| saving      | cancel       | —                                        | cancelled                                         | abort     |
| cancelled   | cancel       | —                                        | cancelled                                         | —         |

Known refusal sentences, and only these:

| Sentence                        | Reason      |
| ------------------------------- | ----------- |
| That file is empty              | empty       |
| That file is too large          | too-large   |
| That file type is not supported | unsupported |
| That file could not be read     | unreadable  |

Progress on the bar, matching the screen today: sniffing and extracting stay at 0 until recognition moves them, recognition is `round(ratio × 80)`, review starts at 80, saving is 90, saved is 100. A failure keeps the progress it had. Editing the text does not clear an error; the next Save does, when it actually starts the request.

## Effects

| Effect    | What the component does                                    |
| --------- | ---------------------------------------------------------- |
| prepare   | Call `prepareKnowledgeFile`                                |
| upload    | Call `knowledgeResource.create` with the form as it stands |
| recognise | Call `recogniseDocument` for the PDF fallback              |
| abort     | Ignore every later result for that file                    |

`abort` does not reach into the reader. That module is shared with other work and does not take a signal. The job leaves `recognising` immediately, and a recognition that finishes afterwards cannot open a review or start a Save.

## What stays the same on screen

- Paste of blank text does nothing. Add stays disabled until there is text. A paste is `pasted.txt`.
- A text file, a PDF with a usable text layer, and a PDF whose text layer could not be read upload without Save.
- An image, or a PDF whose text layer is too short, waits on the text box. Nothing is uploaded until Save.
- Save with an empty box shows `That file needs text` and does not upload.
- Pages under 80 are named. A page at 80 is not.
- `Language not detected` shows when detection produced no language. A script name shows when there is one.
- The server's `That file needs text` on a PDF that was sent with no reading starts recognition. The same sentence after a reading was sent leaves the text box up.
- Duplicate bytes show `That file is already here`.
- Empty, loading, and error copy on the rest of the Knowledge page is untouched.
- The file field keeps its accessible name, the progress bar keeps the file name, and the text box keeps its label.

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> choosing: choose
  choosing --> idle: cancelChoose
  idle --> sniffing: accept
  choosing --> sniffing: accept
  sniffing --> extracting: extract
  sniffing --> recognising: progress
  extracting --> recognising: progress
  recognising --> recognising: progress
  sniffing --> review: recognised
  extracting --> review: recognised
  recognising --> review: recognised
  sniffing --> saving: direct
  extracting --> saving: direct
  recognising --> saving: direct
  review --> review: edit
  review --> review: save, text empty
  review --> saving: save
  saving --> recognising: needsText
  saving --> saved: uploaded
  saving --> review: fail while reviewing
  sniffing --> rejected: known refusal
  extracting --> rejected: known refusal
  recognising --> rejected: known refusal
  saving --> rejected: known refusal
  sniffing --> error: other failure
  extracting --> error: other failure
  recognising --> error: other failure
  saving --> error: other failure
  sniffing --> cancelled: cancel
  extracting --> cancelled: cancel
  recognising --> cancelled: cancel
  review --> cancelled: cancel
  saving --> cancelled: cancel
  cancelled --> cancelled: cancel
```

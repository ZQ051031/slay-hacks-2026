# QuizForge

QuizForge is a personal study companion that turns your own notes into a revision quiz and a daily spaced-repetition plan. Rereading notes makes them feel familiar without showing what you can actually recall. QuizForge gives you a way to test that recall and brings the material back when it’s due.

Built for **SLAY HACKS 2026** (Nov 7 – Dec 7, 2026). Submission deadline: **Dec 7, 2026 at 5:00 PM EST / Dec 8, 2026 at 06:00 CST** (China Standard Time).

## Run locally

Requires Node.js 22 or later. No npm install, account, network access, or API key is needed once you have the repository.

```sh
git clone https://github.com/ZQ051031/slay-hacks-2026.git
cd slay-hacks-2026
npm start
```

Open **http://127.0.0.1:3000**. The Node server serves static assets only; no notes or results are sent to it. To change the port: `PORT=3100 npm start`.

## Try the demo

1. In **Notes**, paste text, upload a `.txt`, `.md`, or `.markdown` file, or pick **Photosynthesis**, **The French Revolution**, or **Number Systems**. Uploads support UTF-8 and UTF-16 (LE or BE), with or without a byte-order mark (BOM). Markdown headings become topics.
2. Click **Generate quiz**. Answer multiple-choice, true/false, and short-answer prompts. After each answer, check the source excerpt and continue to see your final score.
3. Open **Review**. Generated cards are initially due today. Reveal an answer and choose **Again**, **Hard**, **Good**, or **Easy** to move the card to its next due date. Once you rate a card, the app shows that date and advances to the next due card.
4. Open **Progress** to see your review streak, cards due today (including overdue cards), and topic mastery. Notes, cards, and review dates stay in this browser’s IndexedDB. Refreshing keeps them; clearing site data removes them. The current quiz attempt is not stored.

Most uploads can use **Auto-detect**. Some files without a BOM contain too little information to tell UTF-8, UTF-16 LE, and UTF-16 BE apart reliably. For those files, choose the known **File encoding** below the editor and upload again.

Tabs on the same local address share updates. IndexedDB transactions apply each edit or review to the latest saved state, and the browser notifies other tabs to refresh. If two tabs change a draft before seeing each other’s edit, the app keeps both: one in the editor and the other under **Saved edit** for comparison or recovery. Review progress is kept independently of note edits. Existing QuizForge data from localStorage is retained when the workspace is first saved to IndexedDB. If browser storage is unavailable, the app shows a warning and keeps new changes in memory for that tab.

### How the AI works

QuizForge uses **extractive natural language processing (NLP)**: rules select words and passages already in your notes rather than generating new prose. The entire pipeline runs in the browser, with no language model, external API, or API key.

1. **Clean and segment.** The engine removes Markdown formatting, retains link labels, ignores fenced code blocks, and uses headings as topics. It splits the remaining text into sentence-like excerpts at line and punctuation boundaries.
2. **Extract key terms.** Marked terms (emphasis or inline code) come first, followed by definition subjects and distinctive longer words. The engine blanks a real occurrence at Unicode word boundaries.
3. **Select distractors and check grounding.** The engine prefers key terms from other excerpts, excludes duplicate choices, and rejects any distractor that would reconstruct another sentence in the notes. Every explanation quotes the cleaned excerpt so you can check the answer against its source.

The engine rotates between three question templates:

- **Multiple choice:** The blank has one source answer and up to three distinct distractors drawn from elsewhere in the notes. If there is no usable distractor, the engine can use short answer instead.
- **True/false:** The prompt checks whether a proposed term fills the blank in that exact excerpt. A distractor is not presented as a real-world fact.
- **Short answer:** A typed answer is checked against the original term, ignoring case, repeated whitespace, and trailing sentence punctuation.

Every explanation quotes the supporting excerpt without Markdown formatting. The engine does not look up facts or validate the accuracy of the notes. It works best with short, complete sentences or definitions, and may produce fewer formats or cards for very short or unstructured notes. It generates at most 12 questions per quiz.

### How scheduling works

QuizForge uses an SM-2-style adaptation. **Again** resets successful repetitions and schedules the card for tomorrow. **Hard** grows the interval slowly and lowers the ease factor. **Good** starts at one day, then six days, then grows the interval by ease. **Easy** grows the interval faster and raises ease. The queue uses local calendar dates, and only review ratings change the schedule; quiz scores do not. A card counts as mastered while its current interval is at least 21 days.

## Test

Use Node.js 22+ and Google Chrome or Chromium for the full suite. No npm packages are needed. If the browser executable isn’t named `google-chrome`, set `CHROME_BIN` to its path.

```sh
npm run build
npm test
# Example with Chromium:
CHROME_BIN=/usr/bin/chromium npm test
```

The build checks JavaScript syntax; there is no bundle step. Tests cover quiz grounding, scheduling, UTF-16 fixtures, and conflicting edits across two tabs. A real Chrome file upload goes through quiz, review and progress; the browser checks fail on console or JavaScript errors and unexpected external requests.

## Project structure

```text
public/            HTML, CSS, and browser UI
lib/quiz.js        Extractive quiz generation and answer checking
lib/decode-notes.js Local UTF-8 and UTF-16 upload decoding
lib/scheduler.js   Review ratings, due dates, and progress calculations
lib/storage.js     Transactional browser storage and conflict handling
server.js          Static file server
examples/          Three sample note sets
test/              Unit tests and headless browser smoke test
docs/screenshots/  Headless Chrome submission screenshots
DEMO_SCRIPT.md     Timed recording guide
```

## Prepare screenshots for submission

The screenshots were captured headlessly using the built-in Photosynthesis notes: [01-notes.png](docs/screenshots/01-notes.png), [02-quiz-feedback.png](docs/screenshots/02-quiz-feedback.png), [03-review.png](docs/screenshots/03-review.png), and [04-progress.png](docs/screenshots/04-progress.png). To regenerate them with Chrome installed, run `npm run screenshots`. See [DEMO_SCRIPT.md](DEMO_SCRIPT.md) for a 3-minute recording plan.

MIT licensed. See [LICENSE](LICENSE).

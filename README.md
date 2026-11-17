# Rosette

A practice app for classical guitarists. Rosette reads sheet music (PDF, image or MusicXML), works out a
playable fingering and shows it as tab, and plays it back with a real guitar sound.

It runs in the browser on a computer or phone, and as iOS and Android apps built from the same code with
[Capacitor](https://capacitorjs.com/).

## What it does today

- **Landing page** for visitors: six strings to brush or tap (they sound), search, the greats of the classical guitar
  (Sor, Giuliani, Tárrega, Barrios, Villa-Lobos, Segovia, Presti, Bream) with their lifetimes, and how it works.
- **Home** once signed in: today's practice against your goal and your streak, the piece and exercise you were on,
  quick ways in, recent pieces, and a great of the guitar each day. Your library is under **Pieces**.
- **Guitar guide** (open to everyone): setup and posture, tuning (strings to hear), reading guitar music, both hands,
  tone colours, terms (filterable), an interactive fretboard with a note quiz, practising well, and a repertoire ladder
  that searches IMSLP.
- **Sheet music to tab**: upload a PDF, a photo or a MusicXML file. A PDF is read in the background three times at
  different resolutions; the app keeps the best version of each bar, repairs common recognition mistakes (triplet
  marks left out, invented time signatures, short voices) and marks bars that still look doubtful (⚠).
- **Playable fingering**: a dynamic-programming search picks strings, frets and hand positions for the whole piece,
  in four styles (Balanced, Easiest, Fewest shifts, Warm tone), with left-hand finger numbers and position marks.
- **Your own fingering**: try another version of the whole piece, ↻ another fingering for one bar (optionally
  re-fitting the next bars), tap a note to choose its string, fix misread pitches, add or remove notes in a bar
  editor, undo. Choices and settings (tuning, capo, highest fret, octave) are saved with the piece.
- **Music library**: your pieces with search (accent-insensitive), sorting, rename, remove with Undo, and a library
  drawer on every piece (O). Older PDFs read once can be read again at more resolutions in the background.
- **Sheet music view**: the score as standard notation with a following cursor (OpenSheetMusicDisplay).
- **Playback**: a sampled nylon-string guitar, with tempo, play from any bar, count-in, looping a range of bars,
  a following cursor and three levels of expression. Download the tab as text, or print it.
- **Practice room**: a full metronome (tap tempo, any time signature, accents and silent beats, nine rhythms,
  woodblock or beep, count-in, speed trainer), what you're practising (any scale, a passage, a piece from your
  library), and a session timer that logs your practice with notes and today's total against a daily goal.
  Practice saved while the server can't be reached waits in the browser and is sent later.
- **Practice books**: upload PDFs of method books and studies (their bookmarks can become exercises), add
  exercises (a title and a page, optionally a key or a numbered set), and practise with the book's page next to the
  metronome (turn pages, full screen with two pages side by side). Built-in exercise lists for Segovia's scales, a
  graded scales-and-arpeggios book and the Giuliani studies, with the books' marked speeds.
- **Record & rate**: in the practice room, record a take of an exercise and get scores for timing (against the
  click, or evenness without it), notes (in the key, skips and repeats) and tone, with what to work on and every note
  on a timeline; a one-time calibration measures the speaker-to-microphone delay. Takes count as practice. All the
  listening happens in the browser.
- **Find music**: search IMSLP (public-domain scores) by piece, composer or both, accent- and typo-tolerant for the
  guitar's composers; see a piece's editions (MusicXML and typeset first) and add one to your library after
  accepting IMSLP's disclaimer once. It's read in the background like an upload.
- **Performances**: YouTube videos on a piece's page, in YouTube's own player. Sync a video once by tapping bar lines
  as it plays (B); the tab then follows it, and a bar number jumps the video there. Search inside the app with a
  YouTube API key, or paste links.
- **Split a book** (special feature, admins for now): open a PDF of many pieces; titles and composers are found from
  the pages (or a contents page, or the bookmarks); fix the starts, and each piece is cut out in the browser and
  added on its own.
- **Progress**: today against your daily goal, your streak, the last 7 days, all-time practice and the average take
  score; minutes per day for 30 days with the goal line; a 26-week practice calendar; every exercise and piece with
  its tempo and score over time (and the book's marked speed); time per book; the grade book's speed targets; and
  every session (delete with Undo, export and import as JSON).
- **Accounts**: sign in with a username or email and password, or Google. Each person's pieces, books, practice log
  and recordings are their own. A profile page (name, email, instrument, level, about you, password, Google link) and,
  for admins, an Accounts page (roles, special features, turn an account off, one-time passwords, remove). Admins can
  share a book with everyone (after confirming they have the right to); others add a copy from the shared library.
- **Rate a piece** (special feature, admins for now): record bars of a piece with the metronome or freely (rubato is
  followed), rated against the score bar by bar, with the bars coloured on the tab; download the take as WAV in
  original quality, or save it to **My recordings** (stored as Opus, 96 kbps: about 7× smaller)
  (scores over time, rename, delete with Undo). Choose the bars with From and To in the panel.
- **Learning mode** (special feature, admins for now): in Record & rate, play the chosen bars several times in one
  recording (with the click, with or without a bar of count-in between passes, or freely with "Next pass"). Each pass
  is rated, then the session is analysed: the trend from first to last pass, a bars × passes grid, bars that stayed
  weak (and what went wrong in them), bars that came together or slipped, timing habits, and what to do next (the
  stretch to loop, a tempo to try). Sessions can be saved to My recordings with every pass's score.
- **Exercise generator** (practice room): scales (major, three minors, pentatonics, blues, whole tone, chromatic),
  the seven modes, intervals, triads and 7th chords in any key and 1–3 octaves, spelled correctly for the key and
  drawn as notation and tab in the metronome's rhythm. Fingered with Segovia's 2-3-4-3-3 shape, three notes per
  string, your own notes-per-string, one hand position, or the solver. ▶ Hear it, notes light up in time with the
  metronome, and "About this scale" explains the theory (degrees, steps, key signature, related keys, chords).
- **Practice mode on a piece** (● Practice or P): play along in strict time with a click; the time is logged.
- Works on a phone: the tab wraps to the screen and the player sits within thumb reach.

## What's in the repository

```
apps/web/        The app's interface: React + TypeScript, built with Vite
packages/core/   The music logic, no UI: reading MusicXML, repairing recognition errors, the fingering engine
server/          The API: Python 3.12 + FastAPI. Sheet music recognition, storage, the app's data
scripts/         Setup helpers (Audiveris)
```

How the parts fit:

- The **browser** does the musical work: parsing scores, choosing fingerings, drawing tab and playing sound.
  That keeps the app fast, works offline once a piece is loaded, and is the same code the phone apps will use.
- The **server** does what a browser can't: reading PDFs with [Audiveris](https://github.com/Audiveris/audiveris)
  (optical music recognition, a Java program run as a separate process) and storing users' pieces.
- **Storage** keeps records and files apart. Records (pieces, later users and practice logs) go in a database:
  SQLite on a laptop, Postgres when hosted. Files (uploads, recognised scores) go in a blob store: a local folder
  today, S3-compatible object storage when hosted. Switching is a setting.

## Getting started

You need [Node.js](https://nodejs.org/) 22+, [pnpm](https://pnpm.io/) 10 and [uv](https://docs.astral.sh/uv/)
(which installs Python 3.12 for the server by itself).

```sh
pnpm install                          # web app and core packages
(cd server && uv sync)                # server and its Python
scripts/setup-audiveris.sh            # Audiveris into tools/ (needed to read PDFs and images; MusicXML works without it)
pnpm dev                              # API on :8787, app on http://localhost:5173
```

Open http://localhost:5173. To try it on a phone on the same Wi-Fi, open `http://<your computer's IP>:5173`.

### Audiveris without the script

Audiveris is free software under the GNU AGPL-3.0. Install it any way you like and tell Rosette where it is:

- **macOS**: the `.dmg` from the [releases page](https://github.com/Audiveris/audiveris/releases) (the app
  includes its own Java). Rosette finds `/Applications/Audiveris.app` by itself.
- **Windows**: the `.msi` from the releases page. Rosette looks in `C:\Program Files\Audiveris`.
- **Linux**: the Ubuntu `.deb` from the releases page (`sudo apt install ./Audiveris-*.deb`), found in `/opt/audiveris`.

Anywhere else: copy `.env.example` to `.env` and set `ROSETTE_AUDIVERIS_PATH`. Check with
`curl localhost:8787/api/health` (`"audiveris": true`).

### With Docker

Not needed yet. A Docker image (with Audiveris built in) arrives with hosting; `.env` settings carry over unchanged.

### Signing in

The first start creates the **master admin**, who owns everything made before accounts existed. Its password is
written to `data/admin-password.txt` (readable only by you): sign in, change the password on the Profile page, then
delete the file. Or set `ROSETTE_ADMIN_PASSWORD` in `.env` before the first start.

**Google sign-in** (optional): in Google Cloud Console, create an OAuth client of type *Web application* with the
redirect address `http://localhost:5173/api/auth/google/callback` (and your public address later), then either save
its JSON as `data/google-oauth.json` or set `ROSETTE_GOOGLE_CLIENT_ID` and `ROSETTE_GOOGLE_CLIENT_SECRET`.

### The phone apps

The apps are the same web app inside a native shell (`apps/web/android`, `apps/web/ios`). Until Rosette is hosted,
they talk to the server on your computer over the home Wi-Fi.

1. Start Rosette so the phone can reach it: stop `pnpm dev` and run `pnpm dev:lan` instead (the same, but the API on
   port 8787 listens on your network too). If macOS asks whether Python may accept incoming connections, allow it.
2. Build the Android app: `pnpm --filter @rosette/web app:android` with Java and the Android SDK available, e.g.
   `JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home" ANDROID_HOME=~/Library/Android/sdk`.
   The APK is `apps/web/android/app/build/outputs/apk/debug/app-debug.apk`.
3. Install it: turn on USB debugging on the phone, plug it in, `adb install -r <that apk>` (or open `apps/web/android`
   in Android Studio and press Run).
4. In the app, enter your computer's address (e.g. `192.168.1.3:8787`) under **Server**, then sign in.

iOS: `pnpm --filter @rosette/web app:sync`, then open `apps/web/ios/App/App.xcodeproj` in Xcode, pick your iPhone and
Run (needs Xcode and a free Apple developer sign-in).

While the server is plain http on your network, keep it to your own devices. Google sign-in and downloads aren't in
the apps yet.

### Bringing over the original app's library

If you used the original app (SheetMusicHelper), its pieces, scores, readings, fingering choices, tempos and
practice log, practice books and saved recordings can be copied in. The old folder is only read, and running it again skips what's already there:

```sh
pnpm import-legacy ~/Documents/Projects/SheetMusicHelper            # preview
pnpm import-legacy ~/Documents/Projects/SheetMusicHelper --apply    # import
```

## Everyday commands

| Command | What it does |
|---|---|
| `pnpm dev` | Run the API and the app with live reload |
| `pnpm dev:lan` | Like `pnpm dev`, with the API reachable from phones on the same network (for the apps) |
| `pnpm test` | All tests (core, web, server) |
| `pnpm lint` / `pnpm typecheck` | Linters (ESLint, Ruff) and TypeScript checks |
| `pnpm build` | Production build of the web app (the server serves it from `apps/web/dist`) |

Settings are environment variables starting with `ROSETTE_` (or a `.env` file); see `.env.example`.

## Credits

- Fonts: IBM Plex Sans and Mono, Bodoni Moda, Noto Music (SIL Open Font License), bundled with the app.

- Guitar sound: "Acoustic Guitar (nylon)" from the FluidR3_GM sound font by Frank Wen, via
  [midi-js-soundfonts](https://github.com/gleitz/midi-js-soundfonts), licensed
  [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- Sheet music recognition: [Audiveris](https://github.com/Audiveris/audiveris) (AGPL-3.0), run as a separate program.

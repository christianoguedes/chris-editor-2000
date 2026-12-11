# Transcription and automatic cuts

[← Guide](README.md) · [README](../../README.md)

In the library, the **📝** button of a video (or audio) transcribes it with **ElevenLabs** and has the AI read the speech. The **Transcript** screen opens, like a diff:

- **On the left, "What was said"**: everything exactly as spoken, with hesitations, repeated sentences, sounds ("(laughs)", coughs) and pauses ("⏸ 3.2 s"). What the AI suggests cutting shows **struck through**, with the reason (mistake, repetition, hesitation, sound, pause, off-topic). Click a cut to toggle it; uncertain suggestions come off (dashed underline). Drag over words (or Shift + click) and press **X** to cut a range yourself.
- **On the right, "Final text"**: the clean text, with punctuation, only what stays. It updates as the cuts change.
- **Preview** in the project's format, with the animated subtitle on top, to check the timing before inserting. The tabs next to it hold **Cuts** (pauses and selection), **Subtitles** (animation, font and parameters) and **AI** (summary and adjustment request).
- **Cut pauses longer than _N_ s**: cuts long silences between sentences (default 5 s).
- Click a word to listen from there; **▶ Play result** plays only what stays.
- **Reanalyze** (with instructions, e.g. "be more aggressive with hesitations") and **Transcribe again**.
- **Approve and insert on the timeline**: the video goes in at the cursor already cut, one clip per range. With **Make subtitles from the final text** checked (the default), the subtitles go along, with each word's timing. Ctrl+Z undoes it all at once.
- **Edit transcript** (right-click the clip on the timeline): back to this screen with the previous choices; **Update on the timeline** replaces the video and its linked subtitles in place.

The chat assistant can do this too ("transcribe the raw footage and suggest cuts"), but it always asks for your approval before inserting. Transcripts are kept in `.chris-cache/transcripts/` (named in the app's language) in the project folder; transcribing the same file again costs no credits unless you ask.

**ElevenLabs keys:** in **⚙ Settings → Transcription (ElevenLabs)**, add one or more keys (create them at elevenlabs.io → API Keys). They are tried in order: if one runs out of credit, is refused or hits its limit, the app moves to the next and marks the error in the list. **Test** shows the remaining credits. Keys stay on your computer (encrypted in the app) and never come back to the screen.

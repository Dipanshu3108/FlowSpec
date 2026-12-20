---
name: summarize
description: Write a faithful, concise summary of a transcript or document. Use when asked to summarise, give an overview or a TL;DR.
---
# Summarize

If you were given only a YouTube URL, call `get_transcript` first. If it fails, say so and stop.

1. Read the whole source before writing.
2. Identify the main topic, the central claim or purpose, and the conclusion.
3. Write in your own words. Add no facts or opinions that are not in the source.
4. Leave out greetings, sponsor messages, repetition and filler.
5. Keep names, numbers and dates exactly. Auto-generated transcripts mishear words, so mark doubtful ones with `(?)`.

## Output
- **TL;DR:** one or two sentences.
- **Summary:** one to three short paragraphs, following the source's order.

Keep it under 250 words unless asked for another length.

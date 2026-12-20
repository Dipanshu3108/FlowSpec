---
name: key-points
description: Extract the key points, facts and action items from a transcript or document. Use when asked for takeaways, highlights, main points or a bullet list.
---
# Extract key points

If you were given only a YouTube URL, call `get_transcript` first. If it fails, say so and stop.

1. Read the whole source before choosing.
2. A key point is a claim, finding, decision or recommendation the source spends effort on. Skip examples and asides unless they carry the point.
3. One idea per bullet, as a full sentence that makes sense on its own.
4. Merge repeats. Order by importance, not by position.
5. Add nothing that is not in the source. Keep numbers and names exactly, and mark doubtful transcript words with `(?)`.

## Output
- **Key points:** 5 to 10 bullets.
- **Facts and figures:** numbers, dates and names worth keeping.
- **Action items:** what the source tells the audience to do.

Leave out a section that would be empty.

| Live check (real-time AudioContext, headless Chrome) | Result | Detail |
|---|---|---|
| no AudioContext before init | pass | ready=false |
| cue before init is a silent no-op | pass | returned 0 |
| first cue in the unlocking gesture is scheduled | pass | returned 1.03 s |
| context runs after init | pass | running |
| lampCatch reaches the output | pass | peak 0.272 |
| snip reaches the output | pass | peak 0.368 |
| master volume scales output (0.5 → ×0.25) | pass | peak 0.059 vs 0.272 |
| mute silences a ringing note within 140 ms | pass | peak 0.0007 |
| cue while muted returns 0 | pass |  |
| context suspends while muted | pass | suspended |
| context resumes on unmute | pass | running |
| sound returns after unmute | pass | peak 0.229 |
| cue while scrolled away returns 0 | pass |  |
| context suspends when scrolled away | pass | suspended |
| context resumes when back in view | pass | running |
| IntersectionObserver hook mutes when the post leaves the viewport | pass | visible=false |
| …and restores it on return | pass | visible=true |
| polyphony capped at 12 under a 40-note burst | pass | most voices sounding at once: 12 |
| burst stays under full scale | pass | peak 0.818 |
| reduced sound drops offcutFlutter, freshSheet, streakTick | pass |  |
| reduced sound keeps snip and lampCatch | pass |  |

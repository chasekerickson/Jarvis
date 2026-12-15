# Jarvis

A calm, British-butler-style AI assistant for Meta Ray-Ban Display glasses.
Original character and design; not affiliated with any film or comic.

- `app/` — the source (React + Meta's UI Toolkit for Meta Ray-Ban Display).
- `docs/` — the built site that GitHub Pages serves at https://chasekerickson.github.io/jarvis/

## Your AI key

The Gemini key is **never** stored in this project. Add it once to the end of the
address you give the Meta AI app:

    https://chasekerickson.github.io/jarvis/#key=YOUR_KEY

Everything after `#` stays on the glasses (browsers never send it over the internet).
Jarvis saves it on the glasses and then removes it from the address.

## Rebuild

    cd app && npm install && npm run build

## Voice chat (v7)

Pinch **Voice chat** and Jarvis listens continuously: speak, pause, and he answers
out loud, then listens again. Say "goodbye" or pinch **End chat** to stop; pinch
**Interrupt** to cut him off. Spoken clips go to Gemini directly (no separate
speech-to-text service). Code: `app/src/listen.ts` (microphone + pause detection),
`app/src/useJarvis.ts` (conversation loop), `app/src/Hud.tsx` (animated core).

## Free backup voice (v12)

When Google's free natural voice runs out, Jarvis downloads (once, ~115 MB) and uses
Kokoro, an open-source British voice that runs on the device: free and unlimited.
Choose the voice with `#backupvoice=george` (or fable, lewis, daniel).
Code: `app/src/backupVoice.ts`, `app/src/kokoroWorker.ts`.

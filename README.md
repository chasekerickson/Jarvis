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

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

## George's voice (v20)

Jarvis speaks only in **George**, the British voice from the free, open-source Kokoro model.
Kokoro's official online service is closed to apps, but it is built so anyone can make a free
copy. On first start Jarvis uses your Hugging Face key (it needs **Write** access) to make a copy
in your account, `jarvis-george-voice`, on Hugging Face's free basic computer. That doesn't
use the GPU, so it never touches your free scan time. Setting it up takes about 5–10 minutes,
once. A free copy sleeps after two days without use; Jarvis wakes it on start-up (about a
minute). While George isn't available, the built-in voice fills in.
Code: `app/src/georgeVoice.ts`, `app/src/voice.ts`. On a phone, the on-device Kokoro voice
(`app/src/backupVoice.ts`, `#backupvoice=george`) can also stand in.

## Scan to 3D hologram (v13)

Pinch **Scan** (the camera button) or say **"Jarvis, scan this"**. A live camera view opens with a
ring in the middle: line the subject up, then say **"scan this"** or pinch **Scan** (v20). Jarvis
takes a photo, sends it
to a free AI service on Hugging Face (TRELLIS, with two backups), and shows the result
as a spinning **blue hologram**: outline only, no colours, with the AI's best guess for the back.

- **Colour / Hologram** switches between the blue outline and the full-colour model.
- The **spin bar**: press left/right on the glasses to turn the model. On the phone, drag it.
- **Save** downloads the 3D file (`.glb`) for Blender later.
- **Scans** (the bookmark button) lists every scan, with the photo and what it is.

**After the model appears (v14):** Jarvis says what the object is and roughly how big it is
(estimated from the photo, shown on screen in feet and inches), then listens. Say things like
"show colour", "hologram", "turn it around", "turn left", "stop spinning", "spin", "save it",
"scan something else", "show my scans", "go back" or "stop listening", or ask about the object
("how tall is it?"). Pinch **Mute / Talk** to switch the mic off or on. The mic switches itself off
after two quiet minutes. Each spoken command uses one of your free Google requests.

**Setup (free, one time, no card):** make a free Hugging Face account, create an access token
with **Write** permission, and open Jarvis once with `#hfkey=` followed by the token at the end of the address,
on both the glasses and the phone. The key is stored on that device only and removed from the address.
Scans are saved on the device and in a **private** `jarvis-scans` folder in your own Hugging Face account,
so the phone and the glasses share them.

**Limits:** a free Hugging Face account gets a few minutes of AI computer time a day. Each service books
time up front (TRELLIS 2 min, Stable Fast 3D 1 min, TRELLIS.2 4 min), so it is roughly 2–3 scans a day and
TRELLIS.2 only works on a paid account. When the time is used up, Jarvis says how many hours until it comes back.

**Subject only (v19):** before building, Jarvis asks Gemini to trace the outline of the main person or object
(the thing nearest the middle of your view), cuts it out on the glasses and sends only that, with a see-through
background. The outline is tidied first (stray specks of background cleared, pinholes filled, while
real gaps such as between a stand's legs stay open), and background pixels are also turned plain grey.
If the first Gemini model can't trace it, a second one tries (v21). If neither can, Jarvis crops to
the subject and the 3D service removes the background itself. The scan screen says which happened.
Photos you scan are sent to Hugging Face's servers to be processed.

**Floating view (v15):** the hologram fills the whole display. After 5 seconds without a press, the title,
text and buttons fade away so only the hologram is left, floating in the air (black is see-through on
the glasses). Any press, pinch or touch brings the controls back (that press does nothing else).
Voice commands keep working while the controls are hidden.

## Hand control (v16)

**Neural Band (in the floating view):** once the controls have faded away (drag gestures are switched on only then, so pinches select buttons normally everywhere else),
- **pinch and drag**: grab the hologram, sideways to spin it, up/down to tilt it
- **swipe left / right**: turn it
- **swipe up / down**: zoom in / out
- **quick pinch**: bring the controls back (it never presses a button by accident)

**Hand mode (camera, optional):** pinch the **hand button** on the hologram screen, or say "hand mode on".
The glasses camera watches your hand (on the device; nothing is uploaded) and draws it as faint blue dots.
- **pinch thumb and index, then move**: grab and turn the hologram
- **while pinched, bring your hand closer / further**: zoom in / out
- **open hand, held still**: stop or restart the spin
- **open hand, quick sweep left or right**: turn it a quarter

Hand mode uses the camera (its light stays on) and more battery. It switches itself off after two minutes
without seeing a hand, and whenever you leave the hologram. The first start downloads about 20 MB, once.

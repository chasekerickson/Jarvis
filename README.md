# Jarvis

A calm, British-butler-style AI assistant for Meta Ray-Ban Display glasses.
Original character and design; not affiliated with any film or comic.

- `app/` — the source (React + Meta's UI Toolkit for Meta Ray-Ban Display).
- `docs/` — the built site that GitHub Pages serves at https://chasekerickson.github.io/Jarvis/

## Your AI key

The Gemini key is **never** stored in this project. Add it once to the end of the
address you give the Meta AI app:

    https://chasekerickson.github.io/Jarvis/#key=YOUR_KEY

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

## George's voice (v23)

Jarvis speaks only in **George** (`bm_george`), the British voice of the open Kokoro model.
George is made online by **DeepInfra**, which charges as you go: about $1 per million letters
spoken, roughly 16 hours of speech. A few dollars of credit lasts a very long time, and lines
George has said before are replayed from the device for free.

Add the DeepInfra key once, at the end of the Jarvis address, as `&voicekey=…`. It is kept on
that device only. Without a key, or when the credit runs out, Jarvis says so and uses its free
voices: George made on a phone, or the built-in voice on the glasses.
Code: `app/src/georgeVoice.ts`, `app/src/voice.ts`.

The earlier free route, a private copy on Hugging Face, stopped working in December 2026. The
copy can no longer be made, and hosting it now needs a paid Hugging Face account.

## Weather (v34)

Weather questions do not use Google web search, whose free quota kept running out. They use
**Open-Meteo**, a free weather service that needs no key. "What's the weather?" uses where you are:
the device location if allowed, otherwise roughly from the internet connection (ipapi.co, then
ipwho.is). "Weather in Chicago" looks the place up by name. Jarvis answers from the live report:
current conditions plus 4 days, in °F and mph.
Code: `app/src/weather.ts`; the `weather` / `weather_place` fields in `app/src/brain.ts`.

## Room scans and full-screen camera (v29)

While lining up a scan, the camera fills the whole display. The **Room** button, or saying
"room", switches to a room scan:
1. Frame a part of the room and say "scan this" or pinch **Scan**. Repeat for up to 3 parts.
2. Say "build it" or pinch **Build**.

A room scan holds at most 3 pictures, including any added later. Trying for a fourth makes Jarvis say
"Remember, sir, we can only add 3 scans." (v32)

**A whole 3D environment (v37).** With 2–3 pictures, an AI image editor on fal (Nano Banana 3,
with Nano Banana Lite as backup) first blends them into one wide panoramic picture. If both fail,
the photos are set side by side. **MoGe-3** on fal (MoGe-2 as backup) then turns that picture into
one textured 3D mesh of the whole place: walls, floor, furniture and background, nothing cut out.
It covers the side you photographed; the far side is not imagined. The picture is shrunk to 768 px
first, to keep the mesh light. Gemini names the room and guesses its size alongside; if Google is
busy, the room is still built. Room models start still and facing you. This needs the fal key
(`&3dkey=…`); the cost is about 2 cents for MoGe plus a few cents for the blend.
Code: `app/src/scan/roomScan.ts`, `app/src/scan/panorama.ts`, `app/src/scan/environment.ts`, `app/src/scan/ScanDock.tsx`.

**Adding to a scan (v31).** While a scan is on screen, say "add this to the scan" (or "add this").
Jarvis opens the camera and takes the picture straight away. Pinch **Add** to frame the shot first
instead. The new picture is blended onto the right of the scan's panorama, and the whole room is rebuilt as one scene. The total stays within the 3-picture limit. The scan is updated in place, on this device and in the
cloud. Each added part costs one more blend and MoGe run on fal.

## 3D scans: order and flat-result check (v27–v28)

Scans try, in order:
1. Free TRELLIS on Hugging Face. It is the best at imagining the unseen back.
2. TRELLIS on fal, if a fal key was added as `&3dkey=…`. About 2 cents a scan, from prepaid credit.
3. The other free services: Stable Fast 3D, then TRELLIS.2.

A model that comes out flat (thinnest side under 18% of the longest) is set aside and the next
service is tried. It is only kept if nothing better comes back. Stable Fast 3D tends to make flat
cards from dark, busy photos.
Code: `app/src/scan/scan3d.ts`, `app/src/scan/falTrellis.ts`.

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

## Hand control (v22)

Pinch **Hand** (home screen or hologram), or say "hand control on". The glasses camera
watches your hand, on the glasses (nothing is uploaded), and a blue ring follows it:

- **Point**: move your hand; the ring follows your index finger's base knuckle, and buttons
  light up as it passes over them.
- **Pinch** thumb and index: press the lit button.
- **Hold up two fingers (a "V")** for a second: Scan. **Three fingers**: your scans.
  A ring fills around the cursor while a shortcut charges.
- **On the hologram**: pinch empty space and move to turn it, pinch and bring your hand
  closer/further to zoom, hold an open hand still to stop/start the spin, sweep to turn.
  A quick pinch on empty space brings the faded controls back.

It pauses while the camera takes a scan photo, and switches off after two minutes without
seeing a hand. Pinches only count when the fingers stay closed for two frames and the hand
is fully in view, so flickers don't press things.
Code: `app/src/hand/` (`handControl.ts`, `handPointer.ts`, `handTracking.ts`, `drawHand.ts`).

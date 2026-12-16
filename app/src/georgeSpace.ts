// The files for George's own voice service on Hugging Face.
// Kokoro's online demo can no longer be copied, so Jarvis builds George's service itself in your
// Hugging Face account: a tiny app that runs the free, openly licensed Kokoro voice model
// (hexgrad/Kokoro-82M, Apache 2.0) on Hugging Face's free basic computer.

const README = `---
title: Jarvis George Voice
emoji: 🎩
colorFrom: indigo
colorTo: blue
sdk: gradio
sdk_version: 5.24.0
python_version: "3.10"
app_file: app.py
pinned: false
license: apache-2.0
short_description: George's voice for Jarvis (Kokoro TTS)
---

George's British voice for Jarvis, made with the Kokoro-82M voice model (Apache 2.0).
`;

const APP = `import gradio as gr
import torch
from kokoro import KModel, KPipeline

model = KModel().to('cpu').eval()
pipelines = {code: KPipeline(lang_code=code, model=False) for code in 'ab'}


def predict(text, voice='bm_george', speed=1):
    pipeline = pipelines['b' if str(voice).startswith('b') else 'a']
    pack = pipeline.load_voice(voice)
    parts = []
    with torch.no_grad():
        for _, ps, _ in pipeline(text, voice, speed):
            parts.append(model(ps, pack[len(ps) - 1], speed))
    if not parts:
        return None
    return 24000, torch.cat(parts).numpy()


demo = gr.Interface(
    predict,
    [gr.Textbox(label='Text'), gr.Textbox(label='Voice', value='bm_george'), gr.Slider(0.5, 2, value=1, label='Speed')],
    gr.Audio(label='George'),
    api_name='predict',
    flagging_mode='never',
)
demo.queue(default_concurrency_limit=2).launch()
`;

export const GEORGE_FILES: Record<string, string> = {
  'README.md': README,
  'app.py': APP,
  'requirements.txt': 'kokoro>=0.9.4\n',
  'packages.txt': 'espeak-ng\n',
};

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s);
}

/** Makes the private Space (if needed) and puts George's files in it. */
export async function buildGeorgeSpace(spaceId: string, key: string): Promise<Response> {
  const name = spaceId.split('/')[1];
  const auth = {Authorization: `Bearer ${key}`};
  const made = await fetch('https://huggingface.co/api/repos/create', {
    method: 'POST',
    headers: {...auth, 'Content-Type': 'application/json'},
    body: JSON.stringify({type: 'space', name, private: true, sdk: 'gradio'}),
  });
  // 409 = it is already there (for example, a half-finished earlier try).
  if (!made.ok && made.status !== 409) return made;
  const lines = [
    {key: 'header', value: {summary: "Set up George's voice for Jarvis"}},
    ...Object.entries(GEORGE_FILES).map(([path, text]) => ({
      key: 'file',
      value: {path, content: toBase64(text), encoding: 'base64'},
    })),
  ];
  return fetch(`https://huggingface.co/api/spaces/${spaceId}/commit/main`, {
    method: 'POST',
    headers: {...auth, 'Content-Type': 'application/x-ndjson'},
    body: lines.map((l) => JSON.stringify(l)).join('\n'),
  });
}

// Watches your hand through the glasses camera, on the device itself (Google's free
// MediaPipe hand model: nothing is uploaded). Reports 21 points on the hand, about 15 times a second.

import type {NormalizedLandmark} from '@mediapipe/tasks-vision';
import wasmLoaderUrl from '../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url';
import wasmBinaryUrl from '../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url';

export type HandPoints = NormalizedLandmark[];

/** Frames per second to analyse: enough to feel smooth, low enough to spare the battery. */
const TARGET_FPS = 15;
/** Served next to the app (public/handtrack), so it works wherever Jarvis is hosted. */
const MODEL_PATH = 'handtrack/hand_landmarker.task';

export class HandTrackingError extends Error {}

export interface HandTracker {
  stop(): void;
}

/** Starts the camera and calls onHand with the hand's points (or null when no hand is seen). */
export async function startHandTracking(onHand: (hand: HandPoints | null) => void): Promise<HandTracker> {
  if (!navigator.mediaDevices?.getUserMedia) throw new HandTrackingError('This device does not allow camera access.');
  const vision = await import('@mediapipe/tasks-vision');
  const fileset = {
    wasmLoaderPath: new URL(wasmLoaderUrl, location.href).href,
    wasmBinaryPath: new URL(wasmBinaryUrl, location.href).href,
  };
  let landmarker: import('@mediapipe/tasks-vision').HandLandmarker | null = null;
  for (const delegate of ['GPU', 'CPU'] as const) {
    try {
      landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
        baseOptions: {modelAssetPath: new URL(MODEL_PATH, location.href).href, delegate},
        runningMode: 'VIDEO',
        numHands: 1,
        minHandDetectionConfidence: 0.6,
        minTrackingConfidence: 0.5,
      });
      break;
    } catch (err) {
      if (delegate === 'CPU')
        throw new HandTrackingError(`The hand tracker would not start (${err instanceof Error ? err.message : err}).`);
    }
  }
  if (!landmarker) throw new HandTrackingError('The hand tracker would not start.');

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: {ideal: 'environment'},
        width: {ideal: 640},
        height: {ideal: 480},
        frameRate: {ideal: TARGET_FPS},
      },
      audio: false,
    });
  } catch (err) {
    landmarker.close();
    const name = err instanceof DOMException ? err.name : '';
    throw new HandTrackingError(
      name === 'NotAllowedError'
        ? 'Camera permission was refused.'
        : `The camera would not start (${name || 'unknown problem'}).`,
    );
  }
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  await video.play();

  let running = true;
  let last = 0;
  let frame = 0;
  const tick = (now: number) => {
    if (!running) return;
    frame = requestAnimationFrame(tick);
    if (now - last < 1000 / TARGET_FPS || video.readyState < 2 || !landmarker) return;
    last = now;
    const result = landmarker.detectForVideo(video, now);
    onHand(result.landmarks[0] ?? null);
  };
  frame = requestAnimationFrame(tick);

  return {
    stop() {
      running = false;
      cancelAnimationFrame(frame);
      stream.getTracks().forEach((t) => t.stop());
      landmarker?.close();
    },
  };
}

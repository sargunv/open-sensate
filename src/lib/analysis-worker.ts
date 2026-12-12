import { analyzeMono4kHz } from "./tactile-generator";

self.onmessage = (ev: MessageEvent<Float32Array>) => {
  self.postMessage(analyzeMono4kHz(ev.data));
};

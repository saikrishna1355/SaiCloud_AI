# Browser model inventory

Pinned inference engine: `@vladmandic/human` 3.3.6 (MIT). The dependency includes the browser bundle and converted model assets. `npm run models:install` copies only `blazeface`, `facemesh` and `faceres` JSON/binary files into `public/ai-models`; run this before deployment. These public assets are model weights, never participant data.

- BlazeFace: MediaPipe face detector, upstream TensorFlow/MediaPipe project under Apache-2.0.
- FaceMesh: MediaPipe facial landmarks, upstream TensorFlow/MediaPipe project under Apache-2.0.
- FaceRes: Human's HSE-derived face description/recognition network. Human distributes the converted bundle in its MIT package; upstream HSE Face Recognition repository declares Apache-2.0. Preserve notices and review upstream model/training-data conditions for your use. A library license is not a warranty of training-data rights or accuracy.

Sources reviewed: [Human license](https://github.com/vladmandic/human/blob/main/LICENSE), [Human model credits](https://github.com/vladmandic/human/wiki/Models), [MediaPipe license](https://github.com/google-ai-edge/mediapipe/blob/master/LICENSE), [HSE FaceRes license](https://github.com/av-savchenko/HSE_FaceRec_tf/blob/master/LICENSE). HSE documents VGGFace2 training data; review its data restrictions independently of the Apache-2.0 code license. This is intended as a private, noncommercial group application.

The worker disables emotion, body, hand, iris, anti-spoofing and object processing. Human's description model internally computes description features; age/gender estimates are neither returned to the server nor stored. Only embeddings, bounding boxes and scores are persisted. Embeddings have 1024 dimensions and are stored as Float32 binary per face; person centroids remain numeric arrays. Exact embedding format and thresholds are model-specific. `MODEL_VERSION` is part of each job's unique idempotency key. Bump it when changing weights or matching semantics; migration/reprocessing must be explicit.

Current backend: WebGL2 in an OffscreenCanvas worker, with CPU fallback when a WebGL2 context is unavailable. WebGPU and WASM switching, main-thread fallback for browsers lacking worker canvas support, and real-device benchmark/accuracy validation remain pending. Unsupported HEIC/RAW decoders and images over 64 MiB fail safely instead of blocking the queue indefinitely. Originals remain downloadable. The full-resolution source is fetched only for an opted-in inference job or an explicitly opened viewer; the gallery uses separately stored JPEG thumbnails.

Model responses have a one-day HTTP cache policy. This is standard browser caching, not a service worker offline cache. Models are served from the same origin. No CDN or external inference endpoint is used.

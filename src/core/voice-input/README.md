# Voice Input core
A dictation facility independent of conversation roles. No recorded audio is retained by the service. The selected provider receives only the canonical 16 kHz mono PCM16 WAV for the current request. The transcript is returned as editable text, not sent to a chat.

- Voice Input is off by default. Configuration persists only under Data/Global/voice-input.json.
- WAV input is capped at 120 seconds (3,840,000 bytes of samples). Other formats/rates are rejected; non-audio WAV chunks are stripped.
- Ollama: uses the application's configured endpoint, probes installed model capabilities, then submits multipart WAV to /v1/audio/transcriptions. Selecting an explicitly remote Ollama host sends that dictation to that host. No hidden external destination or fallback.
- LocalONNX: install the pinned ONNX Runtime Node package with npm ci --prefix src/core/voice-input/vendor --omit=dev --ignore-scripts from a source checkout. Portable distributions should contain this dependency already. A native CPU worker (not WASM) runs whole-clip recognition and terminates upon cancellation.
- The supported model family is Paxa PoopeyASR 50M, specifically its INT8 whole-clip graph. Obtain weights through the official https://huggingface.co/paxalabs/paxa-poopeyasr-50m model page after accepting any applicable requirements personally; Nori neither agrees to the gate nor downloads model files automatically. Copy the model's onnx/model.int8.onnx into Data/Models/LocalONNX/paxa-poopeyasr-50m/model.int8.onnx. The model embeds its character metadata; optionally place a matching config.json there if necessary. No arbitrary ONNX model is claimed compatible.
- A missing model is reported explicitly. Availability in the catalog means the files and runtime package are present; actual graph/architecture compatibility is verified during inference.
- Graph weights remain user-provided under their upstream terms (CC BY-SA 4.0 as advertised by the publisher); preserve the publisher's attribution and licensing information. Nori does not bundle weights.
- Source adapter follows the Apache-2.0 Paxa reference feature, quiet-cut and CTC decoding algorithms: https://github.com/paxalabs/paxa-poopeyasr/blob/main/examples/onnx_transcribe.py . ONNX Runtime Node 1.31.1 is MIT; upstream license/third-party notices and the Paxa source license are in vendor/. Runtime dependency licenses are retained in their npm packages.

Core tests use a deterministic synthetic ONNX graph to verify real CPU inference, not speech recognition accuracy. They never need gated weights or private speech.

Model management (LocalPython .lpmodel and LocalONNX .onnxmodel): see docs/MODEL_PACKAGES_TH.md. The runtime bundle must be verified before provisioning; optional user-provided runtime chosen explicitly.

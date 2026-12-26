/* global AudioWorkletProcessor, registerProcessor */
// Hands sound on a tenth of a second at a time.
registerProcessor('listener', class extends AudioWorkletProcessor {
  part = new Float32Array(1600);
  at = 0;
  process([input]) {
    const from = input[0];
    if (!from) return true;
    for (const v of from) {
      this.part[this.at++] = v;
      if (this.at === this.part.length) { this.port.postMessage(this.part, [this.part.buffer]); this.part = new Float32Array(1600); this.at = 0; }
    }
    return true;
  }
});

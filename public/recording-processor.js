/* global AudioWorkletProcessor, registerProcessor, sampleRate */
// Send 100 ms of mono PCM per message. The main thread commits batches to IndexedDB.
class RecordingProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Int16Array(sampleRate / 10);
    this.length = 0;
    this.port.onmessage = ({ data }) => {
      this.flush();
      this.port.postMessage(data);
    };
  }

  flush() {
    if (this.length) this.port.postMessage(this.samples.slice(0, this.length));
    this.length = 0;
  }

  process(inputs) {
    const channel = inputs[0][0];
    if (channel) {
      for (let i = 0; i < channel.length; i++) {
        const sample = Math.max(-1, Math.min(1, channel[i]));
        this.samples[this.length++] = Math.round(sample * (sample < 0 ? 32768 : 32767));
        if (this.length === this.samples.length) this.flush();
      }
    }
    return true;
  }
}
registerProcessor("recording-processor", RecordingProcessor);

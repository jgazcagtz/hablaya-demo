const DEFAULT_BUFFER_SIZE = 2048;

class RealtimeScribePumpProcessor extends AudioWorkletProcessor {
  constructor(options = {}) {
    super();
    const configuredSize = Number(options.processorOptions?.bufferSize) || DEFAULT_BUFFER_SIZE;
    this.bufferSize = Math.max(128, Math.min(8192, Math.round(configuredSize)));
    this.buffer = new Float32Array(this.bufferSize);
    this.offset = 0;
    this.stopped = false;
    this.port.onmessage = (ev) => {
      if (ev.data?.type === 'stop') this.stopped = true;
    };
  }

  postBufferedAudio() {
    if (!this.offset) return;
    const audio = this.buffer.slice(0, this.offset);
    this.offset = 0;
    this.port.postMessage({ type: 'audio', audio }, [audio.buffer]);
  }

  pushInput(input) {
    for (let i = 0; i < input.length; i += 1) {
      this.buffer[this.offset] = input[i] || 0;
      this.offset += 1;
      if (this.offset >= this.bufferSize) this.postBufferedAudio();
    }
  }

  process(inputs, outputs) {
    const output = outputs?.[0];
    if (output) {
      for (const channel of output) channel.fill(0);
    }
    if (this.stopped) return false;
    const input = inputs?.[0]?.[0];
    if (input?.length) this.pushInput(input);
    return true;
  }
}

registerProcessor('hablaya-realtime-scribe-pump', RealtimeScribePumpProcessor);

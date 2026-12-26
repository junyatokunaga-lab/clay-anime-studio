/**
 * Pure-JS ISO BMFF (MP4) Fast-Start Muxer + WebCodecs H.264 / AAC Encoder
 * Produces standard, universally playable .mp4 files entirely in browser memory
 * with zero external dependencies and zero server upload.
 */

const AAC_SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000,
  22050, 16000, 12000, 11025, 8000, 7350,
];

function u32(val) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, val >>> 0, false);
  return b;
}

function u16(val) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, val & 0xffff, false);
  return b;
}

function strBytes(str) {
  const b = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) b[i] = str.charCodeAt(i);
  return b;
}

function concatBytes(parts) {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

function box(type, ...payloads) {
  const body = concatBytes(payloads);
  const header = new Uint8Array(8);
  new DataView(header.buffer).setUint32(0, 8 + body.byteLength, false);
  header.set(strBytes(type), 4);
  return concatBytes([header, body]);
}

function fullBox(type, version, flags, ...payloads) {
  const vf = new Uint8Array(4);
  vf[0] = version & 0xff;
  vf[1] = (flags >>> 16) & 0xff;
  vf[2] = (flags >>> 8) & 0xff;
  vf[3] = flags & 0xff;
  return box(type, vf, ...payloads);
}

function unityMatrix() {
  const b = new Uint8Array(36);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, 0x00010000, false);
  dv.setUint32(16, 0x00010000, false);
  dv.setUint32(32, 0x40000000, false);
  return b;
}

function buildAudioSpecificConfig(sampleRate, channels) {
  let freqIdx = AAC_SAMPLE_RATES.indexOf(sampleRate);
  if (freqIdx < 0) freqIdx = 3; // 48000 Hz default
  const audioObjectType = 2; // AAC-LC
  const val = (audioObjectType << 11) | (freqIdx << 7) | ((channels & 0x0f) << 3);
  return new Uint8Array([(val >>> 8) & 0xff, val & 0xff]);
}

function buildEsdsBox(audioSpecificConfig, bitrate = 128000) {
  const asc = audioSpecificConfig instanceof Uint8Array
    ? audioSpecificConfig
    : new Uint8Array(audioSpecificConfig);

  // DecoderSpecificInfo (tag 0x05)
  const decSpecInfo = concatBytes([new Uint8Array([0x05, asc.byteLength]), asc]);

  // DecoderConfigDescriptor (tag 0x04)
  const decCfgBody = concatBytes([
    new Uint8Array([
      0x40, // objectTypeIndication: MPEG-4 Audio
      0x15, // streamType=5 (audio) << 2 | upstream=0 | reserved=1
      0x00, 0x00, 0x00, // bufferSizeDB
    ]),
    u32(bitrate), // maxBitrate
    u32(bitrate), // avgBitrate
    decSpecInfo,
  ]);
  const decCfg = concatBytes([new Uint8Array([0x04, decCfgBody.byteLength]), decCfgBody]);

  // SLConfigDescriptor (tag 0x06)
  const slCfg = new Uint8Array([0x06, 0x01, 0x02]);

  // ES_Descriptor (tag 0x03)
  const esBody = concatBytes([
    new Uint8Array([0x00, 0x02, 0x00]), // ES_ID=2, flags=0
    decCfg,
    slCfg,
  ]);
  const esDesc = concatBytes([new Uint8Array([0x03, esBody.byteLength]), esBody]);

  return fullBox('esds', 0, 0, esDesc);
}

/**
 * Fallback helper: if an encoder emitted Annex-B start codes without avcC description,
 * extract SPS/PPS to construct a valid avcC box and convert NALUs to 4-byte length-prefixed AVCC.
 */
function annexBToAvcc(data) {
  const nalus = [];
  let i = 0;
  const len = data.byteLength;
  const findStart = (pos) => {
    for (let k = pos; k < len - 3; k++) {
      if (data[k] === 0 && data[k + 1] === 0) {
        if (data[k + 2] === 1) return [k, 3];
        if (data[k + 2] === 0 && data[k + 3] === 1) return [k, 4];
      }
    }
    return [-1, 0];
  };
  let [start, scLen] = findStart(0);
  if (start < 0) return { data, avcC: null };
  while (start >= 0) {
    const naluStart = start + scLen;
    const [nextStart, nextLen] = findStart(naluStart);
    const naluEnd = nextStart >= 0 ? nextStart : len;
    nalus.push(data.subarray(naluStart, naluEnd));
    start = nextStart;
    scLen = nextLen;
  }

  let sps = null;
  let pps = null;
  const avccParts = [];
  for (const nalu of nalus) {
    if (nalu.byteLength === 0) continue;
    const type = nalu[0] & 0x1f;
    if (type === 7 && !sps) sps = nalu;
    if (type === 8 && !pps) pps = nalu;
    avccParts.push(u32(nalu.byteLength), nalu);
  }

  let avcC = null;
  if (sps && pps && sps.byteLength >= 4) {
    avcC = concatBytes([
      new Uint8Array([
        1, sps[1], sps[2], sps[3],
        0xff, // 4-byte NALU length size
        0xe1, // 1 SPS
      ]),
      u16(sps.byteLength),
      sps,
      new Uint8Array([1]), // 1 PPS
      u16(pps.byteLength),
      pps,
    ]);
  }
  return { data: concatBytes(avccParts), avcC };
}

export class Mp4Muxer {
  constructor({ width, height, fps, videoTimescale = 90000 }) {
    this.width = width;
    this.height = height;
    this.fps = fps;
    this.videoTimescale = videoTimescale;
    this.videoSamples = []; // { data: Uint8Array, duration: number, isKey: boolean }
    this.avcC = null;

    this.audioCodec = 'aac';
    this.audioSampleRate = 48000;
    this.audioChannels = 2;
    this.audioSpecificConfig = null;
    this.audioSamples = []; // { data: Uint8Array, duration: number }
  }

  addVideoChunk(chunk, meta) {
    let raw = new Uint8Array(chunk.byteLength);
    chunk.copyTo(raw);

    if (meta?.decoderConfig?.description && !this.avcC) {
      const desc = meta.decoderConfig.description;
      this.avcC = desc instanceof Uint8Array
        ? new Uint8Array(desc)
        : new Uint8Array(desc.buffer ? desc.buffer.slice(desc.byteOffset, desc.byteOffset + desc.byteLength) : desc);
    }

    // Handle Annex-B fallback if avcC wasn't provided
    if (!this.avcC && raw.byteLength > 4 && raw[0] === 0 && raw[1] === 0 && (raw[2] === 1 || (raw[2] === 0 && raw[3] === 1))) {
      const conv = annexBToAvcc(raw);
      raw = conv.data;
      if (conv.avcC) this.avcC = conv.avcC;
    }

    const durationUs = chunk.duration && chunk.duration > 0 ? chunk.duration : Math.round(1_000_000 / this.fps);
    const durationTicks = Math.max(1, Math.round((durationUs / 1_000_000) * this.videoTimescale));

    this.videoSamples.push({
      data: raw,
      duration: durationTicks,
      isKey: chunk.type === 'key',
    });
  }

  configureAudio(sampleRate, channels, codec = 'aac') {
    this.audioCodec = codec;
    this.audioSampleRate = codec === 'opus' ? 48000 : sampleRate;
    this.audioChannels = channels;
  }

  addAudioChunk(chunk, meta) {
    const raw = new Uint8Array(chunk.byteLength);
    chunk.copyTo(raw);

    if (meta?.decoderConfig?.description && !this.audioSpecificConfig) {
      const desc = meta.decoderConfig.description;
      this.audioSpecificConfig = desc instanceof Uint8Array
        ? new Uint8Array(desc)
        : new Uint8Array(desc.buffer ? desc.buffer.slice(desc.byteOffset, desc.byteOffset + desc.byteLength) : desc);
    }

    // Standard AAC-LC frame is 1024 samples
    const durationSamples = chunk.duration && chunk.duration > 0
      ? Math.max(1, Math.round((chunk.duration / 1_000_000) * this.audioSampleRate))
      : 1024;

    this.audioSamples.push({
      data: raw,
      duration: durationSamples,
    });
  }

  _buildStts(samples) {
    const runs = [];
    for (const s of samples) {
      const last = runs[runs.length - 1];
      if (last && last.delta === s.duration) {
        last.count++;
      } else {
        runs.push({ count: 1, delta: s.duration });
      }
    }
    const buf = new Uint8Array(4 + runs.length * 8);
    const dv = new DataView(buf.buffer);
    dv.setUint32(0, runs.length, false);
    for (let i = 0; i < runs.length; i++) {
      dv.setUint32(4 + i * 8, runs[i].count, false);
      dv.setUint32(8 + i * 8, runs[i].delta, false);
    }
    return fullBox('stts', 0, 0, buf);
  }

  _buildStss(samples) {
    const keys = [];
    for (let i = 0; i < samples.length; i++) {
      if (samples[i].isKey) keys.push(i + 1);
    }
    if (keys.length === 0) keys.push(1);
    const buf = new Uint8Array(4 + keys.length * 4);
    const dv = new DataView(buf.buffer);
    dv.setUint32(0, keys.length, false);
    for (let i = 0; i < keys.length; i++) {
      dv.setUint32(4 + i * 4, keys[i], false);
    }
    return fullBox('stss', 0, 0, buf);
  }

  _buildStsc() {
    // 1 sample per chunk
    const buf = new Uint8Array(16);
    const dv = new DataView(buf.buffer);
    dv.setUint32(0, 1, false); // entry_count = 1
    dv.setUint32(4, 1, false); // first_chunk = 1
    dv.setUint32(8, 1, false); // samples_per_chunk = 1
    dv.setUint32(12, 1, false); // sample_description_index = 1
    return fullBox('stsc', 0, 0, buf);
  }

  _buildStsz(samples) {
    const buf = new Uint8Array(8 + samples.length * 4);
    const dv = new DataView(buf.buffer);
    dv.setUint32(0, 0, false); // variable sample size
    dv.setUint32(4, samples.length, false);
    for (let i = 0; i < samples.length; i++) {
      dv.setUint32(8 + i * 4, samples[i].data.byteLength, false);
    }
    return fullBox('stsz', 0, 0, buf);
  }

  _buildStco(offsets) {
    const buf = new Uint8Array(4 + offsets.length * 4);
    const dv = new DataView(buf.buffer);
    dv.setUint32(0, offsets.length, false);
    for (let i = 0; i < offsets.length; i++) {
      dv.setUint32(4 + i * 4, offsets[i], false);
    }
    return fullBox('stco', 0, 0, buf);
  }

  _buildVideoTrack(mvhdDuration, videoOffsets) {
    const totalTicks = this.videoSamples.reduce((acc, s) => acc + s.duration, 0);

    // tkhd (version 0, flags = 3: enabled + in_movie)
    const tkhdBody = new Uint8Array(80);
    const tkDv = new DataView(tkhdBody.buffer);
    tkDv.setUint32(8, 1, false); // track_ID = 1
    tkDv.setUint32(16, mvhdDuration, false);
    tkhdBody.set(unityMatrix(), 36);
    tkDv.setUint32(72, (this.width << 16) >>> 0, false);
    tkDv.setUint32(76, (this.height << 16) >>> 0, false);
    const tkhd = fullBox('tkhd', 0, 3, tkhdBody);

    // mdhd
    const mdhdBody = new Uint8Array(20);
    const mdDv = new DataView(mdhdBody.buffer);
    mdDv.setUint32(8, this.videoTimescale, false);
    mdDv.setUint32(12, totalTicks, false);
    mdDv.setUint16(16, 0x55c4, false); // language = 'und'
    const mdhd = fullBox('mdhd', 0, 0, mdhdBody);

    // hdlr
    const hdlr = fullBox('hdlr', 0, 0, new Uint8Array(4), strBytes('vide'), new Uint8Array(12), strBytes('VideoHandler\0'));

    // vmhd
    const vmhd = fullBox('vmhd', 0, 1, new Uint8Array(8));

    // dinf -> dref -> url
    const urlBox = fullBox('url ', 0, 1);
    const dref = fullBox('dref', 0, 0, u32(1), urlBox);
    const dinf = box('dinf', dref);

    // avc1 sample entry + avcC
    const avc1Header = new Uint8Array(78);
    const avDv = new DataView(avc1Header.buffer);
    avDv.setUint16(6, 1, false); // data_reference_index = 1
    avDv.setUint16(24, this.width, false);
    avDv.setUint16(26, this.height, false);
    avDv.setUint32(28, 0x00480000, false); // 72 dpi
    avDv.setUint32(32, 0x00480000, false); // 72 dpi
    avDv.setUint16(40, 1, false); // frame_count = 1
    avDv.setUint16(74, 0x0018, false); // depth = 24
    avDv.setInt16(76, -1, false);

    const avcCBox = this.avcC ? box('avcC', this.avcC) : new Uint8Array(0);
    const avc1 = box('avc1', avc1Header, avcCBox);
    const stsd = fullBox('stsd', 0, 0, u32(1), avc1);

    const stbl = box(
      'stbl',
      stsd,
      this._buildStts(this.videoSamples),
      this._buildStss(this.videoSamples),
      this._buildStsc(),
      this._buildStsz(this.videoSamples),
      this._buildStco(videoOffsets),
    );

    const minf = box('minf', vmhd, dinf, stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    return box('trak', tkhd, mdia);
  }

  _buildAudioTrack(mvhdDuration, audioOffsets) {
    const totalSamples = this.audioSamples.reduce((acc, s) => acc + s.duration, 0);

    // tkhd
    const tkhdBody = new Uint8Array(80);
    const tkDv = new DataView(tkhdBody.buffer);
    tkDv.setUint32(8, 2, false); // track_ID = 2
    tkDv.setUint32(16, mvhdDuration, false);
    tkDv.setUint16(32, 0x0100, false); // volume = 1.0
    tkhdBody.set(unityMatrix(), 36);
    const tkhd = fullBox('tkhd', 0, 3, tkhdBody);

    // mdhd
    const mdhdBody = new Uint8Array(20);
    const mdDv = new DataView(mdhdBody.buffer);
    mdDv.setUint32(8, this.audioSampleRate, false);
    mdDv.setUint32(12, totalSamples, false);
    mdDv.setUint16(16, 0x55c4, false);
    const mdhd = fullBox('mdhd', 0, 0, mdhdBody);

    // hdlr
    const hdlr = fullBox('hdlr', 0, 0, new Uint8Array(4), strBytes('soun'), new Uint8Array(12), strBytes('SoundHandler\0'));

    // smhd
    const smhd = fullBox('smhd', 0, 0, new Uint8Array(4));

    // dinf -> dref -> url
    const urlBox = fullBox('url ', 0, 1);
    const dref = fullBox('dref', 0, 0, u32(1), urlBox);
    const dinf = box('dinf', dref);

    // Sample entry: mp4a+esds (AAC-LC) or Opus+dOps
    const audioHeader = new Uint8Array(28);
    const mpDv = new DataView(audioHeader.buffer);
    mpDv.setUint16(6, 1, false); // data_reference_index = 1
    mpDv.setUint16(16, this.audioChannels, false);
    mpDv.setUint16(18, 16, false); // sampleSize = 16
    mpDv.setUint32(24, (this.audioSampleRate << 16) >>> 0, false);

    let sampleEntry;
    if (this.audioCodec === 'opus') {
      const dOpsPayload = new Uint8Array(11);
      const dDv = new DataView(dOpsPayload.buffer);
      dOpsPayload[0] = 0; // Version
      dOpsPayload[1] = this.audioChannels;
      dDv.setUint16(2, 312, false); // PreSkip
      dDv.setUint32(4, this.audioSampleRate, false); // InputSampleRate
      dDv.setInt16(8, 0, false); // OutputGain
      dOpsPayload[10] = 0; // ChannelMappingFamily
      sampleEntry = box('Opus', audioHeader, box('dOps', dOpsPayload));
    } else {
      const asc = this.audioSpecificConfig || buildAudioSpecificConfig(this.audioSampleRate, this.audioChannels);
      const esds = buildEsdsBox(asc, 128000);
      sampleEntry = box('mp4a', audioHeader, esds);
    }
    const stsd = fullBox('stsd', 0, 0, u32(1), sampleEntry);

    const stbl = box(
      'stbl',
      stsd,
      this._buildStts(this.audioSamples),
      this._buildStsc(),
      this._buildStsz(this.audioSamples),
      this._buildStco(audioOffsets),
    );

    const minf = box('minf', smhd, dinf, stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    return box('trak', tkhd, mdia);
  }

  _buildMoov(videoOffsets, audioOffsets) {
    const hasAudio = this.audioSamples.length > 0;
    const videoDurSec = this.videoSamples.reduce((a, s) => a + s.duration, 0) / this.videoTimescale;
    const audioDurSec = hasAudio
      ? this.audioSamples.reduce((a, s) => a + s.duration, 0) / this.audioSampleRate
      : 0;
    const mvhdTimescale = 1000;
    const mvhdDuration = Math.max(1, Math.round(Math.max(videoDurSec, audioDurSec) * mvhdTimescale));

    // mvhd (version 0, 96 bytes payload)
    const mvhdBody = new Uint8Array(96);
    const dv = new DataView(mvhdBody.buffer);
    dv.setUint32(8, mvhdTimescale, false);
    dv.setUint32(12, mvhdDuration, false);
    dv.setUint32(16, 0x00010000, false); // rate = 1.0
    dv.setUint16(20, 0x0100, false); // volume = 1.0
    mvhdBody.set(unityMatrix(), 32);
    dv.setUint32(92, hasAudio ? 3 : 2, false); // next_track_ID
    const mvhd = fullBox('mvhd', 0, 0, mvhdBody);

    const tracks = [this._buildVideoTrack(mvhdDuration, videoOffsets)];
    if (hasAudio) {
      tracks.push(this._buildAudioTrack(mvhdDuration, audioOffsets));
    }
    return box('moov', mvhd, ...tracks);
  }

  /**
   * Finalize and return a fast-start MP4 Blob (ftyp + moov + mdat).
   */
  finalize() {
    if (this.videoSamples.length === 0) {
      throw new Error('エンコードされた映像フレームがありません。');
    }

    const ftyp = box('ftyp', strBytes('isom'), u32(512), strBytes('isomiso2avc1mp41'));

    // First pass with dummy zero offsets to determine exact moov byteLength
    const dummyVideoOffsets = new Array(this.videoSamples.length).fill(0);
    const dummyAudioOffsets = new Array(this.audioSamples.length).fill(0);
    const dummyMoov = this._buildMoov(dummyVideoOffsets, dummyAudioOffsets);

    const mdatHeaderSize = 8;
    const mdatDataStart = ftyp.byteLength + dummyMoov.byteLength + mdatHeaderSize;

    // Compute real byte offsets inside mdat
    let cursor = mdatDataStart;
    const videoOffsets = new Array(this.videoSamples.length);
    for (let i = 0; i < this.videoSamples.length; i++) {
      videoOffsets[i] = cursor;
      cursor += this.videoSamples[i].data.byteLength;
    }

    const audioOffsets = new Array(this.audioSamples.length);
    for (let i = 0; i < this.audioSamples.length; i++) {
      audioOffsets[i] = cursor;
      cursor += this.audioSamples[i].data.byteLength;
    }

    const moov = this._buildMoov(videoOffsets, audioOffsets);
    const mdatPayloadSize = cursor - mdatDataStart;
    const mdatHeader = new Uint8Array(8);
    new DataView(mdatHeader.buffer).setUint32(0, mdatHeaderSize + mdatPayloadSize, false);
    mdatHeader.set(strBytes('mdat'), 4);

    const blobParts = [ftyp, moov, mdatHeader];
    for (const s of this.videoSamples) blobParts.push(s.data);
    for (const s of this.audioSamples) blobParts.push(s.data);

    return new Blob(blobParts, { type: 'video/mp4' });
  }

  /**
   * Zero-fill and release all internal sample buffers.
   */
  wipe() {
    for (const s of this.videoSamples) s.data.fill(0);
    for (const s of this.audioSamples) s.data.fill(0);
    this.videoSamples.length = 0;
    this.audioSamples.length = 0;
    if (this.avcC) this.avcC.fill(0);
    if (this.audioSpecificConfig) this.audioSpecificConfig.fill(0);
    this.avcC = null;
    this.audioSpecificConfig = null;
  }
}

/**
 * Find the best supported H.264 WebCodecs VideoEncoder configuration.
 */
export async function pickVideoEncoderConfig(width, height, fps) {
  if (typeof VideoEncoder === 'undefined') {
    return null;
  }
  const bitrate = Math.min(8_000_000, Math.max(1_200_000, Math.round(width * height * fps * 0.24)));
  const codecs = [
    'avc1.640028', // High L4.0
    'avc1.4d0028', // Main L4.0
    'avc1.420028', // Baseline L4.0
    'avc1.42001f', // Baseline L3.1
    'avc1.42E01E', // Constrained Baseline L3.0
  ];

  for (const codec of codecs) {
    for (const hw of ['no-preference', 'prefer-software']) {
      const cfg = {
        codec,
        width,
        height,
        bitrate,
        framerate: fps,
        avc: { format: 'avc' },
        latencyMode: 'realtime',
        hardwareAcceleration: hw,
      };
      try {
        const res = await VideoEncoder.isConfigSupported(cfg);
        if (res.supported) return res.config || cfg;
      } catch {
        // Try next codec / option
      }
    }
  }
  return null;
}

/**
 * Encode a decoded AudioBuffer (or compatible object) into AAC chunks inside Mp4Muxer.
 * Returns true if audio was encoded, false if skipped/unsupported.
 */
export async function encodeAudioIntoMuxer(muxer, audioBuffer, maxDurationSec) {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined' || !audioBuffer) {
    return false;
  }
  const sampleRate = audioBuffer.sampleRate;
  const numberOfChannels = Math.min(2, audioBuffer.numberOfChannels || 1);

  let selectedCfg = null;
  let codecKind = 'aac';

  for (const candidate of [
    { kind: 'aac', cfg: { codec: 'mp4a.40.2', sampleRate, numberOfChannels, bitrate: 128_000 } },
    { kind: 'opus', cfg: { codec: 'opus', sampleRate: 48000, numberOfChannels, bitrate: 128_000 } },
  ]) {
    if (candidate.kind === 'opus' && sampleRate !== 48000) continue;
    try {
      const support = await AudioEncoder.isConfigSupported(candidate.cfg);
      if (support.supported) {
        selectedCfg = support.config || candidate.cfg;
        codecKind = candidate.kind;
        break;
      }
    } catch {
      // try next audio codec
    }
  }

  if (!selectedCfg) return false;

  muxer.configureAudio(selectedCfg.sampleRate, numberOfChannels, codecKind);

  let encError = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (err) => {
      encError = err;
    },
  });
  encoder.configure(selectedCfg);

  const totalFrames = Math.min(
    audioBuffer.length,
    Math.ceil(maxDurationSec * sampleRate),
  );
  const chunkSize = 1024;
  const channels = [];
  for (let c = 0; c < numberOfChannels; c++) {
    channels.push(audioBuffer.getChannelData(c));
  }

  for (let offset = 0; offset < totalFrames; offset += chunkSize) {
    if (encError) break;
    const frames = Math.min(chunkSize, totalFrames - offset);
    const planar = new Float32Array(frames * numberOfChannels);
    for (let c = 0; c < numberOfChannels; c++) {
      planar.set(channels[c].subarray(offset, offset + frames), c * frames);
    }
    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate,
      numberOfFrames: frames,
      numberOfChannels,
      timestamp: Math.round((offset / sampleRate) * 1_000_000),
      data: planar,
    });
    encoder.encode(audioData);
    audioData.close();
  }

  await encoder.flush();
  encoder.close();
  return !encError && muxer.audioSamples.length > 0;
}

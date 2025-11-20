
import { GoogleGenAI, Modality } from '@google/genai';
import { blobToBase64 } from './fileService';

// --- WAV Header Helper ---
function createWavHeader(pcmLength: number, sampleRate: number = 24000, numChannels: number = 1): ArrayBuffer {
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmLength;
  const chunkSize = 36 + dataSize;

  const buffer = new ArrayBuffer(44);
  const view = new DataView(buffer);

  writeString(view, 0, 'RIFF');
  view.setUint32(4, chunkSize, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeString(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  return buffer;
}

function writeString(view: DataView, offset: number, string: string) {
  for (let i = 0; i < string.length; i++) {
    view.setUint8(offset + i, string.charCodeAt(i));
  }
}

// --- TTS Generation ---
export const generateTTS = async (
  text: string,
  voiceName: string,
  tonePrompt: string,
  speed: number
): Promise<ArrayBuffer> => {
  // If text is empty or whitespace, return silent buffer (handled downstream or return empty)
  if (!text || !text.trim()) {
      return new ArrayBuffer(0);
  }

  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  const promptText = `
    Read this text. Tone: ${tonePrompt}. Speed: ${speed > 1 ? 'Fast' : 'Normal'}.
    Text: "${text}"
  `;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash-preview-tts",
      contents: [{ parts: [{ text: promptText }] }],
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceName } },
        },
      },
    });

    const parts = response.candidates?.[0]?.content?.parts;
    if (!parts || parts.length === 0) throw new Error('No audio content');
    const audioPart = parts[0];
    if (!audioPart.inlineData?.data) throw new Error('Missing inline audio data');

    const base64 = audioPart.inlineData.data;
    const binaryString = atob(base64);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes.buffer;
  } catch (error) {
    console.error('TTS Generation Error:', error);
    throw error;
  }
};

// --- Audio Stitching (The Magic) ---
export const stitchAudioSegments = async (
  segments: { audioBuffer: ArrayBuffer; start: number }[],
  totalDuration: number
): Promise<string> => {
  // 1. Setup AudioContext
  const sampleRate = 24000; // Gemini TTS default
  const ctx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate });
  
  // 2. Calculate Total Samples based on VIDEO DURATION exactly
  // If totalDuration is 0 (fallback), use the last segment end
  const lastSegmentEnd = segments.length > 0 
    ? segments[segments.length - 1].start + (segments[segments.length - 1].audioBuffer.byteLength / 2 / sampleRate)
    : 10;
  
  const finalDuration = totalDuration > 0 ? totalDuration : lastSegmentEnd;
  
  const totalSamples = Math.ceil(finalDuration * sampleRate);
  const outputBuffer = ctx.createBuffer(1, totalSamples, sampleRate);
  const channelData = outputBuffer.getChannelData(0);

  // 3. Mix Segments at Exact Timestamps
  for (const seg of segments) {
    if (seg.audioBuffer.byteLength === 0) continue;
    
    try {
      // Convert raw PCM to Float32
      const pcmInt16 = new Int16Array(seg.audioBuffer);
      const float32 = new Float32Array(pcmInt16.length);
      for(let i=0; i<pcmInt16.length; i++) {
          float32[i] = pcmInt16[i] / 32768.0;
      }
      
      // Calculate start sample based on timestamp
      const startSample = Math.floor(seg.start * sampleRate);
      
      for (let i = 0; i < float32.length; i++) {
        const pos = startSample + i;
        if (pos < totalSamples) {
          // We overwrite to ensure the new segment starts exactly here.
          // If there was a previous segment bleeding into this one, it gets cut off.
          // This enforces the "start on time" rule.
          channelData[pos] = float32[i];
        }
      }
    } catch (e) {
      console.warn("Error mixing segment", e);
    }
  }

  // 4. Encode back to WAV
  // Convert Float32 back to Int16
  const resultInt16 = new Int16Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    const s = Math.max(-1, Math.min(1, channelData[i]));
    resultInt16[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
  }

  const wavHeader = createWavHeader(resultInt16.byteLength, sampleRate);
  const finalBuffer = new Uint8Array(wavHeader.byteLength + resultInt16.byteLength);
  finalBuffer.set(new Uint8Array(wavHeader), 0);
  finalBuffer.set(new Uint8Array(resultInt16.buffer), wavHeader.byteLength);

  const blob = new Blob([finalBuffer], { type: 'audio/wav' });
  ctx.close();
  
  return URL.createObjectURL(blob);
};

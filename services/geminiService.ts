
import { GoogleGenAI, Type } from '@google/genai';
import { blobToBase64 } from './fileService';
import { TranscriptSegment } from '../types';

export const transcribeAudio = async (audioFile: Blob): Promise<{ original_language: string; segments: TranscriptSegment[] }> => {
  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  const base64Audio = await blobToBase64(audioFile);

  // Use Gemini 2.5 Flash for fast and accurate multimodal processing with timestamping
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: [
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: 'audio/mp3', // Generalized mimeType, API is tolerant
              data: base64Audio,
            },
          },
          {
            text: `
            Listen to this audio file carefully.
            1. Identify the primary language.
            2. Transcribe the spoken content into SEGMENTS based on pauses or sentence breaks.
            3. CRITICAL: Capture the precise 'start' and 'end' time for each phrase. Do not merge long pauses into segments.
            
            Output JSON format:
            { 
              "original_language": "code (e.g. en, fr)", 
              "segments": [
                { "start": 0.0, "end": 2.5, "text": "Hello world" },
                ...
              ] 
            }
            `,
          },
        ],
      },
    ],
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          original_language: { type: Type.STRING },
          segments: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                start: { type: Type.NUMBER },
                end: { type: Type.NUMBER },
                text: { type: Type.STRING },
              },
              required: ['start', 'end', 'text'],
            },
          },
        },
        required: ['original_language', 'segments'],
      },
    },
  });

  const text = response.text;
  if (!text) throw new Error("No transcription response");
  return JSON.parse(text);
};

export const translateSegments = async (
  segments: TranscriptSegment[],
  targetLanguages: string[]
): Promise<Record<string, TranscriptSegment[]>> => {
  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

  // We process the segments in a single batch prompt to maintain context
  const segmentsJson = JSON.stringify(segments);
  
  const prompt = `
    You are a World-Class Dubbing Director & Translator.
    
    **INPUT**:
    - Segments JSON: ${segmentsJson}
    - Target Languages: ${targetLanguages.join(', ')}
    
    **MISSION**:
    Translate the content so it fits PERFECTLY into the original video timeline ("Lip-Sync" style).
    
    **RULES**:
    1. **Synchronized Timing**: The translated text MUST be speakable within the exact duration (end - start) of the original segment.
    2. **Content Flow**: Follow the original meaning strictly. Do not add extra information.
    3. **Asian Language Compression**: For target languages 'ja' (Japanese), 'zh' (Chinese), 'ko' (Korean), 'vi' (Vietnamese):
       - These languages often take longer to speak. You MUST simplify the phrasing significantly.
       - Use concise vocabulary (e.g., Han-Sino words) to reduce syllable count.
       - Aim for 15-20% shorter text length than a direct translation to accommodate TTS speed.
    4. **Rhythm Matching**: Ensure the pause distribution matches the input array structure.
    
    **OUTPUT**:
    Return a JSON object where keys are language codes. The value is an array of segments. 
    IMPORTANT: Keep the 'start' and 'end' times EXACTLY the same as the input. Only change the 'text'.

    **Example**:
    Input: { "start": 5.0, "end": 7.0, "text": "I am going to the supermarket now" } (2 seconds)
    Output (Vietnamese): { "start": 5.0, "end": 7.0, "text": "Tôi đi siêu thị ngay" } (Short, fits 2s)
    Output (Bad Vietnamese): { "start": 5.0, "end": 7.0, "text": "Bây giờ tôi đang đi đến siêu thị nhé" } (Too long, rejected)
  `;

  const response = await ai.models.generateContent({
    model: 'gemini-3-pro-preview',
    contents: [
      {
        role: 'user',
        parts: [{ text: prompt }],
      },
    ],
    config: {
      responseMimeType: 'application/json',
      thinkingConfig: {
        thinkingBudget: 32768, // Max thinking for strict timing calculations
      },
    },
  });

  const resultText = response.text;
  if (!resultText) throw new Error("No translation response");
  return JSON.parse(resultText);
};


export type AppState = 'idle' | 'ready' | 'processing' | 'completed' | 'error';

export interface Log {
  timestamp: Date;
  message: string;
  type: 'info' | 'error' | 'success';
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

export interface ProcessingResult {
  language: string;
  text: string; // Full text for display
  audioUrl: string; // Stitched audio URL
  segments?: TranscriptSegment[]; // Optional: detailed segments
}

export interface Voice {
  id: string;
  name: string;
  gender: 'Male' | 'Female';
}

export interface Language {
  code: string;
  name: string;
}

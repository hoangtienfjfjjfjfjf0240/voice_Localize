
import React, { useState, useCallback, useRef } from 'react';
import { AppState, Log, ProcessingResult } from './types';
import { AVAILABLE_LANGUAGES, PROCESS_STAGES, GEMINI_TTS_VOICES } from './constants';
import { transcribeAudio, translateSegments } from './services/geminiService';
import { generateTTS, stitchAudioSegments } from './services/ttsService';
import { extractOrNormalizeAudio, generateDownloadables, getMediaDuration } from './services/fileService';
import FileInput from './components/FileInput';
import LanguageSelector from './components/LanguageSelector';
import SettingsSidebar from './components/SettingsSidebar';
import ProgressTimeline from './components/ProgressTimeline';
import LogConsole from './components/LogConsole';
import ResultsTable from './components/ResultsTable';
import { SparklesIcon, ExclamationCircleIcon } from './components/icons';

const App: React.FC = () => {
  const [appState, setAppState] = useState<AppState>('idle');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [mediaDuration, setMediaDuration] = useState<number>(0);
  const [selectedLanguages, setSelectedLanguages] = useState<string[]>(['vi', 'fr']);
  const [logs, setLogs] = useState<Log[]>([]);
  const [currentStage, setCurrentStage] = useState<number>(0);
  const [results, setResults] = useState<ProcessingResult[]>([]);
  const [saveLogs, setSaveLogs] = useState<boolean>(true);
  const [selectedTtsVoice, setSelectedTtsVoice] = useState<string>(GEMINI_TTS_VOICES[0].id);
  const [tonePrompt, setTonePrompt] = useState<string>("Say it with a cheerful and engaging tone");
  const [speakingRate, setSpeakingRate] = useState<number>(1.0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const logsRef = useRef<Log[]>([]);

  const addLog = useCallback((message: string, type: 'info' | 'error' | 'success' = 'info') => {
    const newLog = { timestamp: new Date(), message, type };
    logsRef.current = [...logsRef.current, newLog];
    setLogs(logsRef.current);
  }, []);

  const handleFileChange = (file: File | null) => {
    setErrorMessage(null);
    if (file) {
      setSelectedFile(file);
      setAppState('ready');
      setResults([]);
      setLogs([]);
      logsRef.current = [];
      setCurrentStage(0);
      setMediaDuration(0);
      addLog(`📄 File selected: ${file.name}`);
    } else {
      setSelectedFile(null);
      setAppState('idle');
    }
  };

  const handleStartProcess = useCallback(async () => {
    if (!selectedFile) return;

    setAppState('processing');
    setResults([]);
    setLogs([]);
    logsRef.current = [];
    setErrorMessage(null);

    try {
      // 1. Audio Extraction
      setCurrentStage(1);
      addLog('① Extracting audio and analyzing timeline...');
      const [audioBlob, duration] = await Promise.all([
        extractOrNormalizeAudio(selectedFile),
        getMediaDuration(selectedFile)
      ]);
      setMediaDuration(duration);
      addLog(`✅ Timeline Locked. Duration: ${duration.toFixed(2)}s`, 'success');
      
      // 2. Speech-to-Text with Segments
      setCurrentStage(2);
      addLog('② Mapping original voice segments (Timestamps)...');
      const { original_language, segments } = await transcribeAudio(audioBlob);
      const transcriptText = segments.map(s => s.text).join(' ');
      addLog(`✅ Detected ${segments.length} segments for synchronization.`, 'success');

      // 3. Segment-based Translation
      setCurrentStage(3);
      addLog(`③ Translating to: ${selectedLanguages.join(', ').toUpperCase()}...`);
      addLog(`   - Strategy: Strict Time-Sync & Semantic Compression`);
      const translatedSegmentsMap = await translateSegments(segments, selectedLanguages);
      addLog('✅ Translations optimized for duration.', 'success');

      // 4. Generate & Stitch TTS
      setCurrentStage(4);
      addLog(`④ Synthesizing Dubbing Audio (Voice: ${selectedTtsVoice})...`);
      const finalResults: ProcessingResult[] = [];

      for (const lang of selectedLanguages) {
        const langSegments = translatedSegmentsMap[lang];
        if (!langSegments) continue;

        addLog(`   - [${lang.toUpperCase()}] Generating & Stitching ${langSegments.length} segments...`);
        
        const audioClips: { audioBuffer: ArrayBuffer; start: number }[] = [];
        const fullTextArr: string[] = [];

        const clipPromises = langSegments.map(async (seg) => {
             try {
               // Generate TTS for this specific short segment
               const buffer = await generateTTS(seg.text, selectedTtsVoice, tonePrompt, speakingRate);
               return { audioBuffer: buffer, start: seg.start, text: seg.text };
             } catch (e) {
               console.warn(`Failed TTS for segment: ${seg.text}`, e);
               return null;
             }
        });

        const processedClips = await Promise.all(clipPromises);
        
        for (const clip of processedClips) {
           if (clip) {
             audioClips.push(clip);
             fullTextArr.push(clip.text);
           }
        }

        addLog(`   - [${lang.toUpperCase()}] Merging into ${duration.toFixed(2)}s timeline...`);
        const stitchedUrl = await stitchAudioSegments(audioClips, duration);
        
        finalResults.push({ 
          language: lang, 
          text: fullTextArr.join(' '),
          audioUrl: stitchedUrl,
          segments: langSegments 
        });
      }
      
      setResults(finalResults);
      addLog('✅ Sync Dubbing Complete.', 'success');

      // 5. Save Result
      setCurrentStage(5);
      addLog('⑤ Preparing download package...');
      const transcriptData = { 
         original_language, 
         original_segments: segments, 
         translations: translatedSegmentsMap 
      };
      await generateDownloadables(transcriptData, saveLogs ? logsRef.current : null, finalResults);
      addLog('✅ Ready.', 'success');
      setAppState('completed');

    } catch (error) {
      console.error(error);
      const errMessage = error instanceof Error ? error.message : 'An unknown error occurred.';
      addLog(`❌ Error: ${errMessage}`, 'error');
      setErrorMessage(`Error: ${errMessage}`);
      setAppState('error');
      setCurrentStage(prev => Math.max(prev, 1));
    }
  }, [selectedFile, selectedLanguages, addLog, saveLogs, selectedTtsVoice, tonePrompt, speakingRate]);

  return (
    <div className="min-h-screen bg-gray-900 text-gray-200 font-sans">
      {errorMessage && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 bg-red-800 border border-red-600 text-white px-6 py-3 rounded-lg shadow-lg flex items-center gap-4 z-50 animate-fade-in-down">
          <ExclamationCircleIcon />
          <span>{errorMessage}</span>
          <button onClick={() => setErrorMessage(null)} className="text-red-200 hover:text-white font-bold text-xl">&times;</button>
        </div>
      )}
      <style>{`
        @keyframes fade-in-down {
          0% { opacity: 0; transform: translate(-50%, -20px); }
          100% { opacity: 1; transform: translate(-50%, 0); }
        }
        .animate-fade-in-down { animation: fade-in-down 0.3s ease-out forwards; }
        @keyframes fade-in {
          from { opacity: 0; } to { opacity: 1; }
        }
        .animate-fade-in { animation: fade-in 0.2s ease-out; }
      `}</style>

      <div className="container mx-auto p-4 md:p-8">
        <header className="text-center mb-8">
          <h1 className="text-4xl md:text-5xl font-bold text-transparent bg-clip-text bg-gradient-to-r from-purple-400 to-pink-600">
            🎧 Voice Localizer
          </h1>
          <p className="text-gray-400 mt-2">Sync Dubbing powered by Gemini 3 Pro</p>
        </header>

        <main className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2 space-y-8">
            <div className="bg-gray-800 rounded-lg p-6 shadow-lg border border-gray-700">
              <h2 className="text-xl font-semibold mb-4 border-b border-gray-700 pb-2 flex items-center gap-2">
                 <span className="bg-purple-500 w-6 h-6 rounded-full flex items-center justify-center text-xs text-white">1</span>
                 Upload Media
              </h2>
              <FileInput onFileChange={handleFileChange} file={selectedFile} />
            </div>

            <div className="bg-gray-800 rounded-lg p-6 shadow-lg border border-gray-700">
              <h2 className="text-xl font-semibold mb-4 border-b border-gray-700 pb-2 flex items-center gap-2">
                <span className="bg-purple-500 w-6 h-6 rounded-full flex items-center justify-center text-xs text-white">2</span>
                Select Target Languages
              </h2>
              <LanguageSelector
                languages={AVAILABLE_LANGUAGES}
                selectedLanguages={selectedLanguages}
                onChange={setSelectedLanguages}
              />
            </div>
            
            <div className="flex flex-col sm:flex-row items-center justify-center gap-4 mt-4">
               <button
                  onClick={handleStartProcess}
                  disabled={appState === 'processing' || !selectedFile || selectedLanguages.length === 0}
                  className="w-full sm:w-auto flex items-center justify-center gap-2 px-8 py-4 bg-gradient-to-r from-purple-500 to-pink-500 text-white font-bold rounded-lg shadow-lg hover:from-purple-600 hover:to-pink-600 transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed transform hover:scale-105 disabled:scale-100"
                >
                  <SparklesIcon />
                  {appState === 'processing' ? 'Synchronizing...' : 'Start Synchronization'}
                </button>
            </div>
          </div>

          <div className="lg:col-span-1 space-y-8">
             <SettingsSidebar 
                saveLogs={saveLogs} 
                onSaveLogsChange={setSaveLogs}
                selectedVoice={selectedTtsVoice}
                onVoiceChange={setSelectedTtsVoice}
                voices={GEMINI_TTS_VOICES}
                tonePrompt={tonePrompt}
                onTonePromptChange={setTonePrompt}
                speakingRate={speakingRate}
                onSpeakingRateChange={setSpeakingRate}
                onError={setErrorMessage}
              />
          </div>
        </main>
        
        {(appState === 'processing' || appState === 'completed' || appState === 'error') && (
          <div className="mt-8 bg-gray-800 rounded-lg p-6 shadow-lg border border-gray-700">
              <h2 className="text-xl font-semibold mb-4 border-b border-gray-700 pb-2">Dubbing Pipeline</h2>
              <ProgressTimeline stages={PROCESS_STAGES} currentStage={currentStage} status={appState} />
              <div className="mt-6">
                <LogConsole logs={logs} />
              </div>
          </div>
        )}

        {appState === 'completed' && results.length > 0 && (
          <div className="mt-8 bg-gray-800 rounded-lg p-6 shadow-lg border border-gray-700">
             <h2 className="text-xl font-semibold mb-4 border-b border-gray-700 pb-2">Results</h2>
             <p className="text-gray-400 mb-4">Your dubbed videos are synced. Use the player to verify the timing matches the original video lip movements/pauses.</p>
              <div id="download-links" className="flex items-center gap-4 mb-6 flex-wrap">
                {/* Download links injected here */}
              </div>
             <ResultsTable results={results} sourceFile={selectedFile} mediaDuration={mediaDuration} />
          </div>
        )}
      </div>
    </div>
  );
};

export default App;

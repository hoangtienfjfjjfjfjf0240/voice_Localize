import React, { useEffect, useRef, useState } from 'react';
import { ProcessingResult } from '../types';
import { PlayIcon, PauseIcon, DownloadIcon, CheckCircleIcon } from './icons';
import { AVAILABLE_LANGUAGES } from '../constants';

interface ResultsTableProps {
  results: ProcessingResult[];
  sourceFile: File | null;
  mediaDuration: number;
}

const ResultsTable: React.FC<ResultsTableProps> = ({ results, sourceFile, mediaDuration }) => {
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [activeAudioUrl, setActiveAudioUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [activeLang, setActiveLang] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'list' | 'theater'>('list');
  
  // Rendering State
  const [isRendering, setIsRendering] = useState(false);
  const [renderingLang, setRenderingLang] = useState<string | null>(null);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderQueue, setRenderQueue] = useState<string[]>([]);

  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (sourceFile) {
      const url = URL.createObjectURL(sourceFile);
      setVideoUrl(url);
      return () => URL.revokeObjectURL(url);
    }
  }, [sourceFile]);

  // Sync Logic
  useEffect(() => {
    const video = videoRef.current;
    const audio = audioRef.current;

    if (!video || !audio) return;
    if (isRendering) return;

    const handlePlay = () => {
      video.play().catch(() => {}); 
      setIsPlaying(true);
    };
    
    const handlePause = () => {
      video.pause();
      setIsPlaying(false);
    };
    
    const handleSeek = () => {
      if (Math.abs(video.currentTime - audio.currentTime) > 0.1) {
        video.currentTime = audio.currentTime;
      }
    };

    const handleEnded = () => {
      setIsPlaying(false);
      video.pause();
      video.currentTime = 0;
    };

    audio.addEventListener('play', handlePlay);
    audio.addEventListener('pause', handlePause);
    audio.addEventListener('seeking', handleSeek);
    audio.addEventListener('timeupdate', handleSeek); 
    audio.addEventListener('ended', handleEnded);

    return () => {
      audio.removeEventListener('play', handlePlay);
      audio.removeEventListener('pause', handlePause);
      audio.removeEventListener('seeking', handleSeek);
      audio.removeEventListener('timeupdate', handleSeek);
      audio.removeEventListener('ended', handleEnded);
    };
  }, [activeAudioUrl, isRendering]);

  const handlePreview = (result: ProcessingResult) => {
    if (isRendering) return; 

    if (activeAudioUrl === result.audioUrl) {
      if (isPlaying) {
        audioRef.current?.pause();
      } else {
        audioRef.current?.play();
      }
    } else {
      setActiveAudioUrl(result.audioUrl);
      setActiveLang(result.language);
      if (videoRef.current) {
        videoRef.current.currentTime = 0;
        videoRef.current.muted = true; 
      }
      setTimeout(() => audioRef.current?.play(), 100);
    }
  };

  // --- Video Rendering Logic (Promisified) ---
  const renderAndDownload = async (result: ProcessingResult): Promise<void> => {
    if (!sourceFile) return;
    
    return new Promise((resolve, reject) => {
      setRenderingLang(result.language);
      setRenderProgress(0);
      
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      
      const tempVideo = document.createElement('video');
      tempVideo.src = URL.createObjectURL(sourceFile);
      tempVideo.muted = true; 
      tempVideo.crossOrigin = "anonymous";
      
      const tempAudio = new Audio(result.audioUrl);
      tempAudio.crossOrigin = "anonymous";

      Promise.all([
        new Promise((res) => { tempVideo.onloadeddata = res; }),
        new Promise((res) => { tempAudio.onloadeddata = res; })
      ]).then(() => {
          canvas.width = tempVideo.videoWidth;
          canvas.height = tempVideo.videoHeight;

          // Use the exact calculated duration from the input file
          const duration = mediaDuration > 0 ? mediaDuration : (tempVideo.duration || 10);

          // Setup MediaRecorder
          const stream = canvas.captureStream(30); 
          const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
          const dest = audioCtx.createMediaStreamDestination();
          const source = audioCtx.createMediaElementSource(tempAudio);
          source.connect(dest);
          
          const combinedStream = new MediaStream([
            ...stream.getVideoTracks(),
            ...dest.stream.getAudioTracks()
          ]);

          const mediaRecorder = new MediaRecorder(combinedStream, {
            mimeType: 'video/webm;codecs=vp9,opus'
          });

          const chunks: Blob[] = [];
          mediaRecorder.ondataavailable = (e) => {
            if (e.data.size > 0) chunks.push(e.data);
          };

          mediaRecorder.onstop = () => {
            const blob = new Blob(chunks, { type: 'video/webm' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${result.language}_dubbed_video_${duration.toFixed(0)}s.webm`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            
            URL.revokeObjectURL(url);
            audioCtx.close();
            resolve();
          };

          mediaRecorder.start();
          tempVideo.play();
          tempAudio.play();

          const drawFrame = () => {
            if (!ctx) return;
            ctx.drawImage(tempVideo, 0, 0, canvas.width, canvas.height);
            
            const progress = (tempVideo.currentTime / duration) * 100;
            setRenderProgress(Math.min(progress, 100));

            // STRICTLY enforce the video duration
            // If audio finishes early, video keeps playing silent until duration
            // If video finishes, stop.
            if (tempVideo.ended || tempVideo.currentTime >= duration) {
              mediaRecorder.stop();
              tempVideo.pause();
              tempAudio.pause();
            } else {
              requestAnimationFrame(drawFrame);
            }
          };

          drawFrame();
      }).catch(reject);
    });
  };

  const handleSingleDownload = async (result: ProcessingResult) => {
      if (isRendering) return;
      setIsRendering(true);
      try {
          await renderAndDownload(result);
      } catch (e) {
          console.error(e);
          alert("Failed to render video.");
      } finally {
          setIsRendering(false);
          setRenderingLang(null);
          setRenderProgress(0);
      }
  }

  const handleDownloadAll = async () => {
      if (isRendering) return;
      setIsRendering(true);
      
      // Sequential execution to prevent browser crash
      for (let i = 0; i < results.length; i++) {
          const result = results[i];
          try {
             await renderAndDownload(result);
          } catch (e) {
             console.error(`Failed to render ${result.language}`, e);
          }
      }
      
      setIsRendering(false);
      setRenderingLang(null);
      setRenderProgress(0);
  }

  return (
    <div className="space-y-6">
      {/* Overlay for Rendering */}
      {isRendering && (
        <div className="fixed inset-0 bg-black/90 z-50 flex flex-col items-center justify-center text-white">
          <div className="text-center max-w-md">
              <h3 className="text-2xl font-bold animate-pulse mb-2">Processing Video...</h3>
              <p className="text-purple-400 font-mono mb-4">
                  Language: {renderingLang?.toUpperCase()}
              </p>
              <div className="w-64 bg-gray-700 h-4 rounded-full overflow-hidden mb-2 mx-auto">
                <div 
                  className="h-full bg-gradient-to-r from-purple-500 to-pink-500 transition-all duration-100" 
                  style={{ width: `${renderProgress}%` }}
                />
              </div>
              <p className="text-gray-500 text-xs">
                  Rendering <strong>{mediaDuration.toFixed(1)}s</strong> video. Please wait...
              </p>
          </div>
        </div>
      )}

      {/* Action Bar */}
      <div className="flex justify-between items-center">
        <button
          onClick={handleDownloadAll}
          disabled={isRendering}
          className="flex items-center gap-2 px-6 py-3 bg-green-600 hover:bg-green-700 text-white rounded-lg font-bold shadow-lg transition-transform hover:scale-105 disabled:opacity-50 disabled:scale-100"
        >
          <DownloadIcon />
          Download All Videos (Batch)
        </button>

        <div className="bg-gray-800 p-1 rounded-lg inline-flex">
           <button 
             onClick={() => setViewMode('list')}
             className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors ${viewMode === 'list' ? 'bg-gray-600 text-white' : 'text-gray-400 hover:text-white'}`}
           >
             List View
           </button>
           <button 
             onClick={() => setViewMode('theater')}
             className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors ${viewMode === 'theater' ? 'bg-purple-600 text-white' : 'text-gray-400 hover:text-white'}`}
           >
             Theater Mode
           </button>
        </div>
      </div>

      <div className={`grid gap-8 ${viewMode === 'theater' ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-3'}`}>
        {/* Video Preview Section */}
        <div className={`${viewMode === 'theater' ? 'w-full max-w-4xl mx-auto' : 'lg:col-span-1'} flex flex-col gap-4`}>
          <div className="bg-black rounded-xl overflow-hidden shadow-2xl border border-gray-700 relative aspect-video group">
            {videoUrl ? (
              <video
                ref={videoRef}
                src={videoUrl}
                className="w-full h-full object-contain"
                muted 
                playsInline
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-gray-600">
                No Video Source
              </div>
            )}
            
            {/* Status Overlay */}
            <div className="absolute top-4 left-4 flex flex-col gap-2">
               <div className="bg-black/80 text-white text-xs px-3 py-1.5 rounded-full backdrop-blur-md flex items-center gap-2 border border-white/10">
                  <span className={`w-2 h-2 rounded-full ${activeLang ? 'bg-green-500' : 'bg-gray-500'} ${isPlaying ? 'animate-pulse' : ''}`}/>
                  {activeLang ? (
                    <span className="font-medium">PREVIEW: {AVAILABLE_LANGUAGES.find(l => l.code === activeLang)?.name.toUpperCase()}</span>
                  ) : (
                    <span>ORIGINAL VIDEO (MUTED)</span>
                  )}
               </div>
            </div>

            {/* Floating Controls in Theater Mode */}
            {viewMode === 'theater' && activeAudioUrl && (
                <div className="absolute bottom-0 left-0 right-0 p-4 bg-gradient-to-t from-black/90 to-transparent opacity-0 group-hover:opacity-100 transition-opacity">
                   <div className="flex justify-center">
                      <button 
                        onClick={() => isPlaying ? audioRef.current?.pause() : audioRef.current?.play()}
                        className="bg-white text-black rounded-full p-4 hover:scale-105 transition-transform"
                      >
                         {isPlaying ? <PauseIcon /> : <PlayIcon />}
                      </button>
                   </div>
                </div>
            )}
          </div>
          
          {/* Hidden Audio Element (Master Controller) */}
          <audio 
            ref={audioRef} 
            src={activeAudioUrl || undefined} 
            className={viewMode === 'theater' ? 'hidden' : 'w-full h-8 mt-2'}
            controls={viewMode !== 'theater'}
          />
           
          {viewMode !== 'theater' && (
             <p className="text-xs text-center text-gray-500">
                Audio controls video playback for synchronization.
             </p>
          )}
        </div>

        {/* Results List */}
        <div className={`${viewMode === 'theater' ? 'max-w-4xl mx-auto w-full' : 'lg:col-span-2'} overflow-hidden rounded-xl border border-gray-700 bg-gray-800/30`}>
          <table className="w-full text-left text-sm text-gray-400">
            <thead className="bg-gray-900/80 text-gray-200 font-medium uppercase backdrop-blur-sm">
              <tr>
                <th className="px-6 py-4">Language</th>
                <th className="px-6 py-4 w-1/2">Smart Dub Script</th>
                <th className="px-6 py-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-700/50">
              {results.map((result) => {
                const langName = AVAILABLE_LANGUAGES.find((l) => l.code === result.language)?.name || result.language;
                const isActive = activeAudioUrl === result.audioUrl;

                return (
                  <tr key={result.language} className={`transition-colors ${isActive ? 'bg-purple-900/20' : 'hover:bg-gray-700/30'}`}>
                    <td className="px-6 py-4 font-medium text-white">
                      <div className="flex items-center gap-3">
                         <span className="w-8 h-8 rounded-full bg-gray-700 flex items-center justify-center text-xs font-bold">
                            {result.language.toUpperCase()}
                         </span>
                         <span>{langName}</span>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <p className="line-clamp-2 text-gray-300 font-mono text-xs leading-relaxed" title={result.text}>
                        {result.text}
                      </p>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex items-center justify-end gap-2 flex-wrap">
                        <button
                          onClick={() => handlePreview(result)}
                          disabled={isRendering}
                          className={`
                            flex items-center gap-2 px-3 py-2 rounded-lg font-medium transition-all text-xs
                            ${isActive && isPlaying 
                              ? 'bg-purple-500 text-white' 
                              : 'bg-gray-700 text-gray-300 hover:bg-gray-600 hover:text-white'}
                          `}
                        >
                          {isActive && isPlaying ? 'Pause' : 'Preview'}
                        </button>

                        <button
                          onClick={() => handleSingleDownload(result)}
                          disabled={isRendering}
                          className="flex items-center gap-2 px-3 py-2 rounded-lg font-medium transition-all text-xs bg-gray-700 hover:bg-gray-600 text-white disabled:opacity-50"
                          title="Merge & Download Single Video"
                        >
                          <DownloadIcon />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default ResultsTable;
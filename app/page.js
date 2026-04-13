"use client";

import React, { useState, useRef, useCallback, useEffect } from 'react';
import { UploadCloud, Download, Music, Settings, RefreshCw, FileAudio, X, AlertCircle, Headphones } from 'lucide-react';

// --- WAV Encoding Utilities ---
// These functions manually construct a valid .wav file from raw PCM AudioBuffer data.
const writeString = (view, offset, string) => {
  for (let i = 0; i < string.length; i++) {
    view.setUint8(offset + i, string.charCodeAt(i));
  }
};

const floatTo16BitPCM = (output, offset, input) => {
  for (let i = 0; i < input.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, input[i]));
    output.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }
};

const interleave = (inputL, inputR) => {
  const length = inputL.length + inputR.length;
  const result = new Float32Array(length);
  let index = 0, inputIndex = 0;
  while (index < length) {
    result[index++] = inputL[inputIndex];
    result[index++] = inputR[inputIndex];
    inputIndex++;
  }
  return result;
};

const encodeWAV = (samples, sampleRate, numChannels) => {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true); // byte rate
  view.setUint16(32, numChannels * 2, true); // block align
  view.setUint16(34, 16, true); // bit depth (16-bit)
  writeString(view, 36, 'data');
  view.setUint32(40, samples.length * 2, true);
  floatTo16BitPCM(view, 44, samples);

  return new Blob([view], { type: 'audio/wav' });
};

const audioBufferToWav = (buffer) => {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  let samples;

  if (numChannels === 2) {
    samples = interleave(buffer.getChannelData(0), buffer.getChannelData(1));
  } else {
    samples = buffer.getChannelData(0);
  }

  return encodeWAV(samples, sampleRate, numChannels);
};

// --- MP3 Encoding Utilities ---
const loadLameJs = () => {
  return new Promise((resolve, reject) => {
    if (window.lamejs) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/lamejs/1.2.1/lame.min.js';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load MP3 encoder from CDN.'));
    document.head.appendChild(script);
  });
};

const encodeMP3 = async (buffer, numChannels, sampleRate, kbps = 128) => {
  await loadLameJs();
  const lamejs = window.lamejs;
  const mp3encoder = new lamejs.Mp3Encoder(numChannels, sampleRate, kbps);
  const mp3Data = [];
  
  const left = buffer.getChannelData(0);
  const right = numChannels === 2 ? buffer.getChannelData(1) : new Float32Array(0);
  
  const sampleBlockSize = 1152; // Multiples of 1152 are required for LAME
  const left16 = new Int16Array(left.length);
  const right16 = numChannels === 2 ? new Int16Array(right.length) : new Int16Array(0);

  // Convert Float32 to Int16
  for (let i = 0; i < left.length; i++) {
    left16[i] = left[i] < 0 ? left[i] * 32768 : left[i] * 32767;
    if (numChannels === 2) {
      right16[i] = right[i] < 0 ? right[i] * 32768 : right[i] * 32767;
    }
  }

  // Encode in chunks
  for (let i = 0; i < left.length; i += sampleBlockSize) {
    const leftChunk = left16.subarray(i, i + sampleBlockSize);
    let mp3buf;
    if (numChannels === 2) {
      const rightChunk = right16.subarray(i, i + sampleBlockSize);
      mp3buf = mp3encoder.encodeBuffer(leftChunk, rightChunk);
    } else {
      mp3buf = mp3encoder.encodeBuffer(leftChunk);
    }
    if (mp3buf.length > 0) mp3Data.push(mp3buf);
  }
  
  // Finish encoding
  const mp3buf = mp3encoder.flush();
  if (mp3buf.length > 0) mp3Data.push(mp3buf);
  
  return new Blob(mp3Data, { type: 'audio/mp3' });
};

export default function App() {
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isConverting, setIsConverting] = useState(false);
  const [convertedUrl, setConvertedUrl] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  // Conversion Settings
  const [targetFormat, setTargetFormat] = useState('wav');
  const [targetSampleRate, setTargetSampleRate] = useState(44100);
  const [targetChannels, setTargetChannels] = useState(2); // 1 = Mono, 2 = Stereo

  const fileInputRef = useRef(null);

  // Handle Drag & Drop
  const handleDragOver = useCallback((e) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const processFile = (file) => {
    if (!file) return;

    if (!file.type.startsWith('audio/') && !file.type.includes('video/')) {
      showError('Please upload a valid audio or video file.');
      return;
    }

    setSelectedFile(file);
    setConvertedUrl(null); // Reset previous conversion
    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl(objectUrl);
  };

  const handleDrop = useCallback((e) => {
    e.preventDefault();
    setIsDragging(false);
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      processFile(files[0]);
    }
  }, []);

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files.length > 0) {
      processFile(e.target.files[0]);
    }
  };

  const showError = (msg) => {
    setErrorMsg(msg);
    setTimeout(() => setErrorMsg(''), 5000);
  };

  const clearFile = () => {
    setSelectedFile(null);
    setPreviewUrl(null);
    setConvertedUrl(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Core Conversion Logic using Web Audio API
  const convertAudio = async () => {
    if (!selectedFile) return;
    setIsConverting(true);

    // Short delay to allow React to render the "Processing" UI before CPU-intensive tasks block the main thread
    await new Promise(r => setTimeout(r, 50));

    try {
      // 1. Read file as ArrayBuffer
      const arrayBuffer = await selectedFile.arrayBuffer();

      // 2. Decode the audio data (Browser handles MP3, AAC, OGG, etc. natively)
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const decodedBuffer = await audioCtx.decodeAudioData(arrayBuffer);

      // 3. Resample and mix channels using OfflineAudioContext
      const duration = decodedBuffer.duration;
      const offlineCtx = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(
        targetChannels,
        Math.ceil(duration * targetSampleRate),
        targetSampleRate
      );

      const source = offlineCtx.createBufferSource();
      source.buffer = decodedBuffer;
      source.connect(offlineCtx.destination);
      source.start();

      const renderedBuffer = await offlineCtx.startRendering();

      // 4. Encode the processed buffer to the selected format
      let outputBlob;
      if (targetFormat === 'mp3') {
        outputBlob = await encodeMP3(renderedBuffer, targetChannels, targetSampleRate);
      } else {
        outputBlob = audioBufferToWav(renderedBuffer);
      }
      
      // 5. Create final URL
      const finalUrl = URL.createObjectURL(outputBlob);
      setConvertedUrl(finalUrl);
      setIsConverting(false);

    } catch (error) {
      console.error(error);
      showError(error.message || 'Failed to process audio. The format might be unsupported or corrupted.');
      setIsConverting(false);
    }
  };

  // Cleanup object URLs to prevent memory leaks
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      if (convertedUrl) URL.revokeObjectURL(convertedUrl);
    };
  }, [previewUrl, convertedUrl]);

  return (
    <div className="min-h-screen bg-indigo-50 text-slate-900 p-4 md:p-8 font-sans selection:bg-indigo-200">
      <div className="max-w-5xl mx-auto space-y-6">
        
        {/* Header */}
        <header className="flex items-center space-x-3 mb-8">
          <div className="bg-indigo-600 p-2.5 rounded-xl shadow-lg shadow-indigo-600/20">
            <Headphones className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">AudioShift</h1>
            <p className="text-sm text-slate-500 font-medium">Browser-Native Audio & Video to WAV Converter</p>
          </div>
        </header>

        {/* Error Notification */}
        {errorMsg && (
          <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded-xl flex items-center space-x-3 animate-in fade-in slide-in-from-top-4">
            <AlertCircle className="w-5 h-5 flex-shrink-0" />
            <p className="font-medium text-sm">{errorMsg}</p>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          
          {/* Left Column: Upload & Settings */}
          <div className="lg:col-span-5 space-y-6">
            
            {/* Upload Zone */}
            <div 
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => !selectedFile && fileInputRef.current?.click()}
              className={`
                relative border-2 border-dashed rounded-3xl p-8 text-center transition-all duration-200 ease-out
                ${selectedFile ? 'border-slate-200 bg-white' : isDragging ? 'border-indigo-500 bg-indigo-50 scale-[1.02]' : 'border-slate-300 bg-slate-100 hover:bg-slate-200 hover:border-slate-400 cursor-pointer'}
              `}
            >
              <input 
                type="file" 
                ref={fileInputRef}
                onChange={handleFileChange}
                accept="audio/*,video/*"
                className="hidden"
              />

              {selectedFile ? (
                <div className="flex flex-col items-center space-y-4">
                  <div className="relative group">
                    <div className="w-20 h-20 rounded-full bg-indigo-100 border border-indigo-200 flex items-center justify-center shadow-sm">
                      <Music className="w-8 h-8 text-indigo-500" />
                    </div>
                    <button 
                      onClick={(e) => { e.stopPropagation(); clearFile(); }}
                      className="absolute -top-1 -right-1 bg-white border border-slate-200 text-slate-500 hover:text-red-500 rounded-full p-1.5 shadow-md transition-colors"
                      title="Remove file"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="text-sm w-full px-4">
                    <p className="font-semibold text-slate-700 truncate">{selectedFile.name}</p>
                    <p className="text-slate-400 mt-0.5">{(selectedFile.size / (1024 * 1024)).toFixed(2)} MB • {selectedFile.type || 'Unknown Type'}</p>
                  </div>
                  
                  {/* Original Media Preview */}
                  <div className="w-full max-w-[240px] pt-2" onClick={e => e.stopPropagation()}>
                    {selectedFile.type.startsWith('video/') ? (
                      <video controls src={previewUrl} className="w-full h-32 bg-black rounded-lg outline-none object-contain" />
                    ) : (
                      <audio controls src={previewUrl} className="w-full h-10 outline-none" />
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center space-y-4 py-6">
                  <div className="bg-white p-4 rounded-full shadow-sm">
                    <UploadCloud className="w-8 h-8 text-indigo-500" />
                  </div>
                  <div>
                    <p className="font-semibold text-slate-700 text-lg">Drop your audio or video here</p>
                    <p className="text-slate-500 text-sm mt-1">or click to browse from your device</p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2 mt-4 px-4">
                    <span className="px-2.5 py-1 bg-white border border-slate-200 rounded text-xs font-medium text-slate-500">MP3</span>
                    <span className="px-2.5 py-1 bg-white border border-slate-200 rounded text-xs font-medium text-slate-500">M4A</span>
                    <span className="px-2.5 py-1 bg-white border border-slate-200 rounded text-xs font-medium text-slate-500">OGG</span>
                    <span className="px-2.5 py-1 bg-white border border-slate-200 rounded text-xs font-medium text-slate-500">WAV</span>
                    <span className="px-2.5 py-1 bg-indigo-50 border border-indigo-200 rounded text-xs font-medium text-indigo-600">MP4</span>
                    <span className="px-2.5 py-1 bg-indigo-50 border border-indigo-200 rounded text-xs font-medium text-indigo-600">WEBM</span>
                  </div>
                </div>
              )}
            </div>

            {/* Settings Panel */}
            <div className={`bg-white rounded-3xl p-6 shadow-sm border border-slate-200 transition-opacity duration-300 ${!selectedFile ? 'opacity-50 pointer-events-none' : 'opacity-100'}`}>
              <div className="flex items-center space-x-2 mb-6 text-slate-800">
                <Settings className="w-5 h-5" />
                <h2 className="font-semibold">Export Settings</h2>
              </div>

              <div className="space-y-6">
                
                {/* Format Selection */}
                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-2">Output Format</label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { val: 'wav', label: 'WAV (Lossless)' },
                      { val: 'mp3', label: 'MP3 (Compressed)' }
                    ].map((opt) => (
                      <button
                        key={opt.val}
                        onClick={() => { setTargetFormat(opt.val); setConvertedUrl(null); }}
                        className={`py-2 px-3 text-sm font-medium rounded-xl border transition-all ${targetFormat === opt.val ? 'bg-indigo-50 border-indigo-600 text-indigo-700' : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50'}`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Channels Selection */}
                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-2">Channels</label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { val: 1, label: 'Mono (1 Ch)' },
                      { val: 2, label: 'Stereo (2 Ch)' }
                    ].map((opt) => (
                      <button
                        key={opt.val}
                        onClick={() => { setTargetChannels(opt.val); setConvertedUrl(null); }}
                        className={`py-2 px-3 text-sm font-medium rounded-xl border transition-all ${targetChannels === opt.val ? 'bg-indigo-50 border-indigo-600 text-indigo-700' : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50'}`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Sample Rate Selection */}
                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-2">Sample Rate</label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { val: 8000, label: '8,000 Hz (Phone)' },
                      { val: 16000, label: '16,000 Hz (Voice)' },
                      { val: 44100, label: '44,100 Hz (CD)' },
                      { val: 48000, label: '48,000 Hz (Pro)' }
                    ].map((opt) => (
                      <button
                        key={opt.val}
                        onClick={() => { setTargetSampleRate(opt.val); setConvertedUrl(null); }}
                        className={`py-2 px-3 text-xs font-medium rounded-xl border transition-all ${targetSampleRate === opt.val ? 'bg-indigo-50 border-indigo-600 text-indigo-700' : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50'}`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

              </div>

              {/* Convert Button */}
              <button 
                onClick={convertAudio}
                disabled={!selectedFile || isConverting}
                className="w-full mt-8 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-300 disabled:cursor-not-allowed text-white font-semibold py-3.5 px-4 rounded-xl transition-all flex items-center justify-center space-x-2 shadow-sm shadow-indigo-600/30"
              >
                {isConverting ? (
                  <>
                    <RefreshCw className="w-5 h-5 animate-spin" />
                    <span>Processing Audio...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-5 h-5" />
                    <span>Convert to {targetFormat.toUpperCase()}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Right Column: Result/Preview */}
          <div className="lg:col-span-7">
            <div className="bg-slate-900 rounded-3xl p-6 shadow-xl border border-slate-800 h-full min-h-[400px] flex flex-col relative overflow-hidden">
              
              <div className="flex items-center space-x-2 mb-6 text-slate-200 shrink-0">
                <FileAudio className="w-5 h-5" />
                <h2 className="font-semibold text-lg">Converted Result</h2>
              </div>

              <div className="flex-1 bg-slate-800/50 border border-slate-700 rounded-2xl flex flex-col items-center justify-center p-6 relative">
                
                {/* Decorative Background Elements */}
                <div className="absolute inset-0 flex items-center justify-center opacity-10 pointer-events-none overflow-hidden">
                   <div className="w-64 h-64 bg-indigo-500 rounded-full blur-3xl"></div>
                </div>
                
                {convertedUrl ? (
                  <div className="w-full max-w-md space-y-8 z-10 animate-in zoom-in-95 duration-300">
                    <div className="text-center space-y-2">
                       <div className="w-20 h-20 bg-emerald-500/10 text-emerald-400 rounded-full flex items-center justify-center mx-auto mb-4 border border-emerald-500/20">
                          <Music className="w-10 h-10" />
                       </div>
                       <h3 className="text-xl font-bold text-white">Conversion Complete</h3>
                       <p className="text-slate-400 text-sm">
                          {targetSampleRate} Hz • {targetChannels === 1 ? 'Mono' : 'Stereo'} • {targetFormat.toUpperCase()}
                       </p>
                    </div>
                    
                    <div className="bg-slate-900/80 p-4 rounded-xl border border-slate-700">
                      <audio controls src={convertedUrl} className="w-full outline-none" />
                    </div>
                  </div>
                ) : previewUrl ? (
                   <div className="text-center space-y-4 opacity-40 p-6 z-10">
                      <RefreshCw className="w-12 h-12 mx-auto text-slate-400" />
                      <p className="text-slate-300 font-medium text-lg">Ready to convert</p>
                      <p className="text-slate-500 text-sm max-w-[250px] mx-auto leading-relaxed">Adjust your settings, then click convert to generate a pristine audio file.</p>
                   </div>
                ) : (
                  <div className="text-center z-10 opacity-30">
                    <Headphones className="w-16 h-16 mx-auto mb-3 text-slate-400" />
                    <p className="text-slate-400 text-sm font-medium">No audio uploaded yet</p>
                  </div>
                )}
              </div>

              {/* Download Action */}
              <div className={`mt-6 shrink-0 transition-all duration-300 ${convertedUrl ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0 pointer-events-none absolute bottom-0 left-0 right-0'}`}>
                {convertedUrl && (
                  <a 
                    href={convertedUrl} 
                    download={`converted_audio_${targetSampleRate}Hz.${targetFormat}`}
                    className="w-full bg-emerald-500 hover:bg-emerald-400 text-slate-900 font-bold py-4 px-4 rounded-xl transition-all flex items-center justify-center space-x-2 shadow-lg shadow-emerald-500/20"
                  >
                    <Download className="w-5 h-5" />
                    <span>Download {targetFormat.toUpperCase()} File</span>
                  </a>
                )}
              </div>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}
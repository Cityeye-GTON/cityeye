import { useState, useRef, useCallback } from 'react';
import { Mic } from 'lucide-react';
import { transcribeAudio } from '../lib/client/api';
import { recordingToWavBase64 } from '../lib/client/wav';

const MAX_RECORDING_MS = 60_000;
const RECORDER_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
];

function pickRecorderOptions() {
  const mimeType = RECORDER_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
  return mimeType ? { mimeType } : {};
}

/**
 * VoiceInput — record voice and transcribe via Alem STT (Kazakh/Russian).
 */
export function VoiceInput({ onTranscript, disabled = false }) {
  const [recording, setRecording] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState(null);
  const stopTimerRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);

  const startRecording = useCallback(async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream, pickRecorderOptions());
      mediaRecorderRef.current = mediaRecorder;
      chunksRef.current = [];

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        clearTimeout(stopTimerRef.current);
        setRecording(false);
        const blob = new Blob(chunksRef.current, { type: mediaRecorder.mimeType });

        setProcessing(true);
        try {
          const base64 = await recordingToWavBase64(blob);
          const { text } = await transcribeAudio(base64, 'recording.wav');
          if (text?.trim()) onTranscript?.(text.trim());
          else setError('Не удалось разобрать речь. Попробуйте ещё раз или напишите текстом.');
        } catch (err) {
          console.error('Transcription failed:', err);
          setError('Не удалось распознать голос. Напишите, пожалуйста, текстом.');
        } finally {
          setProcessing(false);
        }
      };

      mediaRecorder.start();
      setRecording(true);
      stopTimerRef.current = setTimeout(() => {
        if (mediaRecorder.state === 'recording') mediaRecorder.stop();
      }, MAX_RECORDING_MS);
    } catch (err) {
      console.error('Microphone access denied:', err);
      setError('Нет доступа к микрофону.');
    }
  }, [onTranscript]);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
    setRecording(false);
  }, []);

  const isDisabled = disabled || processing;

  if (processing) {
    return (
      <span className="inline-flex min-h-11 items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 border border-slate-200 text-slate-500 text-[13px] font-semibold">
        <span className="w-3.5 h-3.5 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" />
        Распознаю...
      </span>
    );
  }

  if (recording) {
    return (
      <button
        type="button"
        onClick={stopRecording}
        className="inline-flex min-h-11 items-center gap-1.5 px-3 py-2 rounded-xl border-2 border-red-400 bg-red-50 text-red-600 text-[13px] font-semibold animate-pulse hover:bg-red-100 transition"
      >
        <span className="w-2 h-2 rounded-full bg-red-500" />
        Запись... (стоп)
      </button>
    );
  }

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={startRecording}
        disabled={isDisabled}
        title="Голосовой ввод (KZ/RU)"
        className="inline-flex min-h-11 items-center gap-1.5 px-3 py-2 rounded-xl border-[1.5px] border-gov-200 bg-gov-50 text-gov-600 text-[13px] font-semibold hover:bg-gov-100 transition disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <Mic size={14} aria-hidden="true" />
        Голос (KZ/RU)
      </button>
      {error && (
        <span role="alert" className="text-[12px] text-rose-700">
          {error}
        </span>
      )}
    </span>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Cpu,
  Crosshair,
  Loader2,
  Mic,
  RefreshCw,
  Send,
  Shield,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { readApiJson } from '../lib/apiClient';
import { uploadMediaFile, type UploadedMediaResult } from '../lib/firebase';
import {
  createDrainReportRecord,
  updateReportDetailsByResident,
} from '../lib/firestoreService';
import {
  REPORT_CATEGORIES,
  type ReportAnalysis,
  type ReportCategory,
} from '../shared/types';
import { resolveSubmitAction } from '../shared/submissionGuard';
import { validateDrainReportInput } from '../shared/validation';
import { LeafletMap } from './LeafletMap';
import { PriorityText } from './StatusMeta';

type VoiceStatus = 'idle' | 'recording' | 'uploading' | 'transcribing' | 'ready' | 'error';

function formatElapsed(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function ReportSubmissionView({
  onReportSubmitted,
}: {
  onReportSubmitted: (reportId: string) => void;
}) {
  const { user, profile, idToken } = useAuth();

  const [category, setCategory] = useState<ReportCategory>('Blocked drain');
  const [description, setDescription] = useState('');
  const [addressLabel, setAddressLabel] = useState('');
  const [position, setPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [locationSource, setLocationSource] = useState<'gps' | 'map_pin' | null>(null);
  const [hideExactLocationPublicly, setHideExactLocationPublicly] = useState(true);
  const [locError, setLocError] = useState<string | null>(null);
  const [locLoading, setLocLoading] = useState(false);

  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [uploadedImage, setUploadedImage] = useState<UploadedMediaResult | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageUploadError, setImageUploadError] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Voice note state machine
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>('idle');
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [uploadedAudio, setUploadedAudio] = useState<UploadedMediaResult | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const lastAudioBlobRef = useRef<Blob | null>(null);

  // AI Agent & Submit state
  const [analyzing, setAnalyzing] = useState(false);
  const [previewAnalysis, setPreviewAnalysis] = useState<ReportAnalysis | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedReportId, setSavedReportId] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const submitInFlightRef = useRef(false);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const handleRequestGps = () => {
    setLocError(null);
    if (!navigator.geolocation) {
      setLocError('Geolocation is not supported by this browser. Click on the map to place a pin.');
      return;
    }
    setLocLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPosition({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
        setLocationSource('gps');
        setLocLoading(false);
      },
      (err) => {
        setLocLoading(false);
        setLocError(
          `Location permission unavailable (${err.message}). Click anywhere on the map below to set the exact pin.`
        );
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const cleanupDraftAsset = async (assetId?: string) => {
    if (!assetId || !idToken) return;
    await fetch(`/api/uploads/${encodeURIComponent(assetId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${idToken}` },
    }).catch(() => {});
  };

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setErrorMsg('Please select a JPEG, PNG, or WebP photograph.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('Photo must be 5 MB or smaller.');
      return;
    }
    if (uploadedImage?.assetId) {
      void cleanupDraftAsset(uploadedImage.assetId);
    }
    setErrorMsg(null);
    setImageUploadError(null);
    setImageFile(file);
    setUploadedImage(null);
    setPreviewAnalysis(null);
    setImagePreviewUrl(URL.createObjectURL(file));
  };

  const handleRemoveImage = () => {
    if (uploadedImage?.assetId) {
      void cleanupDraftAsset(uploadedImage.assetId);
    }
    setImageFile(null);
    setImagePreviewUrl(null);
    setUploadedImage(null);
    setImageUploadError(null);
    setPreviewAnalysis(null);
    if (photoInputRef.current) {
      photoInputRef.current.value = '';
    }
  };

  const ensureUploadedImage = async (): Promise<UploadedMediaResult> => {
    if (uploadedImage) return uploadedImage;
    if (!imageFile) throw new Error('Please upload a drainage photograph first.');
    if (!idToken) throw new Error('Sign in required to upload media.');
    setUploadingImage(true);
    setImageUploadError(null);
    try {
      const result = await uploadMediaFile(imageFile, 'image', idToken, 'report_photo');
      setUploadedImage(result);
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cloudinary photo upload failed.';
      setImageUploadError(msg);
      throw err;
    } finally {
      setUploadingImage(false);
    }
  };

  const startRecording = async () => {
    setVoiceError(null);
    if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
      setVoiceStatus('error');
      setVoiceError(
        'Voice recording is not supported in this browser. Upload an audio file instead.'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        if (timerRef.current) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;

        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (!idToken || blob.size === 0) {
          setVoiceStatus('idle');
          return;
        }

        lastAudioBlobRef.current = blob;
        setVoiceStatus('uploading');
        try {
          const uploaded = await uploadMediaFile(blob, 'audio', idToken, 'voice_note');
          setUploadedAudio(uploaded);
          lastAudioBlobRef.current = null;
          setVoiceStatus('ready');
        } catch (err) {
          setVoiceStatus('error');
          setVoiceError(
            err instanceof Error ? err.message : 'Failed to upload voice note to Cloudinary.'
          );
        }
      };

      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecordingSeconds(0);
      setVoiceStatus('recording');
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setVoiceStatus('error');
      setVoiceError('Microphone permission denied. Type your description or upload an audio file.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !idToken) return;
    lastAudioBlobRef.current = file;
    setVoiceError(null);
    setVoiceStatus('uploading');
    try {
      const uploaded = await uploadMediaFile(file, 'audio', idToken, 'voice_note');
      setUploadedAudio(uploaded);
      lastAudioBlobRef.current = null;
      setVoiceStatus('ready');
    } catch (err) {
      setVoiceStatus('error');
      setVoiceError(err instanceof Error ? err.message : 'Audio upload to Cloudinary failed.');
    }
  };

  const handleRetryAudioUpload = async () => {
    const blob = lastAudioBlobRef.current;
    if (!blob || !idToken) return;
    setVoiceError(null);
    setVoiceStatus('uploading');
    try {
      const uploaded = await uploadMediaFile(blob, 'audio', idToken, 'voice_note');
      setUploadedAudio(uploaded);
      lastAudioBlobRef.current = null;
      setVoiceStatus('ready');
    } catch (err) {
      setVoiceStatus('error');
      setVoiceError(err instanceof Error ? err.message : 'Audio upload to Cloudinary failed.');
    }
  };

  const handleTranscribeVoice = async () => {
    if (!uploadedAudio?.url || !idToken) return;
    setVoiceStatus('transcribing');
    setVoiceError(null);
    try {
      const resp = await fetch('/api/agent/transcribe-voice', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ audioUrl: uploadedAudio.url }),
      });
      const data = await readApiJson<{ transcript?: string; error?: string }>(resp);
      if (data.transcript) {
        setDescription((prev) =>
          prev.trim() ? `${prev.trim()}\n${data.transcript}` : data.transcript!
        );
      }
      setVoiceStatus('ready');
    } catch (err) {
      setVoiceStatus('error');
      setVoiceError(err instanceof Error ? err.message : 'Transcription failed.');
    }
  };

  const handlePreviewAnalysis = async () => {
    setErrorMsg(null);
    if (!position || !locationSource) {
      setErrorMsg('Please provide your real location via GPS permission or by clicking on the map.');
      return;
    }
    if (!imageFile && !uploadedImage) {
      setErrorMsg('Please upload a real drainage photograph before running AI analysis.');
      return;
    }
    if (description.trim().length < 5) {
      setErrorMsg('Please enter at least 5 characters describing the drainage issue.');
      return;
    }
    if (!idToken) {
      setErrorMsg('You must be signed in.');
      return;
    }

    setAnalyzing(true);
    try {
      const img = await ensureUploadedImage();
      const resp = await fetch('/api/agent/analyze-report', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          category,
          description: description.trim(),
          lat: position.lat,
          lng: position.lng,
          addressLabel: addressLabel.trim() || undefined,
          locationSource,
          imageUrl: img.url,
          persist: false,
        }),
      });
      const data = await readApiJson<{ analysis?: ReportAnalysis; error?: string }>(resp);
      if (!data.analysis) {
        throw new Error(data.error || 'AI Agent failed to analyze report.');
      }
      setPreviewAnalysis(data.analysis);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const resetForm = () => {
    setSubmittedId(null);
    setSavedReportId(null);
    setErrorMsg(null);
    setDescription('');
    setAddressLabel('');
    setImageFile(null);
    setImagePreviewUrl(null);
    setUploadedImage(null);
    setImageUploadError(null);
    setUploadedAudio(null);
    setVoiceStatus('idle');
    setVoiceError(null);
    setPreviewAnalysis(null);
    setPosition(null);
    setLocationSource(null);
    if (photoInputRef.current) {
      photoInputRef.current.value = '';
    }
  };

  const runReportSubmission = async () => {
    const action = resolveSubmitAction({
      inFlight: submitInFlightRef.current,
      savedReportId,
    });
    if (action === 'ignore_in_flight') return;

    setErrorMsg(null);

    if (!user || !profile || !idToken) {
      setErrorMsg('Please sign in before submitting a report.');
      return;
    }

    const img = await ensureUploadedImage().catch((err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Photo upload failed.');
      return null;
    });
    if (!img) return;

    const validation = validateDrainReportInput({
      category,
      description: description.trim(),
      lat: position?.lat,
      lng: position?.lng,
      addressLabel: addressLabel.trim() || undefined,
      locationSource,
      imageUrl: img.url,
      voiceNoteUrl: uploadedAudio?.url || undefined,
    });

    if (!validation.valid) {
      setErrorMsg(validation.errors[0]);
      return;
    }

    submitInFlightRef.current = true;
    setSubmitting(true);
    let activeReportId = savedReportId;
    try {
      if (action === 'create_new_report') {
        activeReportId = await createDrainReportRecord({
          reporterId: user.uid,
          reporterName: profile.displayName,
          category,
          description: description.trim(),
          lat: position!.lat,
          lng: position!.lng,
          hideExactLocationPublicly,
          addressLabel: addressLabel.trim() || undefined,
          locationSource: locationSource!,
          imageUrl: img.url,
          imagePublicId: img.publicId,
          imageResourceType: img.resourceType,
          voiceNoteUrl: uploadedAudio?.url,
          voiceNotePublicId: uploadedAudio?.publicId,
          voiceNoteResourceType: uploadedAudio?.resourceType,
        });
        setSavedReportId(activeReportId);
      } else if (activeReportId) {
        await updateReportDetailsByResident(
          activeReportId,
          description.trim(),
          addressLabel.trim() || undefined
        );
      }

      if (!activeReportId) {
        throw new Error('Failed to create or locate saved report ID.');
      }

      // Persist AI agent analysis via backend tool loop
      const resp = await fetch('/api/agent/analyze-report', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          reportId: activeReportId,
          category,
          description: description.trim(),
          lat: position!.lat,
          lng: position!.lng,
          addressLabel: addressLabel.trim() || undefined,
          locationSource: locationSource!,
          imageUrl: img.url,
          persist: true,
        }),
      });
      const data = await readApiJson<{ analysis?: ReportAnalysis; error?: string }>(resp);
      if (!data.analysis) {
        throw new Error(data.error || 'AI agent analysis did not return a structured result.');
      }

      setSavedReportId(null);
      setSubmittedId(activeReportId);
      onReportSubmitted(activeReportId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Submission failed.';
      if (activeReportId) {
        setErrorMsg(
          `Report ${activeReportId} is saved in Firestore (retrying will NOT create a duplicate), but AI agent analysis failed: ${msg}`
        );
      } else {
        setErrorMsg(msg);
      }
    } finally {
      submitInFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    await runReportSubmission();
  };

  if (submittedId && !errorMsg) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-2xl mx-auto text-center space-y-4">
        <CheckCircle2 className="w-10 h-10 text-emerald-700 mx-auto" />
        <h2 className="text-xl font-bold text-slate-900">Drainage Report Submitted</h2>
        <p className="text-sm text-slate-600">
          Your report has been persisted and analyzed by the NALVORIQ AI Agent.
        </p>
        <div className="inline-block px-4 py-2 bg-slate-100 border border-slate-200 rounded-lg font-mono text-sm text-slate-900">
          Report ID: {submittedId}
        </div>
        <div className="pt-2">
          <button
            type="button"
            onClick={resetForm}
            className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
          >
            Submit Another Report
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Report a Drainage Issue</h1>
        <p className="text-sm text-slate-600 mt-1">
          Provide an authentic photograph, coordinates, and description. Media is stored securely
          via Cloudinary and analyzed by our tool-using Gemini agent.
        </p>
      </div>

      {savedReportId && (
        <div
          role="status"
          className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold">
              Report saved to Firestore (<span className="font-mono">{savedReportId}</span>)
            </p>
            <span className="font-mono text-amber-800">Duplicate-safe retry active</span>
          </div>
          <p className="text-amber-900">
            Your photograph and report record are persisted. Retrying below runs AI analysis on{' '}
            <span className="font-mono">{savedReportId}</span> without creating a duplicate report.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void runReportSubmission()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {submitting ? 'Retrying AI Analysis...' : 'Retry AI Analysis'}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => onReportSubmitted(savedReportId)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              View Saved Report in My Reports
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={resetForm}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-slate-700 hover:bg-amber-100 rounded-lg"
            >
              Start New Report
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleSubmitReport} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Photo, Category, Description, Voice Note */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div>
            <label htmlFor="report-category" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Issue Category
            </label>
            <select
              id="report-category"
              disabled={Boolean(savedReportId)}
              value={category}
              onChange={(e) => setCategory(e.target.value as ReportCategory)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100"
            >
              {REPORT_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="report-photo" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Drainage Photograph (Required, JPEG/PNG/WebP up to 5 MB)
            </label>
            <div className="border border-dashed border-slate-300 rounded-lg p-4 bg-slate-50">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  ref={photoInputRef}
                  id="report-photo"
                  type="file"
                  disabled={Boolean(savedReportId)}
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleImageChange}
                  className="block flex-1 text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-700 file:text-white hover:file:bg-teal-800 disabled:opacity-50"
                />
                {imagePreviewUrl && !savedReportId && (
                  <button
                    type="button"
                    disabled={uploadingImage}
                    onClick={handleRemoveImage}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-md"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </button>
                )}
              </div>
              {uploadingImage && (
                <p className="mt-2 text-xs text-teal-800 inline-flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Uploading photograph to Cloudinary...
                </p>
              )}
              {imageUploadError && imageFile && !uploadedImage && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 p-2 rounded bg-red-50 border border-red-200 text-xs text-red-700">
                  <span>{imageUploadError}</span>
                  <button
                    type="button"
                    disabled={uploadingImage}
                    onClick={() => void ensureUploadedImage().catch(() => {})}
                    className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-red-800 bg-white border border-red-300 rounded hover:bg-red-100"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry Upload
                  </button>
                </div>
              )}
              {imagePreviewUrl ? (
                <img
                  src={imagePreviewUrl}
                  alt="Selected drain preview"
                  className="mt-3 w-full h-48 object-cover rounded-lg border border-slate-200"
                />
              ) : (
                <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
                  <Camera className="w-4 h-4" />
                  <span>Upload a clear photo showing the drain, gutter, or standing water.</span>
                </div>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="report-description" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Written Description (Required)
            </label>
            <textarea
              id="report-description"
              required
              rows={4}
              minLength={5}
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe what you see: water depth, debris, duration, whether vehicles or pedestrians are blocked..."
              className="w-full p-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          {/* Voice Note Support with Explicit State Machine */}
          <div className="pt-2 border-t border-slate-100 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">
                Optional Voice Note
              </span>
              {voiceStatus === 'recording' && (
                <span className="text-xs font-mono font-semibold text-red-700 tabular-nums">
                  Recording {formatElapsed(recordingSeconds)}
                </span>
              )}
              {voiceStatus === 'uploading' && (
                <span className="text-xs text-teal-800 inline-flex items-center gap-1">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Uploading audio...
                </span>
              )}
              {voiceStatus === 'transcribing' && (
                <span className="text-xs text-teal-800 inline-flex items-center gap-1">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Transcribing with Gemini...
                </span>
              )}
              {voiceStatus === 'ready' && (
                <span className="text-xs text-emerald-700 font-medium">Audio ready</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {voiceStatus !== 'recording' ? (
                <button
                  type="button"
                  disabled={voiceStatus === 'uploading' || voiceStatus === 'transcribing'}
                  onClick={startRecording}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors disabled:opacity-50"
                >
                  <Mic className="w-3.5 h-3.5" />
                  Record Voice Note
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors"
                >
                  <Square className="w-3.5 h-3.5" />
                  Stop Recording ({formatElapsed(recordingSeconds)})
                </button>
              )}

              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer transition-colors">
                <Upload className="w-3.5 h-3.5" />
                <span>Upload Audio</span>
                <input
                  type="file"
                  accept="audio/webm,audio/ogg,audio/mp4,audio/mpeg,audio/wav"
                  onChange={handleAudioUpload}
                  className="sr-only"
                />
              </label>

              {uploadedAudio?.url && (
                <button
                  type="button"
                  disabled={voiceStatus === 'transcribing' || voiceStatus === 'uploading'}
                  onClick={handleTranscribeVoice}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg disabled:opacity-50"
                >
                  {voiceStatus === 'transcribing' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Cpu className="w-3.5 h-3.5" />
                  )}
                  Transcribe into Description
                </button>
              )}
            </div>

            {voiceError && (
              <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2 flex flex-wrap items-center justify-between gap-2">
                <span>{voiceError}</span>
                {lastAudioBlobRef.current && (
                  <button
                    type="button"
                    onClick={() => void handleRetryAudioUpload()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-red-800 bg-white border border-red-300 rounded hover:bg-red-100"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry Audio Upload
                  </button>
                )}
              </div>
            )}

            {uploadedAudio?.url && (
              <audio controls src={uploadedAudio.url} className="w-full h-9" />
            )}
          </div>
        </div>

        {/* Right Column: Location Picker + Pre-submission AI Agent */}
        <div className="lg:col-span-6 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Exact Location (Required)</h2>
                <p className="text-xs text-slate-500">
                  Share GPS coordinates or click directly on the map. We never invent a location.
                </p>
              </div>
              <button
                type="button"
                disabled={locLoading}
                onClick={handleRequestGps}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors"
              >
                {locLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Crosshair className="w-3.5 h-3.5" />
                )}
                Use Current Location
              </button>
            </div>

            {locError && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                {locError}
              </p>
            )}

            <LeafletMap
              mode="picker"
              selectedPosition={position}
              onSelectPosition={(lat, lng) => {
                setPosition({ lat, lng });
                setLocationSource('map_pin');
                setLocError(null);
              }}
              heightClass="h-[260px]"
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 font-mono tabular-nums">
                {position ? (
                  <span>
                    {position.lat.toFixed(6)}, {position.lng.toFixed(6)} (
                    {locationSource === 'gps' ? 'GPS' : 'Map pin'})
                  </span>
                ) : (
                  <span className="text-slate-500">No coordinates selected yet</span>
                )}
              </div>
              <input
                type="text"
                value={addressLabel}
                onChange={(e) => setAddressLabel(e.target.value)}
                maxLength={250}
                placeholder="Street name or landmark (optional)"
                aria-label="Street name or landmark"
                className="px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <label className="flex items-start gap-2 text-xs text-slate-700 pt-1">
              <input
                type="checkbox"
                checked={hideExactLocationPublicly}
                onChange={(e) => setHideExactLocationPublicly(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <span>
                <span className="font-semibold text-slate-900 inline-flex items-center gap-1">
                  <Shield className="w-3.5 h-3.5 text-teal-700" />
                  Approximate public map pin (~150m privacy offset)
                </span>
                <span className="block text-slate-500 mt-0.5">
                  Exact coordinates remain visible only to you, administrators, and assigned cleanup teams.
                </span>
              </span>
            </label>

            <div className="pt-2 flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={analyzing || submitting || uploadingImage}
                onClick={handlePreviewAnalysis}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors disabled:opacity-50"
              >
                {analyzing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Cpu className="w-4 h-4 text-teal-700" />
                )}
                {analyzing ? 'Running AI Agent...' : 'Preview AI Analysis'}
              </button>

              <button
                type="submit"
                disabled={submitting || analyzing || uploadingImage}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                {submitting
                  ? savedReportId
                    ? 'Retrying AI Analysis...'
                    : 'Submitting & Analyzing...'
                  : savedReportId
                  ? 'Retry AI Analysis'
                  : 'Submit Report'}
              </button>
            </div>
          </div>

          {/* Pre-submission AI Agent Analysis Result */}
          {previewAnalysis && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  AI Agent Pre-Submission Assessment
                </h3>
                <PriorityText priority={previewAnalysis.recommendedPriority} />
              </div>
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                {previewAnalysis.estimateDisclaimer}
              </p>

              <div className="space-y-2 text-xs">
                <div>
                  <span className="font-semibold text-slate-900">Observed in Image:</span>
                  <ul className="list-disc pl-4 text-slate-700 mt-0.5">
                    {previewAnalysis.observedFromImage.map((x, i) => (
                      <li key={i}>{x}</li>
                    ))}
                  </ul>
                </div>

                {previewAnalysis.unknownOrMissing.length > 0 && (
                  <div>
                    <span className="font-semibold text-slate-900">Unknown / Missing:</span>
                    <ul className="list-disc pl-4 text-slate-700 mt-0.5">
                      {previewAnalysis.unknownOrMissing.map((x, i) => (
                        <li key={i}>{x}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {previewAnalysis.clarificationQuestions.length > 0 && (
                  <div>
                    <span className="font-semibold text-slate-900">
                      Suggested Clarifications:
                    </span>
                    <ul className="list-disc pl-4 text-slate-700 mt-0.5">
                      {previewAnalysis.clarificationQuestions.map((x, i) => (
                        <li key={i}>{x}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {previewAnalysis.duplicateCandidates.length > 0 && (
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                    <span className="font-semibold text-slate-900">
                      Possible Nearby Reports ({previewAnalysis.duplicateCandidates.length}):
                    </span>
                    <ul className="list-disc pl-4 text-slate-700 mt-1">
                      {previewAnalysis.duplicateCandidates.map((dup) => (
                        <li key={dup.reportId}>
                          <span className="font-mono">{dup.reportId}</span> · {dup.distanceMeters}m
                          away · {dup.category} ({Math.round(dup.similarityScore * 100)}% match)
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <p className="text-slate-500 font-mono">
                  Tools executed: {previewAnalysis.toolCallsExecuted.map((t) => t.toolName).join(' -> ')}
                </p>
              </div>
            </div>
          )}
        </div>
      </form>
    </div>
  );
}

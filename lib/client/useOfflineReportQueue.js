'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { createReport } from './api';
import {
  enqueueOfflineReport,
  flushOfflineReports,
  listOfflineReports,
  registerOfflineFlushHandler,
  scheduleOfflineFlush,
} from './offlineQueue';

/**
 * Convert a data URL back into a Blob. Needed because IndexedDB stores the
 * base64 string from the camera preview, but Supabase storage upload wants
 * a binary body.
 */
function dataUrlToBlob(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
  const [meta, b64] = dataUrl.split(',');
  const mime = meta.match(/data:([^;]+)/)?.[1] || 'image/jpeg';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/**
 * Submit a single queued entry: upload image, then create the report. This
 * is the only place that knows how to rehydrate an offline draft — keep all
 * retry semantics here so the queue module stays transport-agnostic.
 *
 * `wrapped` is the object we stored via `enqueueOfflineReport`, shaped as
 * `{ payload, image_data_url, image_name }`.
 */
async function submitQueuedEntry(wrapped, { idempotencyKey } = {}) {
  const { payload, image_data_url, image_name } = wrapped || {};

  let imageUrl = payload?.image_url ?? null;
  if (image_data_url) {
    const blob = dataUrlToBlob(image_data_url);
    if (blob) {
      const safeName = (image_name || 'offline.jpg').replace(/[^a-z0-9_.-]/gi, '_');
      const fileName = `offline-${Date.now()}-${safeName}`;
      const { error: uploadError } = await supabase.storage
        .from('reports-images')
        .upload(fileName, blob, { contentType: blob.type });
      if (uploadError) throw new Error(`image upload: ${uploadError.message}`);
      const { data: urlData } = supabase.storage.from('reports-images').getPublicUrl(fileName);
      imageUrl = urlData.publicUrl;
    }
  }

  return createReport({ ...payload, image_url: imageUrl }, { idempotencyKey });
}

export function useOfflineReportQueue() {
  const [pendingCount, setPendingCount] = useState(0);
  const [isOnline, setIsOnline] = useState(
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const [flushing, setFlushing] = useState(false);
  const flushInFlightRef = useRef(false);

  const refreshCount = useCallback(async () => {
    try {
      const entries = await listOfflineReports();
      setPendingCount(entries.length);
    } catch {
      // IndexedDB unavailable → assume zero
      setPendingCount(0);
    }
  }, []);

  const flush = useCallback(async () => {
    if (flushInFlightRef.current) return { sent: 0, failed: 0, remaining: pendingCount };
    flushInFlightRef.current = true;
    setFlushing(true);
    try {
      const result = await flushOfflineReports({ submit: submitQueuedEntry });
      await refreshCount();
      return result;
    } finally {
      flushInFlightRef.current = false;
      setFlushing(false);
    }
  }, [pendingCount, refreshCount]);

  // Enqueue a new report draft for later sync.
  const enqueue = useCallback(
    async ({ payload, photoDataUrl, photoName }) => {
      const wrapped = {
        payload,
        image_data_url: photoDataUrl || null,
        image_name: photoName || null,
      };
      await enqueueOfflineReport(wrapped);
      await refreshCount();
      scheduleOfflineFlush().catch(() => {});
    },
    [refreshCount],
  );

  // Wire up browser events
  useEffect(() => {
    refreshCount();
    if (typeof window === 'undefined') return;

    const handleOnline = () => {
      setIsOnline(true);
      flush().catch((err) => console.warn('[offline-queue] online flush failed:', err?.message));
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const unregister = registerOfflineFlushHandler(() => {
      flush().catch(() => {});
    });

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      unregister();
    };
  }, [flush, refreshCount]);

  return { pendingCount, isOnline, flushing, enqueue, flush };
}

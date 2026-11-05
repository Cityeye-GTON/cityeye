'use client';

import { useEffect, useState } from 'react';
import { Camera, X } from 'lucide-react';
import { useI18n } from '../../lib/i18n/useI18n';

/**
 * Take a photo. Shows what was captured, because on a phone it's the only way
 * to notice a blurred or wrong shot before sending it.
 */
export function PhotoPicker({ file, onChange, label }) {
  const [previewUrl, setPreviewUrl] = useState(null);
  const { t } = useI18n();

  useEffect(() => {
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    // Depends on the object URL created just above.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  if (file && previewUrl) {
    return (
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={previewUrl}
          alt={t('photo.selected')}
          className="h-32 w-full rounded-lg sm:h-40 border border-city-border object-cover"
        />
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-label={t('photo.remove')}
          className="absolute right-1.5 top-1.5 flex h-11 w-11 items-center justify-center rounded-full bg-white/95 text-city-text shadow-matte"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <label className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-city-border-hover px-3 py-2 text-[14px] font-medium text-city-text">
      <Camera size={20} aria-hidden="true" />
      {label}
      <input
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(event) => onChange(event.target.files?.[0] ?? null)}
      />
    </label>
  );
}

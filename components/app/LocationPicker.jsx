'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, MapPin } from 'lucide-react';
import { WHOLE_TERRITORY, choosePlace, useCurrentPlace } from '../../lib/client/territory';

const OPTION_CLASS =
  'flex min-h-10 w-full items-center gap-2 rounded-[10px] px-3 text-left text-[14px]';

/**
 * Where the resident looks: one button showing the territory and the place
 * («область Абай · Семей»); it opens a list of territories, each with its
 * towns and district seats, and «Вся область» where there is more than one.
 */
export function LocationPicker() {
  const { territory, place, territories, whole } = useCurrentPlace();
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => {
      if (!boxRef.current?.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // On a phone the button is narrow: the place itself, without the region.
  const region = territory && place && territory.places.length > 1 ? territory.region : null;
  const label = territory ? (place?.name ?? territory.region) : 'Выберите место';

  return (
    <div ref={boxRef} className="relative min-w-0">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex h-10 w-full min-w-0 max-w-[240px] sm:w-auto items-center gap-1.5 rounded-[10px] border border-city-border bg-white px-2.5 text-[13px] sm:gap-2 sm:text-[14px] sm:px-3 font-medium text-city-text hover:border-gov-600 sm:max-w-[320px]"
      >
        <MapPin size={16} aria-hidden="true" className="shrink-0 text-gov-600" />
        <span className="min-w-0 truncate">
          {region && <span className="hidden sm:inline">{region} · </span>}
          {label}
        </span>
        {/* On a phone the arrow gives its room to the place name. */}
        <ChevronDown
          size={16}
          aria-hidden="true"
          className={`hidden shrink-0 text-city-muted transition-transform sm:block ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Место"
          className="absolute left-0 top-12 z-50 max-h-[70vh] w-[300px] overflow-y-auto rounded-[16px] border border-city-border bg-white p-2 shadow-[0_12px_32px_rgba(15,23,42,0.14)]"
        >
          {territories.map((item) => (
            <div key={item.slug} className="py-1">
              <div className="px-3 pb-1 pt-1.5 text-[12px] font-semibold uppercase tracking-wide text-city-subtle">
                {item.region}
              </div>
              {item.places.length > 1 && (
                <PlaceOption
                  name="Вся область"
                  selected={item.slug === territory?.slug && whole}
                  onChoose={() => {
                    choosePlace(item.slug, WHOLE_TERRITORY);
                    setOpen(false);
                  }}
                />
              )}
              {item.places.map((option) => (
                <PlaceOption
                  key={option.id}
                  name={option.name}
                  selected={item.slug === territory?.slug && option.id === place?.id}
                  onChoose={() => {
                    choosePlace(item.slug, option.id);
                    setOpen(false);
                  }}
                />
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PlaceOption({ name, selected, onChoose }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onChoose}
      className={`${OPTION_CLASS} ${
        selected ? 'bg-gov-50 font-semibold text-gov-700' : 'text-city-text hover:bg-city-surface2'
      }`}
    >
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {selected && <Check size={16} aria-hidden="true" className="shrink-0" />}
    </button>
  );
}

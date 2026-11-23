'use client';

import dynamic from 'next/dynamic';
import { PublicHeader } from '../voice/public/VoicePublicSite';

const VoicePublicSite = dynamic(() => import('../voice/public/VoicePublicSite'), {
  ssr: false,
  loading: () => <div className="min-h-dvh animate-pulse bg-city-surface2" />,
});

const WasteWorkspace = dynamic(() => import('../waste/WasteWorkspace'), {
  ssr: false,
  loading: () => <div className="flex-1 animate-pulse bg-city-surface2" />,
});

const WASTE_NAV = [{ id: 'map', key: 'navMap' }];

/**
 * What a resident sees, whatever the territory: «Голос района» brings its map,
 * feed and appeal form; the waste sites bring their map, where a resident
 * marks a site full or clean with a photo.
 */
export default function PublicSite({ direction, directions, screenId }) {
  if (direction.module === 'district_voice') {
    return <VoicePublicSite direction={direction} directions={directions} screenId={screenId} />;
  }
  return (
    <div className="glass-scope flex h-dvh flex-col">
      <PublicHeader
        direction={direction}
        directions={directions}
        screenId="map"
        floating={false}
        nav={WASTE_NAV}
      />
      <div className="relative flex min-h-0 flex-1 flex-col">
        <WasteWorkspace direction={direction} screenId="map" roleId="resident" navKey={0} />
      </div>
    </div>
  );
}

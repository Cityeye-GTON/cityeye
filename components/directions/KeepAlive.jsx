'use client';

import { useState } from 'react';

/**
 * Builds a screen the first time it's opened, then only hides it. Coming back
 * is instant: the map isn't recreated and a half-filled form isn't lost.
 */
export function KeepAlive({ active, children }) {
  const [opened, setOpened] = useState(active);
  if (active && !opened) setOpened(true);
  if (!opened) return null;

  return <div className={active ? 'contents' : 'hidden'}>{children}</div>;
}

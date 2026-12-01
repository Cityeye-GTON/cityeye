'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const DirectionNavContext = createContext(null);

function screenFromPath() {
  return window.location.pathname.split('/')[3] || undefined;
}

/** Whether a click should open a new tab or window instead of switching screens here. */
function wantsNewWindow(event) {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
}

/**
 * Switching screens without asking the server for a page. The address still
 * changes, so a link, a reload and the back button all keep working.
 */
export function useDirectionScreenState(slug, initialScreenId) {
  const [nav, setNav] = useState({ screenId: initialScreenId, key: 0 });

  useEffect(() => {
    const onPopState = () =>
      setNav((current) => ({ screenId: screenFromPath(), key: current.key + 1 }));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const goTo = useCallback(
    (screenId, { search = '', replace = false } = {}) => {
      const url = `/d/${slug}/${screenId}${search}`;
      if (replace) window.history.replaceState(window.history.state, '', url);
      else window.history.pushState(window.history.state, '', url);
      setNav((current) => ({ screenId, key: current.key + 1 }));
      window.scrollTo(0, 0);
    },
    [slug],
  );

  const onLinkClick = useCallback(
    (event, screenId, options) => {
      if (wantsNewWindow(event)) return;
      event.preventDefault();
      goTo(screenId, options);
    },
    [goTo],
  );

  const value = useMemo(() => ({ goTo, onLinkClick, slug }), [goTo, onLinkClick, slug]);
  return { ...nav, value };
}

export function DirectionNavProvider({ value, children }) {
  return <DirectionNavContext.Provider value={value}>{children}</DirectionNavContext.Provider>;
}

export function useDirectionNav() {
  return useContext(DirectionNavContext);
}

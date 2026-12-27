import React, { useLayoutEffect, useRef } from 'react';

const WINDOW_MARGIN = 8;

/** A menu that opens beside its button and moves just enough to stay completely inside the window. */
export const MenuPanel: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({ className = '', ...props }) => {
  const ref = useRef<HTMLDivElement>(null);

  const keepInWindow = () => {
    const panel = ref.current;
    if (!panel) return;
    panel.style.translate = 'none';
    const rect = panel.getBoundingClientRect();
    const shift = (start: number, end: number, limit: number) =>
      Math.max(WINDOW_MARGIN - start, Math.min(0, limit - WINDOW_MARGIN - end));
    const x = Math.min(0, shift(rect.left, rect.right, window.innerWidth));
    const y = rect.top < WINDOW_MARGIN || rect.bottom > window.innerHeight - WINDOW_MARGIN ? shift(rect.top, rect.bottom, window.innerHeight) : 0;
    if (x || y) panel.style.translate = `${Math.round(x)}px ${Math.round(y)}px`;
  };

  // Also after every render, because the toolbar under the menu can scroll.
  useLayoutEffect(keepInWindow);

  useLayoutEffect(() => {
    const observer = new ResizeObserver(keepInWindow);
    observer.observe(ref.current!);
    window.addEventListener('resize', keepInWindow);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', keepInWindow);
    };
  }, []);

  return <div ref={ref} className={`menu-panel thin-scrollbar absolute left-full z-50 ml-2 max-h-[calc(100vh-1rem)] overflow-y-auto ${className}`} {...props} />;
};

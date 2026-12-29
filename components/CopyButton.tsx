import React, { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';

const CONFIRMATION_TIME = 1200; // ms

interface CopyButtonProps {
  getText: () => string;
  title: string;
  className?: string;
}

/** Copies a text and shows a check mark for a moment. */
export const CopyButton: React.FC<CopyButtonProps> = ({ getText, title, className = '' }) => {
  const [copies, setCopies] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (copies === 0) return;
    setCopied(true);
    const timer = window.setTimeout(() => setCopied(false), CONFIRMATION_TIME);
    return () => window.clearTimeout(timer);
  }, [copies]);

  const copy = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.currentTarget.blur(); // give the keyboard back to the app's shortcuts
    await navigator.clipboard.writeText(getText());
    setCopies(count => count + 1);
  };

  return (
    <button type="button" onClick={copy} title={title} aria-label={title} className={`shrink-0 rounded p-1 ${className}`}>
      {copied ? <Check size={14} /> : <Copy size={14} />}
    </button>
  );
};

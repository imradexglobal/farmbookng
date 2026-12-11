import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, HelpCircle, X } from 'lucide-react';

interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
}

interface PromptOptions {
  title: string;
  message?: string;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

interface DialogContextValue {
  confirm: (options: ConfirmOptions | string) => Promise<boolean>;
  prompt: (options: PromptOptions | string, defaultValue?: string) => Promise<string | null>;
}

const DialogContext = createContext<DialogContextValue | null>(null);

type ActiveDialog =
  | { kind: 'confirm'; options: ConfirmOptions; resolve: (value: boolean) => void }
  | { kind: 'prompt'; options: PromptOptions; resolve: (value: string | null) => void };

export function DialogProvider({ children }: { children: React.ReactNode }) {
  const [active, setActive] = useState<ActiveDialog | null>(null);
  const [promptValue, setPromptValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const confirm = useCallback((input: ConfirmOptions | string): Promise<boolean> => {
    const options: ConfirmOptions = typeof input === 'string'
      ? { title: 'Confirm Action', message: input, confirmLabel: 'Confirm', cancelLabel: 'Cancel', tone: 'default' }
      : input;
    return new Promise<boolean>((resolve) => {
      setActive({ kind: 'confirm', options, resolve });
    });
  }, []);

  const prompt = useCallback((input: PromptOptions | string, defaultValue = ''): Promise<string | null> => {
    const options: PromptOptions = typeof input === 'string'
      ? { title: input, defaultValue, confirmLabel: 'Save', cancelLabel: 'Cancel' }
      : input;
    setPromptValue(options.defaultValue ?? '');
    return new Promise<string | null>((resolve) => {
      setActive({ kind: 'prompt', options, resolve });
    });
  }, []);

  const closeCancel = useCallback(() => {
    setActive((curr) => {
      if (!curr) return null;
      if (curr.kind === 'confirm') curr.resolve(false);
      else curr.resolve(null);
      return null;
    });
  }, []);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    if (active.kind === 'prompt') {
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, closeCancel]);

  return (
    <DialogContext.Provider value={{ confirm, prompt }}>
      {children}
      {active && (
        <div
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeCancel();
          }}
          className="fixed inset-0 z-[140] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="erp-dialog-title"
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700/80 dark:bg-[#131C26]"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div
                  className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                    active.kind === 'confirm' && active.options.tone === 'danger'
                      ? 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400'
                      : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400'
                  }`}
                >
                  {active.kind === 'confirm' && active.options.tone === 'danger' ? (
                    <AlertTriangle className="h-5 w-5" />
                  ) : (
                    <HelpCircle className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <h2 id="erp-dialog-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
                    {active.options.title}
                  </h2>
                  {active.options.message && (
                    <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                      {active.options.message}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={closeCancel}
                aria-label="Close dialog"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {active.kind === 'prompt' && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const val = promptValue;
                  setActive((curr) => {
                    if (curr?.kind === 'prompt') curr.resolve(val);
                    return null;
                  });
                }}
                className="mt-4 space-y-4"
              >
                <input
                  ref={inputRef}
                  type="text"
                  value={promptValue}
                  onChange={(event) => setPromptValue(event.target.value)}
                  placeholder={active.options.placeholder}
                  className="erp-input"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={closeCancel} className="erp-btn-secondary">
                    {active.options.cancelLabel || 'Cancel'}
                  </button>
                  <button type="submit" className="erp-btn-primary">
                    {active.options.confirmLabel || 'Save'}
                  </button>
                </div>
              </form>
            )}

            {active.kind === 'confirm' && (
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" onClick={closeCancel} className="erp-btn-secondary">
                  {active.options.cancelLabel || 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActive((curr) => {
                      if (curr?.kind === 'confirm') curr.resolve(true);
                      return null;
                    });
                  }}
                  className={
                    active.options.tone === 'danger'
                      ? 'inline-flex items-center justify-center rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700'
                      : 'erp-btn-primary'
                  }
                >
                  {active.options.confirmLabel || 'Confirm'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </DialogContext.Provider>
  );
}

export function useDialog() {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error('useDialog must be used inside DialogProvider');
  return ctx;
}

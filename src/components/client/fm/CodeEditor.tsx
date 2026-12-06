'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';

/**
 * Code editor for the File Manager (CodeMirror 6, loaded only when a file is opened).
 * Syntax colours for PHP, HTML, CSS, JavaScript, JSON, XML, Markdown and SQL; line numbers, search (Ctrl+F),
 * bracket matching, auto-indent, undo/redo. Ctrl+S calls onSave.
 */

export interface CodeEditorHandle {
  getValue: () => string;
}

interface Props {
  fileName: string;
  initial: string;
  dark: boolean;
  wrap: boolean;
  onChange: (value: string) => void;
  onSave: () => void;
  handleRef: React.MutableRefObject<CodeEditorHandle | null>;
}

function extOf(name: string) {
  const n = name.toLowerCase();
  if (n === '.htaccess') return 'htaccess';
  const i = n.lastIndexOf('.');
  return i >= 0 ? n.slice(i + 1) : '';
}

async function languageFor(name: string) {
  const ext = extOf(name);
  if (['php', 'phtml', 'inc', 'tpl'].includes(ext)) return (await import('@codemirror/lang-php')).php();
  if (['html', 'htm', 'twig'].includes(ext)) return (await import('@codemirror/lang-html')).html();
  if (['css', 'scss', 'less'].includes(ext)) return (await import('@codemirror/lang-css')).css();
  if (['js', 'mjs', 'cjs', 'jsx'].includes(ext)) return (await import('@codemirror/lang-javascript')).javascript({ jsx: ext === 'jsx' });
  if (['ts', 'tsx'].includes(ext)) return (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: ext === 'tsx' });
  if (['json', 'map', 'webmanifest'].includes(ext)) return (await import('@codemirror/lang-json')).json();
  if (['xml', 'svg', 'rss'].includes(ext)) return (await import('@codemirror/lang-xml')).xml();
  if (['md', 'markdown'].includes(ext)) return (await import('@codemirror/lang-markdown')).markdown();
  if (ext === 'sql') return (await import('@codemirror/lang-sql')).sql();
  return null;
}

export default function CodeEditor({ fileName, initial, dark, wrap, onChange, onSave, handleRef }: Props) {
  const host = useRef<HTMLDivElement | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const fallbackValue = useRef(initial);
  const saveRef = useRef(onSave);
  const changeRef = useRef(onChange);
  saveRef.current = onSave;
  changeRef.current = onChange;

  useEffect(() => {
    let view: import('@codemirror/view').EditorView | null = null;
    let cancelled = false;
    void (async () => {
      try {
        const [{ basicSetup }, { EditorView, keymap }, { EditorState }, { indentWithTab }, theme, lang] = await Promise.all([
          import('codemirror'),
          import('@codemirror/view'),
          import('@codemirror/state'),
          import('@codemirror/commands'),
          dark ? import('@codemirror/theme-one-dark').then((m) => m.oneDark) : Promise.resolve(null),
          languageFor(fileName),
        ]);
        if (cancelled || !host.current) return;
        const extensions = [
          keymap.of([
            {
              key: 'Mod-s',
              preventDefault: true,
              run: () => {
                saveRef.current();
                return true;
              },
            },
            indentWithTab,
          ]),
          basicSetup,
          EditorView.updateListener.of((u) => {
            if (u.docChanged) changeRef.current(u.state.doc.toString());
          }),
          EditorView.theme({
            '&': { height: '100%', fontSize: '13px' },
            '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', lineHeight: '1.6' },
          }),
        ];
        if (theme) extensions.push(theme);
        if (lang) extensions.push(lang);
        if (wrap) extensions.push(EditorView.lineWrapping);
        view = new EditorView({ state: EditorState.create({ doc: initial, extensions }), parent: host.current });
        handleRef.current = { getValue: () => view?.state.doc.toString() ?? initial };
        setReady(true);
        view.focus();
      } catch {
        if (!cancelled) {
          setFailed(true);
          handleRef.current = { getValue: () => fallbackValue.current };
        }
      }
    })();
    return () => {
      cancelled = true;
      view?.destroy();
    };
    // The editor is re-created only when the file, theme or wrap mode changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileName, dark, wrap]);

  if (failed) {
    // Plain text fallback if the editor could not be loaded (old browser, network error).
    return (
      <textarea
        defaultValue={initial}
        onChange={(e) => {
          fallbackValue.current = e.target.value;
          changeRef.current(e.target.value);
        }}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            saveRef.current();
          }
        }}
        spellCheck={false}
        aria-label="File content"
        className="w-full h-full p-4 font-mono text-xs leading-relaxed bg-slate-50 dark:bg-slate-950 outline-none resize-none"
      />
    );
  }

  return (
    <div className="relative w-full h-full">
      {!ready && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-500 gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading editor…
        </div>
      )}
      <div ref={host} className="w-full h-full overflow-hidden" />
    </div>
  );
}

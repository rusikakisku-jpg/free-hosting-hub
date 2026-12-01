'use client';

import React from 'react';
import { Editor } from '@tinymce/tinymce-react';
import { useTheme } from '@/components/ThemeProvider';

interface TinyMceEditorProps {
  value: string;
  onChange: (html: string) => void;
  height?: number;
}

export function TinyMceEditor({ value, onChange, height = 380 }: TinyMceEditorProps) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  return (
    <div className="rounded-2xl overflow-hidden border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
      <Editor
        key={isDark ? 'tinymce-dark' : 'tinymce-light'}
        tinymceScriptSrc="/tinymce/tinymce.min.js"
        licenseKey="gpl"
        value={value}
        onEditorChange={(content) => onChange(content)}
        init={{
          height,
          menubar: true,
          skin: isDark ? 'oxide-dark' : 'oxide',
          content_css: isDark ? 'dark' : 'default',
          branding: false,
          promotion: false,
          plugins: [
            'advlist',
            'autolink',
            'lists',
            'link',
            'image',
            'charmap',
            'preview',
            'anchor',
            'searchreplace',
            'visualblocks',
            'code',
            'fullscreen',
            'insertdatetime',
            'media',
            'table',
            'help',
            'wordcount',
          ],
          toolbar:
            'undo redo | blocks | bold italic underline forecolor | alignleft aligncenter alignright alignjustify | bullist numlist outdent indent | link image table code | removeformat fullscreen',
          content_style:
            'body { font-family: "Plus Jakarta Sans", Inter, system-ui, sans-serif; font-size: 14px; line-height: 1.65; padding: 12px; } h1,h2,h3 { font-weight: 700; } pre,code { font-family: "JetBrains Mono", monospace; }',
        }}
      />
    </div>
  );
}

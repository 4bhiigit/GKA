import type { Metadata } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import './globals.css';

export const metadata: Metadata = {
  title: 'GitHub Knowledge Assistant — Grounded Codebase Q&A',
  description: 'Index any GitHub repository and trace answers directly to exact source lines.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`dark ${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="bg-canvas text-ink-primary font-sans min-h-screen antialiased selection:bg-raised selection:text-ink-primary">
        {children}
      </body>
    </html>
  );
}

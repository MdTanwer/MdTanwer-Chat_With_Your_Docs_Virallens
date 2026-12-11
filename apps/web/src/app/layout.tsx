import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Chat With Your Documents',
  description: 'Multi-tenant, verifiable RAG document assistant',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}

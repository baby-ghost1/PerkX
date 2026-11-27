import type { Metadata, Viewport } from 'next';
import { GeistSans as Geist, GeistMono as Geist_Mono } from 'geist/font';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL('https://perkx.in'),
  title: {
    default: 'PerkX — Coupon Exchange Marketplace',
    template: '%s | PerkX',
  },
  description: 'India-first peer-to-peer coupon exchange marketplace. Sell unused coupons, buy verified discounts.',
  keywords: ['coupons', 'discounts', 'marketplace', 'india', 'savings', 'offers'],
  authors: [{ name: 'PerkX Team' }],
  creator: 'PerkX',
  publisher: 'PerkX',
  robots: 'index, follow',
  openGraph: {
    type: 'website',
    locale: 'en_IN',
    url: 'https://perkx.in',
    siteName: 'PerkX',
    title: 'PerkX — Coupon Exchange Marketplace',
    description: 'India-first peer-to-peer coupon exchange marketplace. Sell unused coupons, buy verified discounts.',
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'PerkX Marketplace',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'PerkX — Coupon Exchange Marketplace',
    description: 'India-first peer-to-peer coupon exchange marketplace.',
    images: ['/og-image.png'],
  },
  icons: {
    icon: '/favicon.ico',
    shortcut: '/favicon-16x16.png',
    apple: '/apple-touch-icon.png',
  },
  manifest: '/manifest.json',
};

export const viewport: Viewport = {
  themeColor: '#4f46e5',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en-IN" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      </head>
      <body className={`${Geist.className} ${Geist_Mono.className} min-h-screen bg-background font-sans antialiased`}>
        {children}
      </body>
    </html>
  );
}
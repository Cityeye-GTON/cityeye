import Script from 'next/script';
import './globals.css';
import { CityEyeProvider } from '../components/app/CityEyeProvider';
import { ServiceWorkerRegistrar } from '../components/app/ServiceWorkerRegistrar';

export const metadata = {
  title: 'CityEye · Городской мониторинг',
  description: 'CityEye — инфраструктурный execution layer для современного города.',
  manifest: '/manifest.json',
  icons: { icon: '/icon-192.png', apple: '/icon-192.png' },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'CityEye',
  },
};

export const viewport = {
  themeColor: '#0b4ea2',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
};

export default function RootLayout({ children }) {
  return (
    <html lang="ru">
      <head>
        <meta name="color-scheme" content="light" />
        <link rel="manifest" href="/manifest.json" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
        <Script
          src="https://api-maps.yandex.ru/2.1/?apikey=2532047c-bcbe-42f2-9f54-e6a086239004&lang=ru_RU"
          strategy="beforeInteractive"
        />
        <Script
          src="https://yastatic.net/s3/mapsapi-jslibs/heatmap/0.0.1/heatmap.min.js"
          strategy="beforeInteractive"
        />
      </head>
      <body>
        <CityEyeProvider>{children}</CityEyeProvider>
        <ServiceWorkerRegistrar />
      </body>
    </html>
  );
}

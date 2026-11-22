/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './app/**/*.{js,jsx,ts,tsx}',
    './components/**/*.{js,jsx,ts,tsx}',
    './lib/**/*.{js,jsx,ts,tsx}',
    './frontend/src/**/*.{js,jsx,ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        // Plain, flat government style: white pages, light grey boxes, near-black text.
        city: {
          bg: '#ffffff',
          surface: '#ffffff',
          surface2: '#f9fafb',
          border: '#e5e7eb',
          'border-hover': '#d1d5db',
          text: '#111827',
          muted: '#4b5563',
          subtle: '#6b7280',
          link: '#0b4ea2',
          info: '#eaf2ff',
          'info-border': '#b9d3f2',
          footer: '#18181b',
        },
        gov: {
          50: '#eef4fc',
          100: '#dce9f9',
          200: '#b9d3f2',
          300: '#8ab4e8',
          400: '#548fd8',
          500: '#256ec4',
          600: '#0b4ea2',
          700: '#0a4188',
          800: '#0a356d',
          900: '#0b2d57',
          gold: '#e8b10e',
        },
        severity: {
          critical: '#dc2626',
          high: '#d97706',
          medium: '#2563eb',
          low: '#64748b',
          resolved: '#16a34a',
        },
      },
      // Modest corners, as on government services: controls 6px, boxes 8px.
      // Native corners: controls 6px, cards 8px.
      borderRadius: {
        lg: '6px',
        xl: '8px',
        '2xl': '10px',
        '3xl': '12px',
        card: '8px',
      },
      // Flat: boxes are told apart by borders and grey fills, not shadows.
      // Only things that float above the page (menus, dialogs) keep one.
      boxShadow: {
        sm: 'none',
        DEFAULT: 'none',
        md: 'none',
        matte: 'none',
        'matte-lg': 'none',
        'matte-xl': '0 10px 30px rgba(17,24,39,0.12)',
      },
      fontWeight: {
        bold: '600',
        extrabold: '700',
      },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Roboto', '"Helvetica Neue"', 'Arial', 'sans-serif'],
      },
    },
  },
  plugins: [],
};

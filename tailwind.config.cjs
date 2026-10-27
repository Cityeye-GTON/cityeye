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
        city: {
          bg: '#f5f6f8',
          surface: '#ffffff',
          surface2: '#f8f9fb',
          border: '#e5e8ef',
          'border-hover': '#c9d2e0',
          text: '#0f172a',
          muted: '#64748b',
          subtle: '#94a3b8',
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
      borderRadius: {
        card: '14px',
      },
      boxShadow: {
        matte: '0 1px 3px rgba(15,23,42,0.06)',
        'matte-lg': '0 6px 18px rgba(15,23,42,0.08)',
        'matte-xl': '0 14px 34px rgba(15,23,42,0.10)',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};

import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Syne"', '"Space Grotesk"', 'sans-serif'],
        sans: ['"Space Grotesk"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
        serif: ['"Instrument Serif"', 'serif'],
      },
      colors: {
        pitch: '#0A0A0A',
        limeclock: '#C8F92E',
        flagred: '#FF3B30',
        blitzamber: '#FFB020',
        ivory: '#F4F1EA',
        cobalt: '#3B49DF',
        lavender: '#C4B5FD',
      },
    },
  },
  plugins: [],
};

export default config;
